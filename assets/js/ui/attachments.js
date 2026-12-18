import { imageMarkdown } from '../exchange/schema.js';
export function filename(path, alt) {
  return (
    alt ||
    (path.startsWith('data:')
      ? 'image.' + path.slice(11).split(';')[0]
      : path.split('/').pop().split('?')[0]) ||
    'image'
  );
}
export function attachmentHTML(path, alt, escape, source) {
  const name = filename(path, alt);
  return (
    '<span class="note-image" role="button" tabindex="0" aria-expanded="false" contenteditable="false" data-path="' +
    escape(path) +
    '" data-source="' +
    escape(source || imageMarkdown(alt, path)) +
    '">' +
    escape(name) +
    '</span>'
  );
}
export function bindImages(root, resolve, actions) {
  for (const el of root.querySelectorAll('.note-image')) {
    if (el.dataset.ready) continue;
    el.dataset.ready = '1';
    const path = el.dataset.path;
    let preview, expanded;
    async function show(floating) {
      let img = document.createElement('img');
      img.className = floating ? 'image-hover' : 'image-open';
      img.alt = el.firstChild.textContent;
      img.referrerPolicy = 'no-referrer';
      if (floating) {
        const layer = document.createElement('div');
        layer.className = 'attachment-float';
        const status = document.createElement('span');
        status.textContent = '載入圖片中…';
        layer.append(status, img);
        if (layer.showPopover) layer.popover = 'manual';
        document.body.append(layer);
        layer.showPopover?.();
        preview = layer;
        const position = () => {
          if (!layer.isConnected) return;
          const r = el.getBoundingClientRect();
          const { width, height } = layer.getBoundingClientRect();
          const left = Math.max(6, Math.min(r.left, innerWidth - width - 6));
          const top = r.bottom + height + 12 <= innerHeight ? r.bottom + 6 : Math.max(6, r.top - height - 6);
          layer.style.left = left + 'px';
          layer.style.top = top + 'px';
        };
        const resize = new ResizeObserver(position);
        resize.observe(layer);
        position();
        const observer = new MutationObserver(() => {
          if (!el.isConnected && layer === preview) leave();
          if (!layer.isConnected) {
            observer.disconnect();
            resize.disconnect();
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      } else {
        el.append(img);
        expanded = img;
        el.setAttribute('aria-expanded', 'true');
      }
      const ready = () => {
        if (!img.isConnected) return;
        if (floating) img.parentElement.querySelector('span')?.remove();
        el.classList.remove('missing');
      };
      img.onload = ready;
      img.onerror = () => {
        if (!img.isConnected) return;
        el.classList.add('missing');
        if (floating) img.parentElement.querySelector('span')?.remove();
      };
      try {
        const url = await resolve(path, floating);
        if (img.isConnected) img.src = url;
      } catch (e) {
        if (!img.isConnected) return;
        if (e.preview) {
          try {
            const source = await e.preview();
            if (!img.isConnected) return;
            // Keep the signed URL out of the live editor, clipboard and Markdown.
            const canvas = document.createElement('canvas');
            const scale = Math.min(
              1,
              (floating ? 640 : 2560) / Math.max(source.naturalWidth, source.naturalHeight),
            );
            canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
            canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
            canvas.className = img.className;
            canvas.style.cssText = img.style.cssText;
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', img.alt);
            canvas.title = '僅供預覽，未校驗原檔內容';
            img.replaceWith(canvas);
            img = canvas;
            if (!floating) expanded = canvas;
            ready();
            return;
          } catch (error) {
            e = error;
          }
        }
        if (!img.isConnected) return;
        img.onerror();
        img.alt = e.message;
      }
    }
    function leave() {
      preview?.remove();
      preview = null;
    }
    function toggle(e) {
      e.preventDefault();
      e.stopPropagation();
      leave();
      if (expanded) {
        expanded.remove();
        expanded = null;
        el.setAttribute('aria-expanded', 'false');
      } else show(false);
    }
    function hover(e) {
      if (e.pointerType === 'touch' || e.buttons || expanded || preview) return;
      show(true);
    }
    el.addEventListener('pointerenter', hover);
    el.addEventListener('pointermove', hover);
    el.addEventListener('mouseenter', (e) => {
      if (!e.sourceCapabilities?.firesTouchEvents) hover(e);
    });
    el.addEventListener('pointerleave', leave);
    el.addEventListener('mouseleave', leave);
    el.addEventListener('pointercancel', leave);
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') toggle(e);
    });
    if (actions)
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        leave();
        actions(el);
      });
  }
}

