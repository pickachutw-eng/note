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
