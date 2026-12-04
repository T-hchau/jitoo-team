import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { flowSource, TOUCHED_MAX, touchedFile } from '../src/status/sources/flow.js';
import { HUB_LINKS, PANE_SCALE, paneFit, activeLabel, chartCaption, crossingPairs, designNotes, chartFor, escapeXml, flowingEdges, flowSvg, isWorking, layoutFlow, linkFlow, linkProject, miniMap, neighborhood, nodeCard, edgeRole, wrapLabel } from '../public/flow.js';

const hook = (hook_event_name, extra = {}) => ({ paneId: 'p', kind: 'hook', payload: { hook_event_name, ...extra } });
const pre = (tool_name, tool_input, cwd = '/proj') => hook('PreToolUse', { tool_name, tool_input, cwd });
const touched = (store) => store.pane('p').touchedFiles;

test('touchedFile covers the file tools and resolves relative paths', () => {
  assert.equal(touchedFile('Read', { file_path: '/a/b.js' }), '/a/b.js');
  assert.equal(touchedFile('Edit', { file_path: '/a/./c/../b.js' }), '/a/b.js');
  assert.equal(touchedFile('MultiEdit', { file_path: '/a/b.js' }), '/a/b.js');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }, '/proj'), '/proj/src/x.js');
  assert.equal(touchedFile('NotebookEdit', { notebook_path: '/n.ipynb' }), '/n.ipynb');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }), null, 'relative without cwd');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }, 'rel'), null, 'relative cwd');
  assert.equal(touchedFile('Bash', { command: 'cat /a/b.js' }), null);
  assert.equal(touchedFile('Grep', { path: '/a' }), null);
  assert.equal(touchedFile('Read', {}), null);
  assert.equal(touchedFile('Read', { file_path: '  ' }), null);
  assert.equal(touchedFile('Read', null), null);
});

test('flow source records touched files once each, newest last', () => {
  const store = new StatusStore([flowSource]);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply(pre('Read', { file_path: '/proj/a.js' }));
  store.apply(pre('Edit', { file_path: 'b.js' }));
  store.apply(pre('Edit', { file_path: '/proj/b.js' })); // same as newest: no change
  assert.equal(emits, 2);
  store.apply(pre('Read', { file_path: '/proj/a.js' })); // moves to the end
  assert.deepEqual(touched(store), ['/proj/b.js', '/proj/a.js']);
  store.apply(pre('Bash', { command: 'ls' }));
  store.apply(hook('PostToolUse', { tool_name: 'Read', tool_input: { file_path: '/proj/c.js' } }));
  assert.deepEqual(touched(store), ['/proj/b.js', '/proj/a.js'], 'other tools and events are ignored');
});

test('flow source caps the list and resets on SessionStart', () => {
  const store = new StatusStore([flowSource]);
  for (let i = 0; i < TOUCHED_MAX + 5; i++) store.apply(pre('Read', { file_path: `/f${i}` }));
  assert.equal(touched(store).length, TOUCHED_MAX);
  assert.equal(touched(store)[0], '/f5', 'the oldest are dropped');
  store.apply(hook('SessionStart'));
  assert.equal(touched(store), undefined);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply(hook('SessionStart'));
  assert.equal(emits, 0, 'nothing to reset');
});

const node = (id, ...files) => ({ id, label: id, files });
const feat = {
  path: '/proj/.claude-team/flows/feat.json',
  nodes: [node('ui', '/proj/app.js'), node('api', '/proj/http.js', '/proj/shared.js'), node('store', '/proj/store.js', '/proj/shared.js')],
  edges: [['ui', 'api'], ['api', 'store']],
};
const other = { path: '/proj/.claude-team/flows/other.json', nodes: [node('x', '/proj/x.js'), node('y', '/proj/shared.js')], edges: [] };
const flows = [feat, other];

test('linkFlow: no touched files, no charts or no match gives null', () => {
  assert.equal(linkFlow([], flows), null);
  assert.equal(linkFlow(['/proj/app.js'], []), null);
  assert.equal(linkFlow(['/elsewhere.js'], flows), null);
  assert.equal(linkFlow(), null);
});

test('linkFlow: a node file links the chart and makes that node active', () => {
  assert.deepEqual(linkFlow(['/proj/app.js'], flows), { flow: feat, activeId: 'ui', visited: ['ui'] });
});

test('linkFlow: the chart file alone links the chart with no active node', () => {
  assert.deepEqual(linkFlow([feat.path], flows), { flow: feat, activeId: null, visited: [] });
});

test('linkFlow: the newest node file is active, others are visited in chart order', () => {
  const link = linkFlow(['/proj/store.js', '/proj/app.js', feat.path, '/proj/http.js'], flows);
  assert.equal(link.activeId, 'api');
  assert.deepEqual(link.visited, ['ui', 'api', 'store']);
});

test('linkFlow: a file outside every chart keeps the previous active node', () => {
  const link = linkFlow(['/proj/app.js', '/proj/README.md'], flows);
  assert.equal(link.flow, feat);
  assert.equal(link.activeId, 'ui');
});

