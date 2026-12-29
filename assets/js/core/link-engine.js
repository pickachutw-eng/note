import { normalizeLinkKey, dedupeLinks, sourceId, targetId, buildAliasIndex } from './card-index.js';
import { derivationIds } from './derivations.js';

// A card may use both a legacy title and an ID for the same reference.
function destinations(card, nodes, aliases, values = card.links || []) {
  const result = new Set();
  for (const value of values) {
    const id = nodes.has(value) ? value : aliases.get(normalizeLinkKey(value));
    if (id && id !== card.id && nodes.has(id)) result.add(id);
  }
  return [...result];
}

function updateNeighbors(card) {
  card.neighbors = new Set([
    ...(card.incoming || []), ...(card.outgoing || []), ...(card.derivationIncoming || []), ...(card.derivationOutgoing || []),
  ]);
}

export function rebuildLinkState(state, aliasToId) {
  state.nodes.forEach(card => {
    card.incoming = [];
    card.outgoing = [];
    card.derivationIncoming = [];
    card.derivationOutgoing = [];
    card.citeCount = 0;
  });
  const links = [];
  for (const card of state.nodes) {
    for (const targetId of destinations(card, state.nodeMap, aliasToId)) {
      const target = state.nodeMap.get(targetId);
      links.push({ source: card.id, target: targetId, kind: 'internal' });
      card.outgoing.push(targetId);
      target.incoming.push(card.id);
      target.citeCount++;
    }
    for (const targetId of destinations(card, state.nodeMap, aliasToId, derivationIds(card.rawContent))) {
      const target = state.nodeMap.get(targetId);
      if (!target || targetId === card.id) continue;
      links.push({ source: card.id, target: targetId, kind: 'derivation' });
      card.derivationOutgoing.push(targetId);
      target.derivationIncoming.push(card.id);
    }
  }
  state.nodes.forEach(updateNeighbors);
  state.links = dedupeLinks(links);
}

export function updateOutgoingLinks(state, aliasToId, card) {
  const outgoing = destinations(card, state.nodeMap, aliasToId);
  const derived = destinations(card, state.nodeMap, aliasToId, derivationIds(card.rawContent));
  const affected = new Set([...(card.outgoing || []), ...(card.derivationOutgoing || []), ...outgoing, ...derived]);
  card.outgoing = outgoing;
  card.derivationOutgoing = derived;
  for (const id of affected) {
    const target = state.nodeMap.get(id);
    if (!target) continue;
    target.incoming = (target.incoming || []).filter(source => source !== card.id);
    target.derivationIncoming = (target.derivationIncoming || []).filter(source => source !== card.id);
    if (outgoing.includes(id)) target.incoming.push(card.id);
    if (derived.includes(id)) target.derivationIncoming.push(card.id);
    target.citeCount = target.incoming.length;
    updateNeighbors(target);
  }
  updateNeighbors(card);
  state.links = dedupeLinks([
    ...state.links.filter(link => sourceId(link) !== card.id),
    ...outgoing.map(id => ({source:card.id,target:id,kind:'internal'})),
    ...derived.map(id => ({source:card.id,target:id,kind:'derivation'}))
  ]);
}

export function buildInitialLinks(rawCards) {
  const nodeMap = new Map(rawCards.map(card => [card.id, card]));
  const state = { nodes: rawCards, nodeMap };
  rebuildLinkState(state, buildAliasIndex(rawCards));
  return { nodeMap, links: state.links };
}

export function renameLinkEndpoints(state, oldId, cleanId) {
  state.links.forEach(link => {
    if (sourceId(link) === oldId) link.source = cleanId;
    if (targetId(link) === oldId) link.target = cleanId;
  });
  state.nodes.forEach(card => {
    for (const field of ['incoming','outgoing','derivationIncoming','derivationOutgoing'])
      card[field] = (card[field] || []).map(id => id === oldId ? cleanId : id);
    if (card.neighbors instanceof Set && card.neighbors.has(oldId)) {
      card.neighbors.delete(oldId);
      card.neighbors.add(cleanId);
    }
  });
}
