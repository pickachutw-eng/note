import { normalizeLinkKey, dedupeLinks, sourceId, targetId, buildAliasIndex } from './card-index.js';

export function rebuildLinkState(state, aliasToId) {
      state.nodes.forEach(card => {
        card.neighbors = new Set();
        card.incoming = [];
        card.outgoing = [];
        card.citeCount = 0;
      });

      const cardIdSet = new Set(state.nodes.map(card => card.id));
      const links = [];
      state.nodes.forEach(card => {
        (card.links || []).forEach(targetTitle => {
          const targetId = aliasToId.get(normalizeLinkKey(targetTitle));
          if (!targetId || !cardIdSet.has(targetId) || targetId === card.id) return;
          links.push({ source: card.id, target: targetId, kind: 'internal' });
          card.neighbors.add(targetId);
          card.outgoing.push(targetId);
          const target = state.nodeMap.get(targetId);
          if (target) {
            if (!(target.neighbors instanceof Set)) target.neighbors = new Set(target.neighbors || []);
            target.neighbors.add(card.id);
            target.incoming = Array.isArray(target.incoming) ? target.incoming : [];
            target.incoming.push(card.id);
            target.citeCount = (target.citeCount || 0) + 1;
          }
        });
      });
      state.links = dedupeLinks(links);
    }

export function updateOutgoingLinks(state, aliasToId, card) {
      const old = new Set(card.outgoing || []);
      const outgoing = (card.links || []).map(value => aliasToId.get(normalizeLinkKey(value)))
        .filter(id => id && id !== card.id && state.nodeMap.has(id));
      const affected = new Set([...old,...outgoing]);
      card.outgoing = outgoing;
      for (const id of affected) {
        const target = state.nodeMap.get(id);
        if (!target) continue;
        target.incoming = (target.incoming || []).filter(source => source !== card.id);
        for (const destination of outgoing) if (destination === id) target.incoming.push(card.id);
        target.citeCount = target.incoming.length;
        target.neighbors = new Set([...(target.incoming || []),...(target.outgoing || [])]);
      }
      card.neighbors = new Set([...(card.incoming || []),...outgoing]);
      state.links = dedupeLinks([
        ...state.links.filter(link => sourceId(link) !== card.id),
        ...outgoing.map(id => ({source:card.id,target:id,kind:'internal'}))
      ]);
    }

export function buildInitialLinks(rawCards) {
  const aliasToId = buildAliasIndex(rawCards);

  const cardIdSet = new Set(rawCards.map(c => c.id));
  const nodeMap = new Map(rawCards.map(c => [c.id, c]));
  const links = [];

  rawCards.forEach(card => {
    card.links.forEach(targetTitle => {
      const targetId = aliasToId.get(normalizeLinkKey(targetTitle));
      if (!targetId || !cardIdSet.has(targetId) || targetId === card.id) return;
      links.push({ source: card.id, target: targetId, kind: 'internal' });
      nodeMap.get(card.id).neighbors.add(targetId);
      nodeMap.get(card.id).outgoing.add(targetId);
      nodeMap.get(targetId).neighbors.add(card.id);
      nodeMap.get(targetId).incoming.add(card.id);
      nodeMap.get(targetId).citeCount += 1;
    });
  });

  rawCards.forEach(card => {
    card.incoming = Array.from(card.incoming || []);
    card.outgoing = Array.from(card.outgoing || []);
  });

  return { nodeMap, links: dedupeLinks(links) };
}

export function renameLinkEndpoints(state, oldId, cleanId) {
      state.links.forEach(link => {
        if (sourceId(link) === oldId) link.source = cleanId;
        if (targetId(link) === oldId) link.target = cleanId;
      });
      state.nodes.forEach(card => {
        card.incoming = (card.incoming || []).map(id => id === oldId ? cleanId : id);
        card.outgoing = (card.outgoing || []).map(id => id === oldId ? cleanId : id);
        if (card.neighbors instanceof Set && card.neighbors.has(oldId)) {
          card.neighbors.delete(oldId);
          card.neighbors.add(cleanId);
        }
      });
}