export function snapshot(root) {
  if (!root?.querySelector('.note-image')) return root?.innerHTML;
  const copy = root.cloneNode(true);
  copy
    .querySelectorAll('.note-image')
    .forEach((el) => el.replaceWith(document.createTextNode(el.dataset.source)));
  return copy.innerHTML;
}
export function menu(el, resolve, change, repair, diagnose) {
  const dialog = document.createElement('dialog');
  const path = el.dataset.path,
    name = el.firstChild.textContent;
  function button(label, fn) {
    const b = document.createElement('button');
    b.textContent = label;
    b.type = 'button';
    b.onclick = async () => {
      dialog.close();
      try {
        await fn();
      } catch (e) {
        alert(e.message);
      }
    };
    dialog.append(b);
  }
  button('下載', async () => {
    const a = document.createElement('a');
    a.href = await resolve(path);
    a.download = name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  });
  if (change) {
    button('重新命名', () => {
      const next = prompt('檔名', name)?.trim();
      if (next) change(next, path);
    });
    button('移除引用', () => {
      if (confirm('只移除此處的圖片引用？')) change(null);
    });
  }
  if (diagnose)
    button('檢查圖片', async () => {
      const panel = document.createElement('dialog');
      const report = document.createElement('pre');
      const close = document.createElement('button');
      close.textContent = '關閉';
      close.onclick = () => panel.close();
      panel.onclose = () => panel.remove();
      report.textContent = '正在檢查圖片…';
      panel.append(report, close);
      document.body.append(panel);
      panel.showModal();
      try {
        report.textContent = await diagnose(path);
      } catch {
        report.textContent = '無法檢查，請確認登入狀態。';
      }
    });
  if (repair) button('重新配對', repair);
  button('取消', () => {});
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
export function editImages(root, repo, escape, save) {
  function bind() {
    bindImages(root, repo.resolve, (el) =>
      menu(
        el,
        repo.resolve,
        (name, path) => {
          if (!root.isConnected || !root.contains(el)) return;
          if (name) el.outerHTML = attachmentHTML(path, name, escape);
          else el.remove();
          bind();
          save();
        },
        undefined,
        repo.diagnose,
      ),
    );
  }
  async function insert(files, range) {
    const before = snapshot(root);
    const results = await Promise.all(
      files.map(async (file) => attachmentHTML(await repo.put(file), file.name, escape)),
    );
    if (
      !repo.canEdit() ||
      !root.isConnected ||
      root.hidden ||
      root.closest('[inert]') ||
      snapshot(root) !== before ||
      !root.contains(range.commonAncestorContainer)
    )
      throw Error('編輯位置已變更，請重新插入');
    const fragment = range.createContextualFragment(results.join(' ')),
      last = fragment.lastChild;
    range.deleteContents();
    range.insertNode(fragment);
    range.setStartAfter(last);
    range.collapse(true);
    if (root.contains(document.activeElement)) {
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    bind();
    save();
  }
  function receive(e) {
    const transfer = e.clipboardData || e.dataTransfer;
    const files = Array.from(transfer?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      if (e.type === 'drop' && transfer?.files.length) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!repo.canEdit()) return alert('請先載入 Firebase 卡片庫，並完成其他資料操作');
    const selection = getSelection();
    let range =
      e.type === 'drop'
        ? document.caretRangeFromPoint?.(e.clientX, e.clientY)
        : selection.rangeCount
          ? selection.getRangeAt(0).cloneRange()
          : null;
    if (!range || !root.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }
    insert(files, range).catch((err) => alert(err.message));
  }
  root.addEventListener('paste', receive);
  root.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  root.addEventListener('drop', receive);
  bind();
  return bind;
}
