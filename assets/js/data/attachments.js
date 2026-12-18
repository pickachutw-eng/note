import { sha256 } from '../exchange/schema.js';
export const managed = /^(?:\.\.\/)?assets\/([a-f0-9]{64})$/;
export const allowed = /^image\/(png|jpeg|gif|webp)$/;
export function validateImage(file) {
  if (!allowed.test(file.type) || !file.size || file.size > 20 * 1024 * 1024)
    throw Error('圖片須為 PNG、JPEG、GIF 或 WebP，最多 20 MB');
}
export function createAttachments({ account, db, storage, bucket, canEdit }) {
  const cache = new Map(),
    pending = new Map();
  function current() {
    const user = account();
    if (!user?.uid || !user.emailVerified) throw Error('請登入');
    return user;
  }
  async function put(file) {
    validateImage(file);
    const user = current(),
      hash = await sha256(file),
      key = user.uid + '/' + hash;
    if (pending.has(key)) return pending.get(key);
    const operation = (async () => {
      const path = 'attachments/' + key;
      const ref = db().ref(path);
      const known = (await ref.once('value')).val();
      if (known && (known.hash !== hash || known.size !== file.size)) throw Error('附件索引有衝突');
      if (current().uid !== user.uid) throw Error('帳戶已變更');
      const object = storage().ref(path);
      let info;
      try {
        info = await object.getMetadata();
      } catch (e) {
        if (e.code !== 'storage/object-not-found') throw e;
        info = (await object.put(file, { contentType: file.type, customMetadata: { sha256: hash } })).metadata;
      }
      if (info.customMetadata?.sha256 !== hash || Number(info.size) !== file.size) throw Error('圖片索引衝突');
      if (current().uid !== user.uid) throw Error('帳戶已變更');
      if (!known) {
        const result = await ref.transaction((old) =>
          old ? undefined : { hash, size: file.size, type: info.contentType, name: file.name || hash },
        );
        if (!result.committed && result.snapshot?.val()?.hash !== hash) throw Error('附件索引寫入失敗');
      }
      return '../assets/' + hash;
    })();
    pending.set(key, operation);
    try {
      return await operation;
    } finally {
      pending.delete(key);
    }
  }
  async function read(path) {
    const hash = managed.exec(path)?.[1];
    if (!hash) throw Error('未知的圖片路徑');
    const user = current(),
      key = 'attachments/' + user.uid + '/' + hash;
    const token = await user.getIdToken();
    const endpoint =
      'https://firebasestorage.googleapis.com/v0/b/' +
      encodeURIComponent(bucket) +
      '/o/' +
      encodeURIComponent(key);
    let response;
    try {
      response = await fetch(endpoint + '?alt=media', { headers: { Authorization: 'Firebase ' + token } });
    } catch (error) {
      // Only recover transport failures. Never retry an explicit HTTP denial via a token URL.
      if (error.name !== 'TypeError') throw error;
      if (current().uid !== user.uid) throw Error('帳戶已變更');
      try {
        const url = new URL(await storage().ref(key).getDownloadURL());
        if (url.origin + url.pathname !== endpoint || current().uid !== user.uid) throw Error('圖片來源不符');
        response = await fetch(url.href, {
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        });
      } catch (e) {
        if (e.code === 'storage/unauthorized') throw Error('圖片讀取遭拒，請檢查 Storage 規則及登入帳戶');
        if (e.code === 'storage/object-not-found') throw Error('Storage 找不到圖片');
        throw Error('圖片下載失敗，請檢查網路及 Storage 跨來源設定');
      }
    }
    if (!response.ok) throw Error('無法讀取圖片 ' + response.status);
    const blob = await response.blob();
    validateImage(blob);
    if ((await sha256(blob)) !== hash || current().uid !== user.uid) throw Error('圖片完整性檢查失敗');
    return blob;
  }
  async function resolve(path) {
    if (/^data:image\/(png|jpeg|gif|webp);base64,|^https?:\/\//i.test(path)) return path;
    const key = current().uid + ':' + path;
    if (!cache.has(key)) {
      const result = read(path)
        .then((blob) => URL.createObjectURL(blob))
        .catch((e) => {
          cache.delete(key);
          throw e;
        });
      cache.set(key, result);
      if (cache.size > 64) {
        const first = cache.keys().next().value;
        cache.get(first).then(
          (url) => URL.revokeObjectURL(url),
          () => {},
        );
        cache.delete(first);
      }
    }
    return cache.get(key);
  }
  return { put, read, resolve, canEdit };
}
