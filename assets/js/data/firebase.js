export function hasFirebaseConfig(config = {}) {
      return Boolean(config.databaseURL && config.apiKey && config.projectId);
    }

export function getFirebaseDatabase(firebase, config, user) {
      if (!user) throw new Error('請先登入 owner 帳號');
      if (!firebase) {
        throw new Error('Firebase SDK 尚未載入。請確認網路連線，或改用本機伺服器開啟此 HTML。');
      }
      if (!hasFirebaseConfig(config)) {
        throw new Error('尚未填入 Firebase 設定。請在 HTML 內的 config 填入 apiKey、databaseURL、projectId 等資訊。');
      }
      if (!firebase.apps.length) {
        firebase.initializeApp(config);
      }
      return firebase.database();
    }

export function escapeFirebaseKey(key = '') {
      return String(key || '').trim().replace(/[.#$\/[\]]/g, '_') || makeTimestampId();
    }

export function makeTimestampId(date = new Date()) {
      const pad = n => String(n).padStart(2, '0');
      return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    }