test('linkFlow: the newest matching file decides between charts', () => {
  assert.equal(linkFlow(['/proj/app.js', '/proj/x.js'], flows).flow, other);
  assert.equal(linkFlow(['/proj/x.js', '/proj/app.js'], flows).flow, feat);
});

test('linkFlow: a file in two charts picks the first chart, and its first node', () => {
  const link = linkFlow(['/proj/shared.js'], flows);
  assert.equal(link.flow, feat);
  assert.equal(link.activeId, 'api', 'first node that lists the file');
  assert.deepEqual(link.visited, ['api'], 'only the first owner counts as visited');
});

const project = {
  path: '/proj/.claude-team/project.json',
  nodes: [node('front', '/proj/app.js'), node('server', '/proj/http.js', '/proj/store.js'), node('docs')],
  edges: [['front', 'server']],
};
const featLink = (part) => ({ flow: { ...feat, part }, activeId: null, visited: [] });

test('linkProject: no graph gives null; a graph always gives a link', () => {
  assert.equal(linkProject(['/proj/app.js'], null, featLink('front')), null);
  assert.deepEqual(linkProject([], project, null), { flow: project, activeId: null, visited: [] });
  assert.deepEqual(linkProject(), null);
});

test('linkProject: the newest touched file picks the active part, every owner is visited', () => {
  assert.deepEqual(linkProject(['/proj/app.js', '/proj/README.md', '/proj/store.js'], project, null), {
    flow: project, activeId: 'server', visited: ['front', 'server'],
  });
});

test('linkProject: the touched file wins over the feature part, which is still visited', () => {
  const link = linkProject(['/proj/app.js'], project, featLink('docs'));
  assert.equal(link.activeId, 'front');
  assert.deepEqual(link.visited, ['front', 'docs']);
});

test('linkProject: with no file in the graph, the feature part is active', () => {
  assert.deepEqual(linkProject(['/proj/README.md'], project, featLink('docs')), { flow: project, activeId: 'docs', visited: ['docs'] });
});

test('linkProject: a part that is not in the graph, or no part, is ignored', () => {
  for (const part of ['ghost', undefined]) {
    assert.deepEqual(linkProject(['/proj/README.md'], project, featLink(part)), { flow: project, activeId: null, visited: [] }, String(part));
  }
});

test('chartFor: a working bot shows its feature chart, otherwise the project graph', () => {
  const f = featLink('front');
  const p = linkProject([], project, f);
  for (const state of ['working', 'starting', 'needs-input']) assert.deepEqual(chartFor(state, f, p), { kind: 'feature', link: f }, state);
  for (const state of ['idle', 'done', 'stopped', undefined]) assert.deepEqual(chartFor(state, f, p), { kind: 'project', link: p }, String(state));
});

test('chartFor: falls back to whichever chart exists, or null', () => {
  const f = featLink('front');
  const p = linkProject([], project, f);
  assert.deepEqual(chartFor('working', null, p), { kind: 'project', link: p }, 'working with no feature chart');
  assert.deepEqual(chartFor('idle', f, null), { kind: 'feature', link: f }, 'idle with no project graph');
  assert.equal(chartFor('working', null, null), null);
  assert.equal(chartFor('idle', null, null), null);
});

test('chartCaption: a feature names itself and its step, or says it is mapping the flow', () => {
  const f = { flow: { ...feat, feature: 'Add session' }, activeId: 'api', visited: ['api'] };
  assert.deepEqual(chartCaption('feature', f), { title: 'Add session', line: 'on: api' });
  assert.deepEqual(chartCaption('feature', { ...f, activeId: null }), { title: 'Add session', line: 'mapping the flow' });
});

test('chartCaption: the project graph names the last part, or says idle', () => {
  const p = { flow: { ...project, nodes: [{ id: 'front', label: 'Overview cards', files: [] }] }, activeId: 'front', visited: ['front'] };
  assert.deepEqual(chartCaption('project', p), { title: 'Project', line: 'last on: Overview cards' });
  assert.deepEqual(chartCaption('project', { ...p, activeId: null }), { title: 'Project', line: 'idle' });
  assert.deepEqual(chartCaption('project', { ...p, activeId: 'ghost' }), { title: 'Project', line: 'idle' }, 'an id not in the graph');
});

const ids = (...list) => list.map((id) => ({ id, label: id, files: [] }));
const cols = (layout) => Object.fromEntries(Object.entries(layout.place).map(([id, p]) => [id, p.col]));

test('layoutFlow: a chain goes left to right', () => {
  const layout = layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['b', 'c']]);
  assert.deepEqual(cols(layout), { a: 0, b: 1, c: 2 });
  assert.equal(layout.columns, 3);
  assert.equal(layout.rows, 1);
});

