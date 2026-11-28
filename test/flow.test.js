import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { flowSource, TOUCHED_MAX, touchedFile } from '../src/status/sources/flow.js';
import { activeLabel, chartCaption, chartFor, chartTabs, escapeXml, flowSvg, layoutFlow, linkFlow, linkProject, wrapLabel } from '../public/flow.js';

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

test('chartTabs: one tab per chart the bot has, feature first', () => {
  const f = featLink('front');
  const p = linkProject([], project, f);
  assert.deepEqual(chartTabs({ feature: f, project: p }), [{ kind: 'feature', label: 'Feature' }, { kind: 'project', label: 'Project' }]);
  assert.deepEqual(chartTabs({ feature: null, project: p }), [{ kind: 'project', label: 'Project' }]);
  assert.deepEqual(chartTabs({ feature: f, project: null }), [{ kind: 'feature', label: 'Feature' }]);
  assert.deepEqual(chartTabs({ feature: null, project: null }), []);
  assert.deepEqual(chartTabs(undefined), [], 'a session that is gone');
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
  assert.deepEqual(layoutFlow(ids('a'), []), { columns: 1, rows: 1, place: { a: { col: 0, row: 0 } } });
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

test('flowSvg full: labelled boxes with arrows, escaped text and files relative to the folder', () => {
  const svg = flowSvg(link, { cwd: '/proj' });
  assert.match(svg, /class="flow-svg full"/);
  assert.equal((svg.match(/<rect /g) ?? []).length, 3);
  assert.equal((svg.match(/marker-end="url\(#flow-arrow\)"/g) ?? []).length, 2);
  assert.ok(svg.includes('Start &lt;here&gt;'));
  assert.ok(!svg.includes('<here>'), 'labels never reach the markup unescaped');
  assert.ok(svg.includes('<title>Start &lt;here&gt;\nsrc/a.js\n/elsewhere/b.js</title>'));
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
