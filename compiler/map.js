import { layout } from '../assets/js/exchange/layout.js';
import { references } from './relations.js';
export function showMap(cards, select) {
  const dialog = document.createElement('dialog'),
    choice = document.createElement('select'),
    close = document.createElement('button');
  dialog.className = 'map';
  close.textContent = '關閉地圖';
  close.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  choice.add(new Option('全域地圖', ''));
  for (const [id, name] of new Map(cards.flatMap((c) => c.positions.map((p) => [p.board, p.name]))))
    choice.add(new Option(name, id));
  const frame = document.createElement('div');
  dialog.append(close, choice, frame);
  document.body.append(dialog);
  dialog.showModal();
  function draw() {
    const points = layout(cards, choice.value);
    const svg = (tag, attrs) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    const xs = [...points.values()].map((p) => p[0]),
      ys = [...points.values()].map((p) => p[1]);
    if (!xs.length) {
      frame.textContent = '沒有座標';
      return;
    }
    const x = Math.min(...xs) - 100,
      y = Math.min(...ys) - 40;
    const map = svg('svg', {
      viewBox: [x, y, Math.max(...xs) - x + 100, Math.max(...ys) - y + 40].join(' '),
      width: '100%',
      height: '100%',
    });
    frame.replaceChildren(map);
    const marker = svg('marker', {
      id: 'tip',
      markerWidth: 8,
      markerHeight: 8,
      refX: 8,
      refY: 4,
      orient: 'auto',
    });
    marker.append(svg('path', { d: 'M0 0 L8 4 L0 8Z', fill: '#56887c' }));
    map.append(marker);
    for (const c of cards) {
      if (!points.has(c.id)) continue;
      const [x1, y1] = points.get(c.id);
      for (const id of new Set([...c.links, ...references(cards, c).matches])) {
        if (!points.has(id)) continue;
        const [a, b] = points.get(id),
          angle = Math.atan2(b - y1, a - x1);
        map.append(
          svg('line', {
            x1,
            y1,
            x2: a - 9 * Math.cos(angle),
            y2: b - 9 * Math.sin(angle),
            stroke: '#56887c',
            'marker-end': 'url(#tip)',
          }),
        );
      }
    }
    for (const c of cards)
      if (points.has(c.id)) {
        const [cx, cy] = points.get(c.id),
          g = svg('g', { cursor: 'pointer' }),
          text = svg('text', { x: cx, y: cy + 24, 'text-anchor': 'middle', 'font-size': 13 });
        text.textContent = c.title.slice(0, 22);
        g.append(svg('circle', { cx, cy, r: 8, fill: '#167762' }), text);
        g.onclick = () => {
          dialog.close();
          select(c);
        };
        map.append(g);
      }
  }
  choice.onchange = draw;
  draw();
}
