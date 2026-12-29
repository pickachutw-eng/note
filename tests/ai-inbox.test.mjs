import test from 'node:test';
import assert from 'node:assert/strict';
import { editDraft, targetFor, promote, materialize } from '../assets/js/data/ai-inbox.js';
import { extractInternalLinks } from '../assets/js/core/card-index.js';
const user = { uid: 'me' };
const draft = editDraft(
  {
    title: '測試',
    content: '草稿',
    type: '問題卡',
    suggestedGroups: ['理論／哲學'],
    suggestedLinks: ['beta', 'beta'],
  },
  null,
  user,
);
function fixture() {
  const records = new Map([['aiCandidates/x', draft]]);
  let fail = true;
  const db = {
    ref: (path) => ({
      once: async () => ({ val: () => records.get(path) ?? null }),
      transaction: async (fn) => {
        const value = fn(records.get(path) ?? null);
        if (fail && value?.status === 'accepted') {
          fail = false;
          throw Error('interrupt');
        }
        if (value !== undefined) records.set(path, value);
        return { committed: value !== undefined, snapshot: { val: () => value } };
      },
    }),
  };
  const target = targetFor(new Map());
  return { records, args: { db, path: 'cards', candidateId: 'x', draft, expected: draft, target } };
}
test('owner edits are bounded and preserve attribution', () => {
  assert.deepEqual(draft.suggestedGroups, ['理論/哲學']);
  assert.deepEqual(draft.suggestedLinks, ['beta']);
  assert.equal(editDraft(draft, { ...draft, authorUid: 'a' }, user).authorUid, 'a');
  assert.throws(() => editDraft({ ...draft, title: 'test\nid: bad' }, null, user));
  assert.throws(() => editDraft({ ...draft, content: '' }, null, user));
});
test('interrupt after official write resumes without duplicating or overwriting', async () => {
  const { records, args } = fixture();
  await assert.rejects(promote(args), /interrupt/);
  const key = 'cards/' + args.target.key;
  assert.equal(records.size, 2);
  const locked = records.get('aiCandidates/x');
  assert.equal(locked.status, 'promoting');
  const official = records.get(key);
  assert.deepEqual(extractInternalLinks(official.rawContent), ['beta']);
  await assert.rejects(promote(args));
  await promote({ ...args, expected: locked });
  assert.equal(records.get('aiCandidates/x').status, 'accepted');
  assert.equal(records.get(key), official);
});
test('collision and concurrent candidate edit leave the official card intact', async () => {
  const { records, args } = fixture();
  const key = 'cards/' + args.target.key;
  records.set(key, { title: 'existing' });
  await assert.rejects(promote(args), /變動/);
  assert.equal(records.get('aiCandidates/x').status, 'pending');
  assert.equal(records.get(key).title, 'existing');
  records.set('aiCandidates/x', { ...draft, revision: 2 });
  await assert.rejects(promote(args));
  assert.equal(records.get(key).title, 'existing');
});
test('merge retains original fields, content, links and groups', () => {
  const raw = '---\nid: old\nnoteLinks: ["oldRef"]\ngroups: ["原組"]\n---\n# 原卡\n\n原文';
  const value = materialize(draft, 'x', { before: { id: 'old', title: '原卡', custom: 7 }, raw, id: 'old' });
  assert.equal(value.custom, 7);
  assert.equal(value.title, '原卡');
  assert.deepEqual(value.groups, ['原組', '理論/哲學']);
  assert.deepEqual(extractInternalLinks(value.rawContent), ['oldRef', 'beta']);
  assert.match(value.content, /原文\n\n## 測試\n\n草稿/);
});

test('legacy AI domain stays on draft only, suggestedGroups governs promotion', () => {
  const previous = {...draft, domain: '舊領域'};
  const edited = editDraft({
    title: previous.title, content: previous.content, type: previous.type,
    suggestedGroups: ['新群組 / 子組', '新群組／子組']
  }, previous, user);
  assert.equal(edited.domain,'舊領域');
  const saved = materialize(edited,'old',{id:'test',before:null});
  assert.deepEqual(saved.groups,['新群組/子組']);
  assert.doesNotMatch(saved.rawContent,/^domain:/m);
  assert.equal(saved.domain,undefined);
});

test('unreviewed AI proposals require opt-in while legacy reviewed/imported links remain', async () => {
  const {relationsFor, adoptedLinks} = await import('../assets/js/data/relationship-review.js');
  const ai = {title:'AI 草稿',content:'本體',type:'問題卡',provider:'ChatGPT',authorUid:'ai',createdAt:10,revision:1,status:'pending',
    suggestedLinks:['alpha','beta','gamma'],suggestedRelations:[{id:'alpha',reason:'說明關係'},{id:'beta',reason:'延伸概念'}]};
  assert.deepEqual(adoptedLinks(relationsFor(ai)), []);
  const saved = editDraft(ai, ai, user); // the same path is used by bulk stage
  assert.equal(saved.suggestedLinks,undefined);
  assert.deepEqual(saved.relationReview.map(r=>r.mode),['none','none','none']);
  assert.deepEqual(saved.suggestedRelations,ai.suggestedRelations);
  assert.deepEqual(adoptedLinks(relationsFor(saved)),[]);
  assert.deepEqual(adoptedLinks(relationsFor({...ai,reviewed:true})),['alpha','beta','gamma']);
  assert.deepEqual(adoptedLinks(relationsFor({...ai,provider:'檔案匯入'})),['alpha','beta','gamma']);
});

test('owner selects link-only or body with reason; rejected recommendations never form links', async () => {
  const {relationsFor, withRelationBody} = await import('../assets/js/data/relationship-review.js');
  const ai = {title:'AI 草稿',content:'本體',type:'問題卡',provider:'ChatGPT',authorUid:'ai',createdAt:10,revision:1,status:'pending',
    suggestedLinks:['alpha','beta','gamma'],suggestedRelations:[{id:'alpha',reason:'互補'},{id:'beta',reason:'源於 [[fake]] 的比較'}]};
  const relations = relationsFor(ai);
  relations[0].mode='link'; relations[1].mode='body'; relations[1].title='乙卡';
  const saved = editDraft({...ai,relationReview:relations},ai,user);
  assert.deepEqual(saved.suggestedLinks,['alpha','beta']);
  assert.equal(saved.content,'本體'); // no mutation on save/stage
  assert.deepEqual(relationsFor(saved).map(r=>r.mode),['link','body','none']);
  const expected=withRelationBody(saved.content,saved.relationReview);
  const formal=materialize(saved,'c',{id:'new',before:null});
  assert.equal(formal.content,expected);
  assert.match(formal.content,/## 關聯卡片\n\n- \[乙卡\]\(\.\/beta\.md\)：/);
  assert.doesNotMatch(formal.content,/alpha|gamma/);
  assert.deepEqual(extractInternalLinks(formal.rawContent),['alpha','beta']);
  assert.equal(formal.content.match(/關聯卡片/g).length,1);
  assert.equal(materialize(saved,'c',{id:'new',before:null}).content,formal.content);
  const merged=materialize(saved,'c',{id:'beta',before:{id:'beta',title:'乙卡'},raw:'# 乙卡\n\n原文'});
  assert.doesNotMatch(merged.content,/\.\/beta\.md/);
  assert.deepEqual(extractInternalLinks(merged.rawContent),['alpha']);
  assert.throws(()=>editDraft({...ai,relationReview:[{id:'beta',mode:'body'}]},ai,user),/需要理由/);
  assert.throws(()=>editDraft({...ai,relationReview:[{id:'beta',mode:'automatic'}]},ai,user),/未知/);
});

test('owner can set card time for ordinary drafts; invalid dates are rejected and merge preserves target date', () => {
  const edited = editDraft({...draft,cardTime:'2000-02-29T15:30:00+08:00'},draft,user);
  assert.equal(edited.createdAt,Date.parse('2000-02-29T15:30:00+08:00'));
  const saved=materialize(edited,'x',{id:'new',before:null});
  assert.equal(saved.noteCreatedAt,'2000-02-29T07:30:00.000Z');
  assert.match(saved.rawContent,/noteCreatedAt: 2000-02-29T07:30:00.000Z/);
  assert.throws(()=>editDraft({...draft,cardTime:'2001-02-29'},draft,user),/卡片時間/);
  assert.throws(()=>editDraft({...draft,cardTime:'not a date'},draft,user),/卡片時間/);
  const merged=materialize(edited,'x',{id:'old',before:{id:'old',noteCreatedAt:'1980-01-01'},raw:'---\nnoteCreatedAt: 1980-01-01\n---\n# Old\n\nOriginal'});
  assert.equal(merged.noteCreatedAt,'1980-01-01');
});
test('edited imported card time keeps source identity, original digest, positions and import timestamp', async () => {
  const {candidateTime}=await import('../assets/js/data/ai-inbox.js');
  const meta={id:'source-id',meta:'---\ncustom: preserved\n---\n',createdAt:'1999-12-31',positions:[],layout:null,digest:'a'.repeat(64)};
  const prev={...draft,provider:'檔案匯入',importMeta:JSON.stringify(meta)};
  const edited=editDraft({...prev,cardTime:'2004-02-29 18:00'},prev,user);
  assert.equal(edited.createdAt,prev.createdAt);
  assert.deepEqual(JSON.parse(edited.importMeta),{...meta,createdAt:'2004-02-29 18:00'});
  assert.equal(candidateTime(edited),'2004-02-29 18:00');
  const batch=editDraft(edited,edited,user);
  assert.equal(batch.importMeta,edited.importMeta);
  const saved=materialize(batch,'x',{id:'source-id',before:null});
  assert.equal(saved.noteCreatedAt,'2004-02-29 18:00');
  assert.match(saved.rawContent,/custom: preserved/);
});

test('candidate and imported card time accept ROC dates and abbreviated western dates', () => {
  const ordinary=editDraft({...draft,cardTime:'112.1.20'},draft,user);
  assert.equal(ordinary.createdAt,Date.parse('2023-01-20T00:00:00'));
  const source={id:'source-id',meta:'',createdAt:'1999-12-31',positions:[],layout:null,digest:'a'.repeat(64)};
  const previous={...draft,provider:'檔案匯入',importMeta:JSON.stringify(source)};
  const edited=editDraft({...previous,cardTime:'2026.1.20'},previous,user);
  assert.equal(edited.createdAt,previous.createdAt);
  assert.deepEqual(JSON.parse(edited.importMeta),{...source,createdAt:'2026-01-20'});
  const saved=materialize(edited,'x',{id:'source-id',before:null});
  assert.equal(saved.noteCreatedAt,'2026-01-20');
  assert.equal(saved.createdAt,'2026-01-20');
  assert.match(saved.rawContent,/noteCreatedAt: "2026-01-20"/);
  assert.throws(()=>editDraft({...previous,cardTime:'112.2.29'},previous,user),/卡片時間/);
});
