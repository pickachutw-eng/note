import { cleanGroupPath, newPath, groupColor } from '../graph/group-colors.js';
import { ancestors } from '../graph/group-affinity.js';

const label = (path) => path.replaceAll('/', ' / ');
const parent = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

export function mountGroups(host, { read, write, catalog, readonly = false }) {
  if (!host) return;
  const doc = host.ownerDocument,
    win = doc.defaultView;
  function element(tag, cls, text = '') {
    const el = doc.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function button(cls, text, title, action) {
    const el = element('button', cls, text);
    el.type = 'button';
    el.title = title;
    el.setAttribute('aria-label', title);
    el.onclick = action;
    return el;
  }
  const tags = element('div', 'group-tags');
  host.replaceChildren(tags);
  const menu = element('div', 'group-menu'),
    input = element('input', 'group-search'),
    list = element('div', 'group-options');
  menu.setAttribute('popover', 'auto');
  input.placeholder = '搜尋或建立群組';
  input.setAttribute('aria-label', input.placeholder);
  menu.append(input, list);
  host.append(menu);
  let paths = [],
    choices = [],
    cursor = 0,
    expanded = new Set(),
    keys = [],
    branches,
    composing = false;
  const add = button('group-add', '＋', '新增群組', open);
  function commit(next) {
    write(next);
    refresh();
  }
  function reorder(from, to) {
    if (to < 0 || to >= paths.length || from === to) return;
    const next = [...paths];
    next.splice(to, 0, ...next.splice(from, 1));
    commit(next);
  }
  function refresh() {
    paths = [...new Set(read().map(cleanGroupPath).filter(Boolean))];
    const { colorFor = groupColor } = catalog();
    const signature = JSON.stringify([paths, paths.map((p) => colorFor(p))]);
    if (tags.dataset.signature === signature) return;
    tags.dataset.signature = signature;
    tags.replaceChildren();
    paths.forEach((path, i) => {
      const tag = element('span', 'group-tag');
      tag.dataset.path = path;
      tag.style.setProperty('--group-color', colorFor(path));
      const grip = button(
        'group-grip',
        label(path),
        (i ? '' : '主要群組 · ') + label(path) + ' · 拖曳排序或點選置頂',
        () => reorder(i, 0),
      );
      grip.disabled = readonly;
      tag.append(grip);
      if (!readonly) {
        grip.onkeydown = (e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
            reorder(i, to);
            tags.children[to]?.firstChild?.focus();
          }
        };
        grip.onpointerdown = (e) => {
          if (e.button !== 0) return;
          grip.setPointerCapture(e.pointerId);
          grip.onpointercancel = () => {
            grip.onpointerup = null;
          };
          grip.onpointerup = (end) => {
            const target = doc.elementFromPoint(end.clientX, end.clientY)?.closest('.group-tag');
            if (!target || !tags.contains(target) || target === tag) return;
            reorder(i, paths.indexOf(target.dataset.path));
          };
        };
        tag.append(
          button('group-remove', '×', '移除 ' + label(path), () => commit(paths.filter((p) => p !== path))),
        );
      }
      tags.append(tag);
    });
    if (!readonly) tags.append(add);
    if (menu.matches(':popover-open')) draw();
  }
  function position() {
    const rect = add.getBoundingClientRect(),
      v = win.visualViewport;
    const x = v?.offsetLeft || 0,
      y = v?.offsetTop || 0,
      w = v?.width || win.innerWidth,
      h = v?.height || win.innerHeight;
    const below = y + h - rect.bottom,
      above = rect.top - y;
    const down = below >= 260 || below >= above;
    const width = Math.min(350, w - 16);
    Object.assign(menu.style, {
      width: width + 'px',
      left: Math.max(x + 8, Math.min(rect.left, x + w - width - 8)) + 'px',
      maxHeight: Math.max(100, Math.max(down ? below : above, 100) - 12) + 'px',
    });
    menu.style.top =
      Math.max(
        y + 4,
        Math.min(y + h - menu.offsetHeight - 4, down ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4),
      ) + 'px';
  }
  function open() {
    if (menu.matches(':popover-open')) return menu.hidePopover();
    const all = new Set([...catalog().paths, ...paths].flatMap(ancestors));
    const collator = new Intl.Collator('zh-Hant');
    keys = [...all].sort((a, b) => {
      const x = a.split('/'),
        y = b.split('/');
      for (let i = 0; i < Math.min(x.length, y.length); i++) {
        if (x[i] !== y[i]) return collator.compare(x[i], y[i]) || (x[i] < y[i] ? -1 : 1);
      }
      return x.length - y.length;
    });
    branches = new Set(keys.map(parent));
    expanded.clear();
    cursor = 0;
    input.value = '';
    menu.showPopover();
    draw();
    input.focus({ preventScroll: true });
    const controller = new win.AbortController();
    const opts = { signal: controller.signal };
    for (const view of [win, win.visualViewport].filter(Boolean)) {
      view.addEventListener('resize', position, opts);
      view.addEventListener('scroll', position, opts);
    }
    doc.addEventListener(
      'scroll',
      (e) => {
        if (!menu.contains(e.target)) position();
      },
      { capture: true, ...opts },
    );
    menu.addEventListener('beforetoggle', () => controller.abort(), { once: true });
  }
  function activate() {
    choices.forEach(({ el }, i) => el.classList.toggle('active', i === cursor));
    choices[cursor]?.el.scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    choices = [];
    list.replaceChildren();
    const query = input.value.trim().replace(/\s*[/／]\s*/g, '/'),
      valid = newPath(input.value);
    const visible = new Set(['']);
    function row(path, create = false) {
      const selected = paths.includes(path),
        line = element('div', 'group-option');
      const toggle = () => {
        expanded.has(path) ? expanded.delete(path) : expanded.add(path);
        draw();
        input.focus();
      };
      if (!query) {
        line.style.paddingLeft = Math.min(5, path.split('/').length - 1) * 14 + 'px';
        if (branches.has(path))
          line.append(button('group-toggle', expanded.has(path) ? '▾' : '▸', '展開或收合 ' + path, toggle));
        else line.style.paddingLeft = parseInt(line.style.paddingLeft) + 30 + 'px';
      }
      const choose = () => {
        if (selected) return;
        menu.hidePopover();
        commit([...paths, path]);
        add.focus({ preventScroll: true });
      };
      const pick = button(
        'group-pick',
        (create ? '＋ 建立 ' : selected ? '✓ ' : '') + (query ? label(path) : path.split('/').at(-1)),
        path,
        choose,
      );
      pick.setAttribute('aria-pressed', String(selected));
      line.append(pick);
      if (!create)
        line.append(
          button('group-child', '＋', '新增子群組 ' + path, () => {
            input.value = path + '/';
            cursor = 0;
            draw();
            input.focus();
          }),
        );
      choices.push({ el: line, path, choose, toggle });
      list.append(line);
    }
    for (const path of keys) {
      if (query ? !path.toLowerCase().includes(query.toLowerCase()) : !visible.has(parent(path))) continue;
      if (expanded.has(path)) visible.add(path);
      row(path);
    }
    if (valid && !keys.includes(valid)) row(valid, true);
    if (!choices.length)
      list.textContent = query.endsWith('/')
        ? '輸入子群組名稱'
        : query
          ? '請輸入有效群組名稱'
          : '輸入名稱建立根群組';
    cursor = Math.max(0, Math.min(cursor, choices.length - 1));
    position();
    activate();
  }
  menu.oninput = (e) => {
    e.stopPropagation();
    cursor = 0;
    if (!composing) draw();
  };
  input.oncompositionstart = () => (composing = true);
  input.oncompositionend = () => {
    composing = false;
    draw();
  };
  menu.onkeydown = (e) => {
    e.stopPropagation();
    if (composing || e.isComposing || e.keyCode === 229) return;
    const item = choices[cursor];
    if (e.key === 'Escape') {
      menu.hidePopover();
      add.focus();
    } else if (e.target !== input || !item) return;
    else if (e.key === 'Enter') item.choose();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      cursor = (cursor + choices.length + (e.key === 'ArrowDown' ? 1 : -1)) % choices.length;
      activate();
    } else if (!input.value && e.key === 'ArrowRight' && branches.has(item.path) && !expanded.has(item.path))
      item.toggle();
    else if (!input.value && e.key === 'ArrowLeft' && expanded.has(item.path)) item.toggle();
    else if (!input.value && e.key === 'ArrowLeft' && parent(item.path)) {
      cursor = choices.findIndex((c) => c.path === parent(item.path));
      activate();
    } else if (!input.value && e.key === 'ArrowRight' && expanded.has(item.path)) {
      cursor++;
      activate();
    } else return;
    e.preventDefault();
  };
  refresh();
  return refresh;
}
