// Keep bare URLs as plain text when the editor serializes the card.
export function linkWebText(node, selection) {
  let parent = node.parentElement;
  // Chromium can keep the old link wrapper after a select-all replacement.
  if (
    parent?.classList.contains('internal-card-link') &&
    parent.dataset.renderedText != null &&
    parent.textContent !== parent.dataset.renderedText &&
    parent.childNodes.length === 1
  ) {
    const offset = selection?.anchorNode === node ? selection.anchorOffset : null;
    parent.replaceWith(node);
    if (offset !== null) selection.collapse(node, offset);
    parent = node.parentElement;
  }
  if (!parent || parent.closest('code, pre, .internal-card-link')) return;
  const anchor = parent.closest('a');
  if (anchor && (!anchor.hasAttribute('data-bare-url') || anchor.childNodes.length !== 1)) return;
  // Browsers place new text just outside an anchor when typing at its end.
  const previous = node.previousSibling;
  if (
    !anchor &&
    previous?.nodeType === Node.ELEMENT_NODE &&
    previous.matches('a[data-bare-url]') &&
    /^\S/.test(node.data) &&
    selection?.anchorNode === node &&
    selection.isCollapsed
  ) {
    const position = previous.textContent.length + selection.anchorOffset;
    node.data = previous.textContent + node.data;
    previous.remove();
    selection.collapse(node, position);
  }
  const text = node.data;
  if (!anchor && !/https?:\/\/|www\./i.test(text)) return;
  const fragment = document.createDocumentFragment();
  const offset = selection?.isCollapsed && selection.anchorNode === node ? selection.anchorOffset : -1;
  let start = 0;
  let caret;
  function append(container, end) {
    const part = document.createTextNode(text.slice(start, end));
    container.append(part);
    if (!caret && offset >= start && offset <= end) caret = [part, offset - start];
    start = end;
  }
  for (const match of text.matchAll(/(?:https?:\/\/|\bwww\.)[^\s<>"`，。！？、；：「」『』（）]+/gi)) {
    let raw = match[0].replace(/[.,!?;:'\]]+$/, '');
    const extra = raw.split(')').length - raw.split('(').length;
    if (extra > 0) raw = raw.replace(/\)+$/, (end) => end.slice(extra));
    const href = /^www\./i.test(raw) ? 'http://' + raw : raw;
    try {
      new URL(href);
    } catch {
      continue;
    }
    if (
      anchor &&
      raw === text &&
      anchor.getAttribute('href') === href &&
      anchor.classList.contains('external-link')
    )
      return;
    if (start < match.index) append(fragment, match.index);
    const link = document.createElement('a');
    link.href = href;
    link.className = 'external-link';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.bareUrl = '';
    append(link, match.index + raw.length);
    fragment.append(link);
  }
  if (!start && !anchor) return;
  if (start < text.length) append(fragment, text.length);
  (anchor || node).replaceWith(fragment);
  if (caret) selection.collapse(...caret);
}

export function bindEditorWebLinks(root) {
  // Native navigation is suppressed inside contenteditable.
  root.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || !/^https?:\/\//i.test(link.getAttribute('href'))) return;
    event.preventDefault();
    event.stopPropagation();
    window.open(link.href, '_blank', 'noopener,noreferrer');
  });
  function update(event) {
    if (event.isComposing) return;
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    if (event.inputType === 'insertText' && node?.nodeType === Node.TEXT_NODE && root.contains(node)) {
      linkWebText(node, selection);
      return;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const text of nodes) linkWebText(text, selection);
  }
  root.addEventListener('input', update);
  root.addEventListener('compositionend', update);
}
