import { sha256 } from '../exchange/schema.js';
export const managed = /^(?:\.\.\/)?assets\/([a-f0-9]{64})$/;
export const allowed = /^image\/(png|jpeg|gif|webp)$/;
export function validateImage(file) {
  if (!allowed.test(file.type) || !file.size || file.size > 20 * 1024 * 1024)
    throw Error('圖片須為 PNG、JPEG、GIF 或 WebP，最多 20 MB');
}
function storageError(e) {
  if (e.code === 'storage/unauthorized') return Error('圖片讀取遭拒，請檢查 Storage 規則及登入帳戶');
  if (e.code === 'storage/object-not-found') return Error('Storage 找不到圖片');
  if (e.code === 'storage/no-download-url') return Error('Storage 沒有提供圖片下載網址');
  return Error('無法讀取 Storage 圖片資訊（' + (e.code || '請檢查網路及 SDK') + '）');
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
  // Keep only the most recent display-only image. Downloads still require verified bytes.
  let lastPreview;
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
      let url, object;
      try {
        object = storage().ref(key);
        url = new URL(await object.getDownloadURL());
      } catch (e) {
        throw storageError(e);
      }
      if (url.origin + url.pathname !== endpoint || !url.searchParams.get('token'))
        throw Error('Storage 圖片網址與儲存桶或路徑不符');
      if (current().uid !== user.uid) throw Error('帳戶已變更');
      try {
        response = await fetch(url.href, {
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        });
      } catch (e) {
        if (e.name !== 'TypeError') throw e;
        const failure = Error('無法下載原檔，請檢查網路及 Storage 跨來源設定');
        // Only preview callers may use a browser-decoded image. Never export unverified bytes.
        failure.preview = async () => {
          if (current().uid !== user.uid) throw Error('帳戶已變更');
          const info = await object.getMetadata().catch((e) => {
            throw storageError(e);
          });
          if (info.customMetadata?.sha256 !== hash) throw Error('Storage 圖片雜湊標記不符');
          validateImage({ type: info.contentType, size: Number(info.size) });
          if (current().uid !== user.uid) throw Error('帳戶已變更');
          const image = new Image();
          image.referrerPolicy = 'no-referrer';
          image.src = url.href;
          try {
            await image.decode();
          } catch {
            throw Error('瀏覽器無法顯示圖片，請檢查網路或檔案格式');
          }
          if (current().uid !== user.uid) throw Error('帳戶已變更');
          if (lastPreview) clearTimeout(lastPreview.timer);
          lastPreview = {
            key,
            image,
            timer: setTimeout(() => {
              lastPreview = null;
            }, 30000),
          };
          return image;
        };
        throw failure;
      }
    }
    if (!response.ok) throw Error('無法讀取圖片 ' + response.status);
    const blob = await response.blob();
    validateImage(blob);
    if ((await sha256(blob)) !== hash || current().uid !== user.uid) throw Error('圖片完整性檢查失敗');
    return blob;
  }
  async function resolve(path, displayOnly = false) {
    if (/^data:image\/(png|jpeg|gif|webp);base64,|^https?:\/\//i.test(path)) return path;
    const uid = current().uid;
    const hash = managed.exec(path)?.[1];
    if (displayOnly && hash && lastPreview?.key === 'attachments/' + uid + '/' + hash) {
      const source = lastPreview.image;
      const cached = Error('僅供預覽');
      cached.preview = async () => {
        if (current().uid !== uid) throw Error('帳戶已變更');
        return source;
      };
      throw cached;
    }
    const key = uid + ':' + path;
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
  async function diagnose(path) {
    const hash = managed.exec(path)?.[1];
    if (!hash) return '此圖片不是新版 Storage 附件。';
    const user = current();
    const key = 'attachments/' + user.uid + '/' + hash;
    const lines = [];
    async function check(label, fn) {
      let timer;
      try {
        const result = await Promise.race([
          fn(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject({ code: 'timeout' }), 12000);
          }),
        ]);
        lines.push(label + ' · ' + result);
      } catch (e) {
        const code = String(e?.code || '');
        lines.push(
          label + ' · ' + (/^(storage\/[a-z-]+|PERMISSION_DENIED|timeout)$/.test(code) ? code : '失敗'),
        );
      } finally {
        clearTimeout(timer);
      }
    }
    await Promise.all([
      check('附件索引', async () => {
        const entry = (await db().ref(key).once('value')).val();
        return !entry ? '找不到' : entry.hash === hash ? '符合' : '雜湊不符';
      }),
      check('Storage 檔案', async () => {
        const info = await storage().ref(key).getMetadata();
        return info.customMetadata?.sha256 === hash ? '符合' : '雜湊標記不符';
      }),
      check('原檔讀取', async () => {
        try {
          const blob = await read(path);
          const bitmap = await createImageBitmap(blob);
          bitmap.close();
          return '校驗與解碼成功';
        } catch (e) {
          if (e.preview) {
            await e.preview();
            return '僅預覽成功，原檔無法讀取';
          }
          if (/^無法讀取圖片 [0-9]{3}$/.test(e.message) || e.message === '圖片完整性檢查失敗') return e.message;
          if (e.name === 'InvalidStateError') return '解碼失敗';
          throw e;
        }
      }),
    ]);
    return lines.join('\n');
  }
  return { put, read, resolve, canEdit, diagnose };
}
