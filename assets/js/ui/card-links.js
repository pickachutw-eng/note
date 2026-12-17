export function bindRenderedCardLinks(root, {resolveInternalCardTarget,selectNode,els,showTooltip,hideTooltip}) {
  if (!root) return;
  root.querySelectorAll('.internal-card-link').forEach(el => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    const getMatchedNode = () => {
      const target = el.getAttribute('data-target') || '';
      return resolveInternalCardTarget(target);
    };
    const openLink = (event) => {
      event?.preventDefault(); event?.stopPropagation();
      const matched = getMatchedNode();
      if (!matched) return;
      selectNode(matched.id, false);
    };
    const showPreview = (event) => {
      if(els.detailPanel.contains(el))return;
      const matched = getMatchedNode();
      if (!matched) return;
      showTooltip(event, matched);
    };
    el.addEventListener('mouseenter', showPreview);
    el.addEventListener('focus', showPreview);
    el.addEventListener('mouseleave', hideTooltip);
    el.addEventListener('blur', hideTooltip);
    el.addEventListener('click', openLink);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openLink();
      }
    });
  });
}