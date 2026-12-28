import { extractInternalLinks } from '../assets/js/core/card-index.js';
import { idOf, rows, deleted, uuid, collectionProblems } from './import.js?v=2.2.5';
const unique = (values) => [...new Set(values.filter(Boolean))];
export function references(cards, c) {
  const matches = [],
    issues = [];
  for (const ref of extractInternalLinks(c.body)) {
    const exact = cards.find((n) => n.id === (ref.match(uuid)?.[0] || ref));
    const named = exact ? [exact] : cards.filter((n) => n.title === ref);
    if (named.length === 1) matches.push(named[0].id);
    else issues.push((named.length ? '同名引用 ' : '未知引用 ') + ref);
  }
  return { matches: unique(matches), issues };
}
export function restoreRelations(w) {
  const cards = new Map(w.cards.map((c) => [c.id, c]));
  w.edges = [];
  w.unresolved = [];
  w.unknown ||= [];
  const warn = message => { if (!w.unknown.includes(message)) w.unknown.push(message); };
  const nameOf = (item, fallback) => {
    const name = item.name ?? item.title;
    if (name != null && typeof name !== 'string') warn('白板或群組名稱格式不支援');
    return typeof name === 'string' && name.trim() ? name : fallback;
  };
  for (const data of w.sources) {
    const objects = new Map();
    const add = (a, b, edge) => {
      const endpoint = (v) => idOf(v?.cardId ?? v?.objectId ?? v);
      const from = objects.get(endpoint(a)) || endpoint(a),
        to = objects.get(endpoint(b)) || endpoint(b);
      if (!cards.has(from) || !cards.has(to)) {
        w.unresolved.push(edge);
        return;
      }
      const c = cards.get(from);
      c.links = unique([...c.links, to]);
      w.edges.push({ from, to, original: edge });
    };
    const edges = rows(data, 'connections', 'edges', 'links').slice();
    for (const b of rows(data, 'whiteboards', 'boards', 'whiteBoards').filter((v) => !deleted(v))) {
      const bid = idOf(b);
      if (!bid) { warn('白板缺少有效識別碼'); continue; }
      const name = nameOf(b, bid);
      collectionProblems(b, ['sections','cards','nodes','objects','cardIds','connections','edges','arrows'], warn);
      const onBoard = (v) => idOf(v.whiteboardId ?? v.boardId ?? v.whiteboard_id) === bid;
      const sections = [...rows(b, 'sections'), ...rows(data, 'sections').filter(onBoard)].filter(
        (s) => !deleted(s) && (idOf(s) || (warn('群組缺少有效識別碼'), false)),
      );
      const members = [
        ...rows(b, 'cards', 'nodes', 'objects', 'cardIds'),
        ...rows(data, 'whiteboardCards', 'whiteboardObjects', 'placements', 'whiteboard_cards').filter(onBoard),
      ];
      for (const parent of rows(data, 'cards', 'card', 'Cards', 'cardMap')) {
        if (deleted(parent)) continue;
        for (const placement of rows(parent, 'whiteboards', 'placements')) {
          if (
            (typeof placement === 'string'
              ? placement
              : idOf(placement.whiteboardId ?? placement.boardId ?? placement)) === bid
          )
            members.push({ ...(typeof placement === 'object' ? placement : {}), cardId: idOf(parent) });
        }
      }
      for (const s of sections) {
        collectionProblems(s, ['cards','cardIds'], warn);
        for (const item of rows(s, 'cards', 'cardIds'))
          members.push({ cardId: idOf(item.cardId ?? item), sectionId: idOf(s) });
      }
      for (const item of members) {
        if (deleted(item)) continue;
        const id = idOf(item.cardId ?? item.card_id ?? item.card ?? item),
          c = cards.get(id);
        if (!c) {
          w.unresolved.push(item);
          continue;
        }
        if (item.id) objects.set(String(item.id), id);
        const sectionId = idOf(item.sectionId ?? item.section_id ?? item.section);
        const section = sectionId && sections.find(s => idOf(s) === sectionId);
        if (sectionId && !section) warn('部分白板群組無法配對');
        const group = section ? name + '/' + nameOf(section, idOf(section)) : name;
        c.groups = unique([...c.groups, group]);
        const p = item.position ?? (typeof item === 'object' ? item : {});
        const x = p.x ?? p[0],
          y = p.y ?? p[1];
        if ((item.position != null || x != null || y != null) && !(Number.isFinite(x) && Number.isFinite(y)))
          warn('部分白板座標格式不支援');
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          !c.positions.some((p) => p.board === bid && p.x === x && p.y === y)
        )
          c.positions.push({ board: bid, name, x, y });
      }
      edges.push(...rows(b, 'connections', 'edges', 'arrows'));
    }
    for (const edge of edges.filter((e) => !deleted(e))) {
      const a =
        edge.sourceCardId ??
        edge.fromCardId ??
        edge.source ??
        edge.from ??
        edge.startId ??
        edge.sourceId ??
        edge.start;
      const b =
        edge.targetCardId ?? edge.toCardId ?? edge.target ?? edge.to ?? edge.endId ?? edge.targetId ?? edge.end;
      const dir = edge.direction || 'forward';
      if (['backward', 'reverse', 'left'].includes(dir)) add(b, a, edge);
      else {
        add(a, b, edge);
        if (['both', 'bidirectional', 'none'].includes(dir)) add(b, a, edge);
      }
    }
  }
  for (const c of w.cards) {
    for (const link of rows(c.original, 'links', 'references')) {
      const id = idOf(link.targetCardId ?? link.target ?? link);
      if (cards.has(id)) c.links = unique([...c.links, id]);
      else { c.issues.push('未知連線 ' + id); w.unresolved.push(link); }
    }
    c.issues.push(...references(w.cards, c).issues);
  }
  return w;
}
