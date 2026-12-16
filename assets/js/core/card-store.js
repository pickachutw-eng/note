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
