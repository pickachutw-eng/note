import { imageRefs, sha256 } from './schema.js';

// APNG requires acTL before the first IDAT. Leave ambiguous files untouched.
async function staticImage(file) {
  if (!['image/jpeg', 'image/png'].includes(file.type)) return false;
  const view = new DataView(await file.arrayBuffer());
  if (file.type === 'image/jpeg') return view.getUint16(0) === 0xffd8;
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return false;
  for (let i = 8; i + 12 <= view.byteLength; i += view.getUint32(i) + 12) {
    const tag = view.getUint32(i + 4);
    if (tag === 0x6163544c) return false;
    if (tag === 0x49444154) return true;
  }
  return false;
}

export async function compressImage(file) {
  let bitmap;
  try {
    if (file.size < 16384 || !(await staticImage(file))) return file;
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.84));
    if (result?.type === 'image/webp' && result.size > 0 && result.size < file.size) return result;
  } catch {
    // Unsupported codecs or canvas limits must not discard the original.
  } finally {
    bitmap?.close();
  }
  return file;
}

// Only mutate the verified, unpacked copy. Hash each distinct output before planning backups.
export async function compressImport(workspace, progress) {
  const assets = new Map(),
    paths = new Map();
  let index = 0;
  for (const [path, file] of workspace.assets) {
    progress(++index, workspace.assets.size);
    const output = await compressImage(file);
    const key = output === file ? path : 'assets/' + (await sha256(output));
    assets.set(key, output);
    if (key !== path) paths.set(path, key);
  }
  for (const card of workspace.cards) {
    for (const m of imageRefs(card.body).reverse()) {
      const path = m[2] || m[3];
      const key = paths.get(path.replace(/^\.\.\//, ''));
      if (!key) continue;
      const label = m[1].replace(/\.(?:png|jpe?g)$/i, '.webp');
      const tail = m[0].slice(2 + m[1].length).replace(path, '../' + key);
      card.body = card.body.slice(0, m.index) + '![' + label + tail + card.body.slice(m.index + m[0].length);
    }
  }
  const originals = workspace.assets;
  workspace.assets = assets;
  return (required) => {
    let saved = 0;
    for (const [path, key] of paths)
      if (required.has(key)) saved += originals.get(path).size - assets.get(key).size;
    return saved
      ? '。圖片將以有損 WebP 儲存（長邊最多 2048 px），預計減少 ' +
          (saved / 1024).toFixed(1) +
          ' KiB，請保留本機原圖'
      : '';
  };
}
