export function createController({pickFirstValue,normalizeTitle,extractFirstMarkdownH1,extractTitle}){
    function normalizeCardTypeForMarkdown(type = '') {
      const raw = String(type || '').trim();
      const map = {
        concept: '概念卡',
        source: '資料卡',
        question: '問題卡',
        judgment: '判斷卡',
        '概念卡': '概念卡',
        '資料卡': '資料卡',
        '問題卡': '問題卡',
        '判斷卡': '判斷卡',
      };
      return map[raw] || raw || '概念卡';
    }

    function normalizeFirebaseDataToList(data) {
      if (!data) return [];
      if (Array.isArray(data)) {
        return data.filter(Boolean).map((value, index) => ({ key: String(index), value }));
      }
      if (data.cards && typeof data.cards === 'object') {
        return normalizeFirebaseDataToList(data.cards);
      }
      return Object.entries(data).map(([key, value]) => ({ key, value }));
    }

    function buildMarkdownFromFirebaseCard(card, key) {
      const value = (card && typeof card === 'object') ? card : { content: String(card || '') };
      const id = String(pickFirstValue(value, ['id', 'cardId', '_id'], key)).trim() || key;
      const type = normalizeCardTypeForMarkdown(pickFirstValue(value, ['type', 'cardType'], '概念卡'));
      const domain = String(pickFirstValue(value, ['domain', '領域', 'field', 'category', 'folder'], 'firebase')).trim() || 'firebase';
      const status = String(pickFirstValue(value, ['status', 'state', '確認狀態'], '')).trim();
      const createdAt = String(pickFirstValue(value, ['noteCreatedAt', 'createdAt', 'createdDate', 'date', '生成日期', '筆記生成日期'], '')).trim();
      const raw = String(pickFirstValue(value, ['rawContent', 'markdown', 'md'], '') || '').replace(/\r\n?/g, '\n');
      const body = String(pickFirstValue(value, ['content', 'body', 'text', '正文'], '') || '').replace(/\r\n?/g, '\n');
      const fallbackTitle = normalizeTitle(id) || '未命名卡片';
      const firebaseTitle = normalizeTitle(String(pickFirstValue(value, ['title', 'name', 'cardTitle'], '') || ''));
      const makeMeta = () => '---\n' + 'id: ' + id + '\n' + 'type: ' + type + '\n' + 'domain: ' + domain + '\n' + 'status: ' + status + '\n' + 'noteCreatedAt: ' + createdAt + '\n' + 'createdAt: ' + createdAt + '\n' + '---\n';
      const hasH1 = text => !!extractFirstMarkdownH1(text);
      const hasFrontmatter = text => /^---[\s\S]*?---\n?/m.test(String(text || ''));
      // Exchange cards already have an authoritative H1. Later H1s belong to the body.
      if(hasFrontmatter(raw)&&/^notePositions:/m.test(raw)&&hasH1(raw))return raw;
      const rawH1 = extractFirstMarkdownH1(raw);
      const bodyH1 = extractFirstMarkdownH1(body);

      // 標題判定原則：優先採用 Markdown 本文自己的 H1。
      // 若 rawContent 的 H1 看起來只是舊 title 欄位產生的殘留，而 content/body 有另一個 H1，改採 content/body。
      if (bodyH1 && (!rawH1 || (firebaseTitle && rawH1 === firebaseTitle && bodyH1 !== rawH1))) {
        const meta = hasFrontmatter(raw) ? (raw.match(/^---[\s\S]*?---\n?/m)?.[0] || makeMeta()) : makeMeta();
        return meta + body.trim();
      }

      if (raw.trim()) {
        if (hasH1(raw) && hasFrontmatter(raw)) return raw.trim();
        if (hasH1(raw)) return makeMeta() + raw.trim();
        return makeMeta() + '# ' + fallbackTitle + '\n\n' + raw.trim();
      }

      if (bodyH1) return makeMeta() + body.trim();
      return makeMeta() + '# ' + fallbackTitle + '\n\n' + body.trim();
    }

    function normalizeFirebaseCards(data) {
      return normalizeFirebaseDataToList(data).map(({ key, value }) => {
        const card = (value && typeof value === 'object') ? value : { content: String(value || '') };
        const domain = String(pickFirstValue(card, ['domain', '領域', 'field', 'category', 'folder'], 'firebase')).trim() || 'firebase';
        const content = buildMarkdownFromFirebaseCard(card, key);
        const displayTitle = extractTitle(content, String(pickFirstValue(card, ['id', 'cardId', '_id'], key)).trim() || key);
        return {
          name: `${displayTitle}.md`,
          webkitRelativePath: `${domain}/${displayTitle}.md`,
          content,
          firebaseKey: key,
          firebaseOriginal: card,
        };
      });
    }


return {normalizeCardTypeForMarkdown,normalizeFirebaseDataToList,buildMarkdownFromFirebaseCard,normalizeFirebaseCards};
}