test('layoutFlow: branches stack in rows and a join sits after its furthest input', () => {
  // a → b → d, a → c → e → d: d goes after e (longest path), b and c share column 1.
  const layout = layoutFlow(ids('a', 'b', 'c', 'd', 'e'), [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'e'], ['e', 'd']]);
  assert.deepEqual(cols(layout), { a: 0, b: 1, c: 1, e: 2, d: 3 });
  assert.deepEqual([layout.place.b.row, layout.place.c.row], [0, 1], 'file order within a column');
  assert.equal(layout.rows, 2);
});

test('layoutFlow: a cycle does not loop forever or push nodes away', () => {
  const layout = layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['b', 'c'], ['c', 'a'], ['b', 'b']]);
  assert.deepEqual(cols(layout), { a: 0, b: 1, c: 2 });
});

test('layoutFlow: single node, unconnected nodes, unknown edge ends', () => {
  assert.deepEqual(layoutFlow(ids('a'), []), { columns: 1, rows: 1, place: { a: { col: 0, row: 0 } }, links: [], twoWay: new Set(), via: {}, loops: [], crossed: [], crossings: 0, around: {}, lanes: { top: 0, bottom: 0 } });
  const loose = layoutFlow(ids('a', 'b'), [['a', 'zzz']]);
  assert.deepEqual(cols(loose), { a: 0, b: 0 });
  assert.equal(loose.rows, 2);
});

test('wrapLabel wraps on words, cuts long words and ends a cut label with …', () => {
  assert.deepEqual(wrapLabel('User clicks New'), ['User clicks New']);
  assert.deepEqual(wrapLabel('one two three four', 9), ['one two', 'three', 'four']);
  assert.deepEqual(wrapLabel('a'.repeat(30), 10), [`${'a'.repeat(9)}…`]);
  const cut = wrapLabel('w1 w2 w3 w4 w5 w6 w7 w8', 5, 2);
  assert.equal(cut.length, 2);
  assert.ok(cut[1].endsWith('…'));
  assert.deepEqual(wrapLabel(''), []);
});

test('escapeXml escapes markup characters', () => {
  assert.equal(escapeXml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
});

const chart = {
  path: '/proj/.claude-team/flows/f.json',
  feature: 'F',
  nodes: [
    { id: 'a', label: 'Start <here>', files: ['/proj/src/a.js', '/elsewhere/b.js'] },
    { id: 'b', label: 'Then', files: [] },
    { id: 'c', label: 'End', files: [] },
  ],
  edges: [['a', 'b'], ['b', 'c']],
};
const link = { flow: chart, activeId: 'b', visited: ['a', 'b'] };

test('flowSvg mini: one dot per node marked by state, plain lines, no labels', () => {
  const svg = flowSvg(link, { mini: true });
  assert.match(svg, /class="flow-svg mini"/);
  assert.equal((svg.match(/<circle /g) ?? []).length, 3);
  assert.match(svg, /class="flow-node visited"/);
  assert.match(svg, /class="flow-node active"/);
  assert.match(svg, /class="flow-node todo"/);
  assert.equal((svg.match(/<path class="flow-edge/g) ?? []).length, 2);
  assert.match(svg, /flow-edge lit/, 'the edge between visited nodes is lit');
  assert.ok(!svg.includes('marker-end') && !svg.includes('Start'), 'no arrows or text on the card');
});

test('flowSvg full: focusable labelled boxes with arrows and escaped text, no browser tooltip', () => {
  const svg = flowSvg(link);
  assert.match(svg, /class="flow-svg full"/);
  assert.equal((svg.match(/<rect /g) ?? []).length, 3);
  assert.equal((svg.match(/marker-end="url\(#flow-arrow\)"/g) ?? []).length, 2);
  assert.ok(svg.includes('Start &lt;here&gt;'));
  assert.ok(!svg.includes('<here>'), 'labels never reach the markup unescaped');
  assert.ok(!svg.includes('<title>'), 'the page shows its own card instead');
  assert.match(svg, /<g class="flow-node visited" data-id="a" tabindex="0" role="button" aria-label="Start &lt;here&gt;, visited">/);
  assert.ok(!svg.includes('hue-'), 'feature charts are not coloured per node');
});

test('flowSvg sizes the drawing to the layout', () => {
  const one = flowSvg({ flow: { ...chart, nodes: chart.nodes.slice(0, 1), edges: [] }, activeId: null, visited: [] });
  assert.match(one, /viewBox="0 0 192 86"/, 'one box plus padding');
  assert.match(flowSvg(link), /viewBox="0 0 592 86"/, 'three columns');
});

test('activeLabel names the current step, or null before the bot is on one', () => {
  assert.equal(activeLabel(link), 'Then');
  assert.equal(activeLabel({ ...link, activeId: null }), null);
});

test('flowingEdges: the edges into the active step, only while the bot works', () => {
  const fan = {
    flow: { nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, files: [] })), edges: [['a', 'c'], ['b', 'c'], ['c', 'd']] },
    visited: [],
  };
  assert.deepEqual(flowingEdges({ ...fan, activeId: 'c' }, true), [['a', 'c'], ['b', 'c']], 'several incoming edges');
  assert.deepEqual(flowingEdges({ ...fan, activeId: 'd' }, true), [['c', 'd']], 'one incoming edge');
  assert.deepEqual(flowingEdges({ ...fan, activeId: 'a' }, true), [], 'a first step has nothing flowing in');
  assert.deepEqual(flowingEdges({ ...fan, activeId: null }, true), [], 'no active step');
  assert.deepEqual(flowingEdges({ ...fan, activeId: 'c' }, false), [], 'an idle bot is still');
});

test('isWorking: the statuses during which charts move', () => {
  for (const s of ['working', 'starting', 'needs-input']) assert.equal(isWorking(s), true, s);
  for (const s of ['idle', 'exited', 'ended', 'stopped', undefined]) assert.equal(isWorking(s), false, String(s));
});

test('flowSvg live: a flowing path over each edge into the active step, in phase with the clock', () => {
  const svg = flowSvg(link, { live: true, phase: 1234 });
  assert.equal((svg.match(/<path class="flowing"/g) ?? []).length, 1, 'only the edge into b');
  assert.match(svg, /<path class="flowing" d="[^"]+" style="animation-duration:900ms;animation-delay:-334ms"\/>/);
  assert.equal((svg.match(/<path class="flow-edge/g) ?? []).length, 2, 'the edges themselves stay');
  assert.ok(!flowSvg(link).includes('flowing'), 'still by default');
  assert.ok(!flowSvg(link, { live: false, phase: 5 }).includes('flowing'));
  assert.equal((flowSvg(link, { mini: true, live: true }).match(/class="flowing"/g) ?? []).length, 1, 'mini charts flow too');
});

// ── Phase 8: layout without crossings, colours, the design check and the node card ──

const graph = (nodes, edges) => ({ nodes: ids(...nodes), edges });

test('layoutFlow: reorders a column to undo a crossing the file order makes', () => {
  // File order puts c above d, but a (top) feeds d and b (bottom) feeds c.
  const layout = layoutFlow(ids('a', 'b', 'c', 'd'), [['a', 'd'], ['b', 'c']]);
  assert.equal(layout.crossings, 0);
  assert.ok(layout.place.d.row < layout.place.c.row, 'd moves up beside a');
});

test('layoutFlow: with nothing to fix, file order holds', () => {
  const layout = layoutFlow(ids('a', 'b', 'c', 'd'), [['a', 'c'], ['b', 'd']]);
  assert.deepEqual([layout.place.a.row, layout.place.b.row, layout.place.c.row, layout.place.d.row], [0, 1, 0, 1]);
});

test('layoutFlow: short columns are centred', () => {
  const layout = layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['a', 'c']]);
  assert.equal(layout.place.a.row, 0.5, 'one node beside a column of two');
});

test('layoutFlow: an edge that skips columns gets a waypoint of its own, not a box\'s row', () => {
  const layout = layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['b', 'c'], ['a', 'c']]);
  const [point] = layout.via['a\0c'];
  assert.equal(layout.via['a\0c'].length, 1);
  assert.equal(point.col, 1);
  assert.notEqual(point.row, layout.place.b.row);
  assert.ok(Math.abs(layout.rows - 1.3) < 1e-9, 'the waypoint takes a thin row, not a box\'s');
  assert.ok(!('a\0b' in layout.via), 'neighbouring columns need none');
});

