export function safePath(name) {
  if (
    !name ||
    /^(?:\/|[a-z]:)|[\\\0]/i.test(name) ||
    name.split('/').some((s) => !s || s === '..' || s === '.')
  )
    throw Error('不安全的檔案路徑 ' + name);
  return name;
}
export async function unzip(file, Zip) {
  const zip = await Zip.loadAsync(file);
  const files = new Map();
  let total = 0;
  for (const item of Object.values(zip.files)) {
    if (item.dir) continue;
    const name = safePath(item.unsafeOriginalName || item.name);
    if (name !== item.name || files.size >= 20000 || (total += item._data.uncompressedSize) > 512 * 1024 * 1024)
      throw Error('ZIP 路徑不符或超出本機處理上限');
    files.set(name, await item.async('blob'));
  }
  return files;
}
