import { collect, compile } from './import.js?v=2.2.5';
import { restoreRelations } from './relations.js?v=2.2.5';
import { locate, typed, previewBody } from './media.js';
import { pack, unpack } from '../assets/js/exchange/archive.js';

// A directory picker includes its outer folder in every relative path.
// A standard backup may also be supplied as a ZIP, with its manifest at root.
function standardFiles(files) {
  if (files.has('manifest.json')) return files;
  const first = files.keys().next().value;
  const prefix = first?.split('/')[0] + '/';
  if (files.has(prefix + 'manifest.json') && [...files.keys()].every(path => path.startsWith(prefix)))
    return new Map([...files].map(([path, file]) => [path.slice(prefix.length), file]));
  return null;
}

export async function readImport(files, Zip) {
  const entries = await collect(files, Zip);
  const standard = standardFiles(entries);
  return standard ? unpack(standard) : restoreRelations(await compile(entries, {allowPartial: true}));
}

export async function prepareImport(workspace, report = () => {}) {
  const failures = [], valid = [];
  const read = (path, c) => {
    const {key, issue} = locate(workspace.assets, c.path, path);
    if (issue) throw Error(issue + ' ' + path);
    return typed(workspace.assets.get(key), key);
  };
  for (const c of workspace.cards) {
    if (c.issues.some(issue => /重複 UUID|Markdown 版本衝突/.test(issue))) {
      failures.push(c.title + '：來源版本衝突，未匯入');
      continue;
    }
    valid.push({...c, body: previewBody(c.body)});
  }
  if (!valid.length) return {files: null, failures};
  report('檢查 ' + valid.length + ' 張卡片及附件…');
  try {
    return {files: await pack(valid, read), failures};
  } catch {
    // An invalid source must not prevent unrelated cards from being imported.
    const good = [];
    for (let i = 0; i < valid.length; i++) {
      const c = valid[i];
      report('檢查卡片及附件 ' + (i + 1) + ' / ' + valid.length + '…');
      try { await pack([c], read); good.push(c); }
      catch (error) { failures.push(c.title + '：' + error.message); }
    }
    return {files: good.length ? await pack(good, read) : null, failures};
  }
}
