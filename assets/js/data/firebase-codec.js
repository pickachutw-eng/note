import { splitFrontmatter } from '../markdown-editor.js?v=1.3.7';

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
        return Object.entries(data)
          .filter(([, value]) => value != null)
          .map(([key, value]) => ({ key, value }));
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
      const domain = String(pickFirstValue(value, ['domain', '領域', 'field', 'category', 'folder'], '')).trim();
      const status = String(pickFirstValue(value, ['status', 'state', '確認狀態'], '')).trim();
      const createdAt = String(pickFirstValue(value, ['noteCreatedAt', 'createdAt', 'createdDate', 'date', '生成日期', '筆記生成日期'], '')).trim();
      const raw = String(pickFirstValue(value, ['rawContent', 'markdown', 'md'], '') || '').replace(/\r\n?/g, '\n');
      const body = String(pickFirstValue(value, ['content', 'body', 'text', '正文'], '') || '').replace(/\r\n?/g, '\n');
      const fallbackTitle = normalizeTitle(id) || '未命名卡片';
      const makeMeta = () => '---\n' + 'id: ' + id + '\n' + 'type: ' + type + '\n' + (domain ? 'domain: ' + domain + '\n' : '') + 'status: ' + status + '\n' + 'noteCreatedAt: ' + createdAt + '\n' + 'createdAt: ' + createdAt + '\n' + '---\n';
      const hasH1 = text => !!extractFirstMarkdownH1(text);
      const hasFrontmatter = text => !!splitFrontmatter(text).meta;
      // The editor saves the complete document in rawContent. A heading in
      // the separate body is a section, never a replacement for its title.
      const bodyH1 = extractFirstMarkdownH1(body);
      if (raw.trim()) {
        if (hasH1(raw) && hasFrontmatter(raw)) return raw;
        if (hasH1(raw)) return makeMeta() + raw.trim();
        return makeMeta() + '# ' + fallbackTitle + '\n\n' + raw.trim();
      }

      if (bodyH1) return makeMeta() + body.trim();
      return makeMeta() + '# ' + fallbackTitle + '\n\n' + body.trim();
    }

    function normalizeFirebaseCards(data) {
      return normalizeFirebaseDataToList(data).map(({ key, value }) => {
        const card = (value && typeof value === 'object') ? value : { content: String(value || '') };
        const domain = String(pickFirstValue(card, ['domain', '領域', 'field', 'category', 'folder'], '')).trim();
        const content = buildMarkdownFromFirebaseCard(card, key);
        const displayTitle = extractTitle(content, String(pickFirstValue(card, ['id', 'cardId', '_id'], key)).trim() || key);
        return {
          name: `${displayTitle}.md`,
          webkitRelativePath: domain ? `${domain}/${displayTitle}.md` : `${displayTitle}.md`,
          content,
          firebaseKey: key,
          firebaseOriginal: card,
        };
      });
    }


return {normalizeCardTypeForMarkdown,normalizeFirebaseDataToList,buildMarkdownFromFirebaseCard,normalizeFirebaseCards};
}
