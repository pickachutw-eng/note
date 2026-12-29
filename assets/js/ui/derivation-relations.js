export function derivationSignature(node, state) {
  return JSON.stringify((node.derivationIncoming || []).map(id => [id,state.nodeMap.get(id)?.title]));
}

export function renderDerivationRelations(root, node, state, {selectNode,showTooltip,hideTooltip} = {}) {
  const signature = derivationSignature(node,state);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  root.replaceChildren();
  const heading = document.createElement('h4');
  heading.textContent = '推導自';
  const list = document.createElement('div');
  list.className = 'detail-content';
  list.dataset.derivationDirection = 'incoming';
  for (const id of node.derivationIncoming || []) {
    const card = state.nodeMap.get(id);
    if (!card) continue;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'incoming-card-link derivation-card-link';
    link.textContent = '['+card.title+']';
    link.addEventListener('click',()=>selectNode(card.id));
    if (showTooltip) {
      link.addEventListener('mouseenter',event=>showTooltip(event,card));
      link.addEventListener('mouseleave',()=>hideTooltip?.());
    }
    list.append(link);
  }
  if (!list.children.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '目前沒有推導前提。';
    list.append(empty);
  }
  root.append(heading,list);
}