test('layoutFlow: returns the edges that close a cycle as loops', () => {
  assert.deepEqual(layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['b', 'c'], ['c', 'a']]).loops, [['c', 'a']]);
  assert.deepEqual(layoutFlow(ids('a', 'b'), [['a', 'b']]).loops, []);
});

test('layoutFlow: a loop edge runs around the outside, in a lane of its own, and never counts as a crossing', () => {
  // a → b → c → d, with d feeding back to a (the loop) and b → x → d below it.
  const layout = layoutFlow(ids('a', 'b', 'c', 'd', 'x'), [['a', 'b'], ['b', 'c'], ['c', 'd'], ['b', 'x'], ['x', 'd'], ['d', 'a']]);
  assert.deepEqual(layout.loops, [['d', 'a']]);
  assert.equal(Object.keys(layout.around).length, 1);
  assert.equal(layout.around['d\0a'].lane, 0);
  assert.equal(layout.lanes.top + layout.lanes.bottom, 1);
  assert.equal(layout.crossings, 0);
});

test('layoutFlow: two loops on one side nest, the shorter one inside', () => {
  const layout = layoutFlow(ids('a', 'b', 'c', 'd', 'e'), [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e'], ['d', 'b'], ['e', 'a']]);
  const [short, long] = [layout.around['d\0b'], layout.around['e\0a']];
  assert.equal(short.side, long.side);
  assert.ok(short.lane < long.lane);
});

test('flowSvg: a loop line stays outside the boxes, and the drawing grows to hold its lane', () => {
  const flow = { feature: 'f', nodes: ids('a', 'b', 'c'), edges: [['a', 'b'], ['b', 'c'], ['c', 'a']] };
  const svg = flowSvg({ flow, activeId: null, visited: [] }, { project: true });
  const plain = flowSvg({ flow: { ...flow, edges: [['a', 'b'], ['b', 'c']] }, activeId: null, visited: [] }, { project: true });
  const height = (s) => +s.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)[1];
  assert.ok(height(svg) > height(plain));
  const d = svg.match(/data-from="c" data-to="a"/) && svg.match(/<path class="flow-edge[^"]*loop[^"]*" d="([^"]+)"/)[1];
  const ys = [...d.matchAll(/[\d.]+,([\d.]+)/g)].map((m) => +m[1]);
  const boxTop = Math.min(...[...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)"/g)].map((m) => +m[1]));
  const boxBottom = Math.max(...[...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map((m) => +m[1] + +m[2]));
  assert.ok(Math.min(...ys) < boxTop || Math.max(...ys) > boxBottom, 'the line leaves the band of boxes');
});

test('flowSvg: a loop is one arch, from the top of one box to the top of the other, clear of every box between', () => {
  // a → b → c → d → a, with x under b so the middle columns differ in height.
  const flow = { feature: 'f', nodes: ids('a', 'b', 'x', 'c', 'd'), edges: [['a', 'b'], ['a', 'x'], ['b', 'c'], ['x', 'c'], ['c', 'd'], ['d', 'a']] };
  const svg = flowSvg({ flow, activeId: null, visited: [] }, { project: true });
  const d = svg.match(/<path class="flow-edge[^"]*loop[^"]*" d="([^"]+)"/)[1];
  const n = d.match(/-?[\d.]+/g).map(Number);
  assert.equal(n.length, 8, 'one cubic: M plus one C');
  const [x0, y0, x1, y1, x2, y2, x3, y3] = n;
  const boxes = [...svg.matchAll(/data-id="(\w+)"[^>]*><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map(([, id, x, y, w, h]) => ({ id, x: +x, y: +y, w: +w, h: +h }));
  const box = (id) => boxes.find((b) => b.id === id);
  assert.equal(y0, box('d').y, 'leaves the top of the box it starts from');
  assert.equal(y3, box('a').y, 'lands on the top of the box it ends at');
  for (let t = 0; t <= 1; t += 0.02) {
    const u = 1 - t;
    const x = u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3;
    const y = u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3;
    for (const b of boxes.filter((b) => b.id !== 'a' && b.id !== 'd')) assert.ok(x < b.x || x > b.x + b.w || y < b.y, `clears ${b.id}`);
  }
});

test('flowSvg: a loop runs around when the chart runs down too', () => {
  const flow = { feature: 'f', nodes: ids('a', 'b', 'c'), edges: [['a', 'b'], ['b', 'c'], ['c', 'a']] };
  const svg = flowSvg({ flow, activeId: null, visited: [] }, { project: true, vertical: true });
  const d = svg.match(/<path class="flow-edge[^"]*loop[^"]*" d="([^"]+)"/)[1];
  const xs = [...d.matchAll(/([\d.]+),[\d.]+/g)].map((m) => +m[1]);
  const lefts = [...svg.matchAll(/<rect x="([\d.]+)"/g)].map((m) => +m[1]);
  assert.ok(Math.min(...xs) < Math.min(...lefts) || Math.max(...xs) > Math.max(...lefts) + 214, 'the line leaves the band of boxes');
});

test('layoutFlow: a crossing no order can avoid is kept and named', () => {
  // Every top node feeds every bottom node: two of the four edges must cross.
  const layout = layoutFlow(ids('a', 'b', 'c', 'd'), [['a', 'c'], ['a', 'd'], ['b', 'c'], ['b', 'd']]);
  assert.equal(layout.crossings, 1);
  assert.deepEqual(layout.crossed, [[['a', 'd'], ['b', 'c']]]);
});

test('crossingPairs: crossing segments only, never ones sharing an end', () => {
  const place = { a: { col: 0, row: 0 }, b: { col: 0, row: 1 }, c: { col: 1, row: 0 }, d: { col: 1, row: 1 } };
  assert.deepEqual(crossingPairs(place, [['a', 'd'], ['b', 'c']]), [[0, 1]]);
  assert.deepEqual(crossingPairs(place, [['a', 'c'], ['b', 'd']]), [], 'parallel');
  assert.deepEqual(crossingPairs(place, [['a', 'c'], ['a', 'd']]), [], 'same start');
  assert.deepEqual(crossingPairs(place, [['a', 'zzz'], ['b', 'c']]), [], 'unknown end');
});

test('designNotes: a clean graph says so', () => {
  const notes = designNotes(graph(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']]));
  assert.equal(notes.clean, true);
  assert.equal(notes.text, 'Clean: no loops, hubs, crossings or file problems');
  assert.deepEqual(notes.byNode, {});
});

const checked = (checks) => ({ ...graph(['a', 'b'], [['a', 'b']]), checks });

test('designNotes: missing and unowned files each add a note, first 3 paths by name, then how many more', () => {
  const notes = designNotes(checked({ missing: ['src/b.js'], unowned: ['z.js', 'x.js', 'y.js', 'w.js', 'v.js'] }));
  assert.equal(notes.clean, false);
  assert.equal(notes.text, '⚠ 1 listed file missing: src/b.js · 5 files not in any part: v.js, w.js, x.js and 2 more');
  const two = designNotes(checked({ missing: ['b.js', 'a.js'], unowned: ['x.js'] }));
  assert.equal(two.text, '⚠ 2 listed files missing: a.js, b.js · 1 file not in any part: x.js');
  assert.equal(designNotes(checked({ missing: [], unowned: ['a.js', 'b.js', 'c.js'] })).text, '⚠ 3 files not in any part: a.js, b.js, c.js', 'exactly 3: no "more"');
});

test('designNotes: a part that lists a missing file gets a warning on its card', () => {
  const flow = checked({ missing: ['src/gone.js'], unowned: null });
  flow.nodes[0].files = ['/p/src/a.js', '/p/src/gone.js'];
  flow.nodes[1].files = ['/p/lib/src/gone.js.bak', '/p/xsrc/gone.js'];
  assert.deepEqual(designNotes(flow).byNode, { a: ["Lists a file that doesn't exist: src/gone.js"] });
});

test('designNotes: empty checks, unowned not known yet, or no checks at all read as clean', () => {
  for (const checks of [{ missing: [], unowned: [] }, { missing: [], unowned: null }, undefined]) {
    const notes = designNotes(checked(checks));
    assert.equal(notes.clean, true, JSON.stringify(checks));
    assert.deepEqual(notes.byNode, {});
  }
});

test('designNotes: names a loop as its path back to the start', () => {
  const notes = designNotes(graph(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['c', 'a']]));
  assert.equal(notes.clean, false);
  assert.deepEqual(notes.cycles, [['a', 'b', 'c']]);
  assert.equal(notes.text, '⚠ 1 loop: a → b → c → a');
});

test('designNotes: a part with HUB_LINKS links is a hub, one fewer is not', () => {
  const leaves = Array.from({ length: HUB_LINKS }, (_, i) => `n${i}`);
  const hub = designNotes(graph(['h', ...leaves], leaves.map((n) => ['h', n])));
  assert.deepEqual(hub.hubs, [{ id: 'h', label: 'h', links: HUB_LINKS }]);
  assert.equal(hub.text, `⚠ hub: h (${HUB_LINKS} links)`);
  assert.deepEqual(hub.byNode.h, [`Hub: linked to ${HUB_LINKS} parts. Could it be split?`]);
  const fewer = leaves.slice(1);
  assert.deepEqual(designNotes(graph(['h', ...fewer], fewer.map((n) => ['h', n]))).hubs, []);
  // Two edges between the same pair are one link.
  assert.deepEqual(designNotes(graph(['h', 'x', ...fewer.slice(1)], [['h', 'x'], ['x', 'h'], ...fewer.slice(1).map((n) => ['h', n])])).hubs, []);
});

test('designNotes: counts the crossings, and each part\'s card says how often its lines cross', () => {
  const notes = designNotes(graph(['a', 'b', 'c', 'd'], [['a', 'c'], ['a', 'd'], ['b', 'c'], ['b', 'd']]));
  assert.equal(notes.crossings, 1);
  assert.equal(notes.text, '⚠ 1 crossing');
  assert.deepEqual(notes.byNode.a, ['Its lines cross others 1 time']);
});

const parts = {
  feature: 'Project',
  nodes: [
    { id: 'api', label: 'API', about: 'Serves <data>', files: ['/proj/src/http.js', '/proj/src/guard.js', '/proj/server.js'] },
    { id: 'ui', label: 'Page', files: [] },
    { id: 'db', label: 'Store', files: ['/other/db.js'] },
  ],
  edges: [['api', 'ui'], ['ui', 'db'], ['db', 'api']],
};
const projectLink = { flow: parts, activeId: 'ui', visited: ['api', 'ui'] };

test('flowSvg project: each part in its colour, edges in their source colour, the about line escaped', () => {
  const svg = flowSvg(projectLink, { project: true });
  assert.match(svg, /class="flow-svg full project"/);
  assert.match(svg, /class="flow-node visited hue-0"/);
  assert.match(svg, /class="flow-node active hue-1"/);
  assert.match(svg, /class="flow-edge lit hue-0"/, 'api → ui leaves in api\'s colour');
  assert.ok(svg.includes('<tspan class="about"') && svg.includes('Serves &lt;data&gt;'));
  assert.ok(!svg.includes('<data>'));
});

test('flowSvg project: loop edges are marked, hubs get a badge, edges name their ends', () => {
  const loop = flowSvg(projectLink, { project: true });
  assert.match(loop, /class="flow-edge loop hue-2"/, 'db → api closes the loop');
  assert.match(loop, /data-from="db" data-to="api"/, 'so the page can light up a part\'s lines');
  const leaves = Array.from({ length: HUB_LINKS }, (_, i) => `n${i}`);
  const star = { flow: { feature: 'P', ...graph(['h', ...leaves], leaves.map((n) => ['h', n])) }, activeId: null, visited: [] };
  const svg = flowSvg(star, { project: true });
  assert.match(svg, /class="flow-node todo hue-0 hub"/);
  assert.equal((svg.match(/class="flow-hub"/g) ?? []).length, 1);
  assert.ok(!flowSvg(projectLink).includes(' loop'), 'feature charts get no design check');
});

test('flowSvg: a long edge runs through its waypoint', () => {
  const skip = { flow: { feature: 'F', ...graph(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['a', 'c']]) }, activeId: null, visited: [] };
  const edges = flowSvg(skip).match(/<path class="flow-edge[^"]*" d="[^"]*"/g);
  assert.equal(edges.length, 3);
  assert.ok(edges[2].includes(' L'), 'the a → c edge runs straight across its waypoint');
  assert.ok(!edges[0].includes(' L'));
});

test('flowSvg mini project: dots in each part\'s colour', () => {
  const svg = flowSvg(projectLink, { mini: true, project: true });
  assert.match(svg, /<circle class="flow-node visited hue-0"/);
  assert.match(svg, /<circle class="flow-node todo hue-2"/);
});

test('nodeCard: name, about, colour, state, files by folder relative to the session, links by name', () => {
  assert.deepEqual(nodeCard(projectLink, 'api', '/proj', { project: true }), {
    label: 'API',
    about: 'Serves <data>',
    hue: 0,
    state: 'visited',
    groups: [{ dir: 'src/', files: ['http.js', 'guard.js'] }, { dir: '', files: ['server.js'] }],
    from: [{ label: 'Store', role: null }],
    to: [{ label: 'Page', role: null }],
    warnings: ['In a loop: API → Page → Store → API'],
  });
});

test('nodeCard: no about, files outside the folder, feature charts uncoloured, unknown node', () => {
  const card = nodeCard(projectLink, 'db', '/proj');
  assert.equal(card.about, null);
  assert.equal(card.hue, null);
  assert.equal(card.state, 'not yet');
  assert.deepEqual(card.groups, [{ dir: '/other/', files: ['db.js'] }]);
  assert.equal(nodeCard(projectLink, 'nope', '/proj'), null);
});

test('nodeCard: each link carries its role from the chart', () => {
  const link = { ...projectLink, flow: { ...parts, roles: { 'api\0ui': 'pages and data' } } };
  const card = nodeCard(link, 'api', '/proj');
  assert.deepEqual(card.to, [{ label: 'Page', role: 'pages and data' }]);
  assert.deepEqual(card.from, [{ label: 'Store', role: null }]);
  assert.equal(edgeRole(link.flow, ['ui', 'db']), null);
});

test('layoutFlow: edges both ways are one two-way link, not a loop', () => {
  const layout = layoutFlow(ids('a', 'b', 'c'), [['a', 'b'], ['b', 'a'], ['b', 'c']]);
  assert.deepEqual(layout.links, [['a', 'b'], ['b', 'c']]);
  assert.deepEqual([...layout.twoWay], ['a\0b']);
  assert.deepEqual(layout.loops, []);
  assert.equal(designNotes(graph(['a', 'b'], [['a', 'b'], ['b', 'a']])).clean, true);
});

test('flowSvg: a two-way link is one line with an arrow at each end', () => {
  const svg = flowSvg({ flow: { feature: 'F', ...graph(['a', 'b'], [['a', 'b'], ['b', 'a']]) }, activeId: null, visited: [] });
  assert.equal((svg.match(/<path class="flow-edge/g) ?? []).length, 1);
  assert.match(svg, /marker-start="url\(#flow-arrow\)"/);
});

test('flowSvg live: dots run backwards along a two-way line into the active step', () => {
  const svg = flowSvg({ flow: { feature: 'F', ...graph(['a', 'b'], [['a', 'b'], ['b', 'a']]) }, activeId: 'a', visited: ['a'] }, { live: true });
  assert.match(svg, /class="flowing"[^>]*animation-direction:reverse/);
});

test('layoutFlow: a node nothing feeds sits just before the node it feeds', () => {
  // a → b → c → d, and x feeds only d: x moves next to d instead of waiting in the first column.
  const layout = layoutFlow(ids('a', 'b', 'c', 'd', 'x'), [['a', 'b'], ['b', 'c'], ['c', 'd'], ['x', 'd']]);
  assert.equal(layout.place.x.col, 2);
  assert.deepEqual(layout.via, {}, 'no long edge left');
});

test('paneFit: a wide chart in a short pane runs across or down, whichever is bigger; the full view fits everything', () => {
  const flow = { feature: 'f', nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id, files: [] })), edges: [['a', 'b'], ['b', 'c']] };
  assert.equal(paneFit(flow, 900, 200).vertical, false, 'a wide, short pane: left to right');
  assert.equal(paneFit(flow, 200, 900).vertical, true, 'a tall, narrow pane: top to bottom');
  const big = { ...flow, nodes: Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, label: `n${i}`, files: [] })), edges: [] };
  assert.equal(paneFit(big, 300, 200).scale, PANE_SCALE.min, 'readable text wins, the pane scrolls');
  assert.ok(paneFit(big, 300, 200, { fitAll: true }).scale < PANE_SCALE.min, 'fit all shrinks below it');
  const full = paneFit(flow, 900, 700, { full: true });
  assert.equal(full.compact, false);
  assert.ok(full.scale <= PANE_SCALE.fullMax);
});

