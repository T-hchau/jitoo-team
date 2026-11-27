import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, layoutCircle } from '../public/map.js';

const session = (id, cwd, status, exited = false) => ({ id, cwd, state: { status }, exited });

test('nodes come from connections and session folders; trailing slashes merge', () => {
  const { nodes, edges } = buildGraph(
    [{ from: '/c/km', to: '/c/team', label: 'records' }],
    [session('s1', '/c/team/', 'working'), session('s2', '/c/solo', 'idle')],
  );
  assert.deepEqual(nodes.map((n) => n.name), ['km', 'solo', 'team'], 'sorted by name');
  assert.equal(nodes.find((n) => n.name === 'km').lane, null, 'no session → no lane');
  assert.equal(nodes.find((n) => n.name === 'team').sessionId, 's1');
  assert.deepEqual(edges, [{ from: '/c/km', to: '/c/team', label: 'records' }]);
});

test('a project with several sessions shows its most urgent one', () => {
  const { nodes } = buildGraph([], [
    session('w', '/c/x', 'working'),
    session('n', '/c/x', 'needs-input'),
    session('d', '/c/x', 'idle'),
    session('dead', '/c/x', 'needs-input', true),
  ]);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].lane.id, 'needs');
  assert.equal(nodes[0].sessionId, 'n');
});

test('nothing in, nothing out', () => {
  assert.deepEqual(buildGraph([], []), { nodes: [], edges: [] });
});

test('layoutCircle: none, one centred, many inside the box and distinct', () => {
  assert.deepEqual(layoutCircle(0, 100, 100), []);
  assert.deepEqual(layoutCircle(1, 200, 100), [{ x: 100, y: 50 }]);
  const pts = layoutCircle(7, 760, 300);
  assert.equal(pts.length, 7);
  assert.ok(pts.every((p) => p.x > 0 && p.x < 760 && p.y > 0 && p.y < 300));
  assert.equal(new Set(pts.map((p) => `${p.x},${p.y}`)).size, 7);
});
