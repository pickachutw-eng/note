import assert from 'node:assert/strict';
import test from 'node:test';
import { groupIndex, pulls } from '../assets/js/graph/group-affinity.js';
import { newPath } from '../assets/js/graph/group-colors.js';
import { createElasticDrag } from '../assets/js/graph/elastic-layout.js';
import { assignMissingPositions, settleStructure } from '../assets/js/graph/structural-layout.js';

test('reject malformed paths, preserve complete segments', () => {
  for (const invalid of [' ', '/A', 'A/', 'A/ /B', 'A//B', 'A/../B', 'A；B', 'A\nB'])
    assert.equal(newPath(invalid), '');
  assert.equal(newPath(' A ／ B '), 'A/B');
  const index = groupIndex();
  index.add(1, ['政治/國際/關係', 'A']);
  for (const [path, strength] of [
    ['政治/國際/關係', 0.09],
    ['政治/國際', 0.05],
    ['政治/國際/合作', 0.05],
    ['政治/國際化', 0.035],
    ['政治', 0.035],
    ['政治學', 0],
  ]) {
    assert.equal(pulls[index.closest([path]).rank], strength);
  }
});

const settings = { radius: () => 5, groupPaths: (n) => n.groups };
test('drag takes strongest membership once, references override groups', () => {
  const root = { id: 'root', x: 0, y: 0, groups: ['A/B/C', 'X'], neighbors: ['direct'] };
  const names = ['direct', 'indirect', 'exact', 'parent', 'rootOnly', 'none'];
  const peers = [['X'], ['X'], ['A/B/C', 'X'], ['A/B/D'], ['A/BC'], ['AA']].map((groups, i) => ({
    id: names[i],
    groups,
    x: 100 + 60 * i,
    y: 0,
  }));
  peers[0].neighbors = ['indirect'];
  const drag = createElasticDrag({
    ...settings,
    nodes: [root, ...peers],
    roots: [root],
    config: { stiffness: 1, damping: 1 },
  });
  drag.translate(0, 100);
  drag.step();
  assert.deepEqual(
    peers.map((p) => Math.round(p.y * 10)),
    [440, 120, 90, 50, 35, 0],
  );
});

test('local attraction and missing coordinates prefer closest ancestors and respect anchors', () => {
  const far = { id: 'far', x: 2000, y: 0, groups: ['A/C'] };
  const near = { id: 'near', x: 400, y: 0, groups: ['A/B/D'] };
  const root = { id: 'new', groups: ['A/B/C'] };
  const nodes = [far, near, root];
  assignMissingPositions({ ...settings, nodes });
  assert.ok(Math.hypot(root.x - 400, root.y) < 120);
  delete root.x;
  delete root.y;
  root.neighbors = ['far'];
  assignMissingPositions({ ...settings, nodes });
  assert.ok(Math.hypot(root.x - 2000, root.y) < 120);
  assert.deepEqual(
    nodes.slice(0, 2).map((n) => [n.x, n.y]),
    [
      [2000, 0],
      [400, 0],
    ],
  );
  const shifts = ['A/B/D', 'A/B', 'A', 'B'].map((path) => {
    const n = { id: 'test', x: 0, y: 0, groups: [path] };
    settleStructure({ ...settings, nodes: [near, n], root: n, reason: 'groups' });
    return n.x;
  });
  assert.ok(shifts[0] > shifts[1] && shifts[1] > shifts[2] && shifts[2] > shifts[3] && shifts[3] === 0);
});