test('paneFit: direction forces the steps across or down, auto picks the better fit', () => {
  const flow = { feature: 'f', nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id, files: [] })), edges: [['a', 'b'], ['b', 'c']] };
  assert.equal(paneFit(flow, 900, 200, { direction: 'down' }).vertical, true);
  assert.equal(paneFit(flow, 200, 900, { direction: 'across' }).vertical, false);
  assert.equal(paneFit(flow, 900, 200, { direction: 'auto' }).vertical, false);
});

test('paneFit: vertical is the tall drawing and horizontal the wide one, whichever way the steps have to run', () => {
  const node = (id) => ({ id, label: id, files: [] });
  const chain = { feature: 'f', nodes: ['a', 'b', 'c', 'd'].map(node), edges: [['a', 'b'], ['b', 'c'], ['c', 'd']] };
  assert.equal(paneFit(chain, 600, 600, { direction: 'down' }).vertical, true, 'a chain is tall when its steps run down');
  assert.equal(paneFit(chain, 600, 600, { direction: 'down' }).tall, true);
  // Eight boxes feeding one: run down they make a wide drawing, so the tall one runs across.
  const fan = { feature: 'f', nodes: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'z'].map(node), edges: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => [id, 'z']) };
  const tall = paneFit(fan, 600, 600, { direction: 'down' });
  assert.deepEqual([tall.vertical, tall.tall], [false, true], 'steps across, drawing tall');
  const wide = paneFit(fan, 600, 600, { direction: 'across' });
  assert.deepEqual([wide.vertical, wide.tall], [true, false], 'steps down, drawing wide');
});

