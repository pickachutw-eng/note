// In-memory card collection operations. Persistence and rendering remain caller-owned.
export function replaceCards(state, cards, nodeMap = new Map(cards.map(card => [card.id, card]))) {
  state.rawCards = cards;
  state.nodes = cards;
  state.nodeMap = nodeMap;
}
export function addCard(state, node) {
  state.nodes.push(node);
  if (state.rawCards !== state.nodes) state.rawCards.push(node);
  state.nodeMap.set(node.id, node);
}
export function removeCard(state, id) {
  state.nodes = state.nodes.filter(card => card.id !== id);
  state.rawCards = state.rawCards.filter(card => card.id !== id);
  state.nodeMap.delete(id);
}

export function changeCardId(state, node, id) {
  if (!id || (state.nodeMap.has(id) && state.nodeMap.get(id) !== node)) throw Error('Duplicate or empty card ID');
  state.nodeMap.delete(node.id);
  node.id = id;
  state.nodeMap.set(id, node);
}