test('neighborhood: feeders, the lit step and next steps, with roles and +N more', () => {
  const flow = {
    nodes: ['a', 'b', 'c', 'x', 'y', 'z'].map((id) => ({ id, label: id.toUpperCase(), files: [] })),
    edges: [['a', 'x'], ['b', 'x'], ['c', 'x'], ['x', 'y'], ['x', 'z']],
    roles: { 'b\0x': 'rows', 'x\0y': 'routes' },
  };
  const near = neighborhood({ flow, activeId: 'x', visited: ['a', 'x'] }, 2);
  assert.equal(near.current.label, 'X');
  assert.equal(near.waiting, false);
  assert.deepEqual(near.prev.items.map((i) => [i.id, i.visited]), [['a', true], ['b', false]]);
  assert.equal(near.prev.more, 1);
  assert.deepEqual(near.next.items.map((i) => i.id), ['y', 'z']);
  assert.equal(near.next.more, 0);
  assert.equal(near.inRole, 'rows');
  assert.equal(near.outRole, 'routes');
});

test('neighborhood: no lit step falls back to the first node, waiting; self loops and edge cases ignored', () => {
  const flow = { nodes: [{ id: 'a', label: 'A', files: [], about: 'first' }, { id: 'b', label: 'B', files: [] }], edges: [['a', 'a'], ['a', 'b'], ['a', 'b']] };
  const near = neighborhood({ flow, activeId: null, visited: [] });
  assert.equal(near.current.id, 'a');
  assert.equal(near.current.about, 'first');
  assert.equal(near.waiting, true);
  assert.deepEqual(near.prev, { items: [], more: 0 });
  assert.deepEqual(near.next.items.map((i) => i.id), ['b']);
  assert.equal(near.inRole, null);
  const one = neighborhood({ flow: { nodes: [{ id: 'solo', label: 'Solo', files: [] }], edges: [] }, activeId: 'solo', visited: [] });
  assert.equal(one.current.about, null);
  assert.equal(one.next.items.length, 0);
  const twoWay = neighborhood({ flow: { nodes: flow.nodes, edges: [['a', 'b'], ['b', 'a']] }, activeId: 'a', visited: [] });
  assert.deepEqual([twoWay.prev.items.map((i) => i.id), twoWay.next.items], [['b'], []]);
});

test('mini map: a dot per node, the lit one marked, no chart text', () => {
  const flow = { nodes: [{ id: 'a', label: '<b>A</b>', files: [] }, { id: 'b', label: 'B', files: [] }], edges: [['a', 'b']] };
  const svg = miniMap({ flow, activeId: 'b', visited: ['a', 'b'] });
  assert.equal((svg.match(/<rect/g) ?? []).length, 2);
  assert.equal((svg.match(/mini-dot active/g) ?? []).length, 1);
  assert.match(svg, /mini-dot visited/);
  assert.doesNotMatch(svg, /<b>|A</);
  assert.doesNotMatch(svg, /NaN/);
  assert.doesNotMatch(miniMap({ flow: { nodes: [{ id: 'x', label: 'X', files: [] }], edges: [] }, activeId: null, visited: [] }), /NaN/);
});
