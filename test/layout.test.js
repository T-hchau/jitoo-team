import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHART_POSITIONS, SPLIT_KEYS, VIEW_DEFAULTS, VIEW_KEY, chartFraction, chartKey, dividerShift, isSideways, countsText, filesList, gridShape, groupByFolder, kindsOf, lastActions, listSignature, loadView, modeOf, partOf, pickChart, saveView, startableFolders, stepOf } from '../public/layout.js';
import { flowSvg } from '../public/flow.js';

const bot = (id, cwd, status, extra = {}) => ({ id, name: cwd.split('/').pop(), cwd, state: { status }, exited: false, ...extra });
const link = (activeId = 'a', visited = ['a']) => ({ flow: { feature: 'F', nodes: [{ id: 'a', label: 'A', files: [] }, { id: 'b', label: 'B', files: [] }], edges: [['a', 'b']] }, activeId, visited });

test('mode: a bot view only for a bot that has a terminal', () => {
  assert.equal(modeOf(null, ['a']), 'dashboard');
  assert.equal(modeOf('a', ['a', 'b']), 'bot');
  assert.equal(modeOf('gone', ['a']), 'dashboard');
});

test('sidebar groups by folder, urgent bots and groups first, off duty last', () => {
  const list = [
    bot('1', '/p/web', 'working'),
    bot('2', '/p/api', 'needs-input'),
    bot('3', '/p/web', 'idle'),
    bot('4', '/p/api', 'ended'),
    bot('5', '/p/web', 'needs-input'),
  ];
  const { groups, off } = groupByFolder(list);
  assert.deepEqual(groups.map((g) => g.name), ['api', 'web']);
  assert.deepEqual(groups[1].items.map((s) => s.id), ['5', '3', '1']);
  assert.deepEqual(off.map((s) => s.id), ['4']);
  assert.deepEqual(groupByFolder([]), { groups: [], off: [] });
});

test('a dead process goes off duty whatever its last status', () => {
  const { groups, off } = groupByFolder([bot('1', '/p/a', 'working', { exited: true }), bot('2', '/p/a', 'working')]);
  assert.deepEqual(off.map((s) => s.id), ['1']);
  assert.equal(groups[0].items.length, 1);
});

test('grid shape follows the bot count', () => {
  assert.deepEqual(gridShape(1), { cols: 1, rows: 1, scroll: false });
  assert.deepEqual(gridShape(2), { cols: 1, rows: 2, scroll: false });
  assert.deepEqual(gridShape(4), { cols: 2, rows: 2, scroll: false });
  assert.deepEqual(gridShape(5), { cols: 3, rows: 2, scroll: false });
  assert.deepEqual(gridShape(6), { cols: 3, rows: 2, scroll: false });
  assert.deepEqual(gridShape(7), { cols: 3, rows: 3, scroll: true });
});

test('last actions are the newest few, and tolerate nothing', () => {
  const recent = [1, 2, 3, 4, 5].map((n) => ({ text: `t${n}`, at: n }));
  assert.deepEqual(lastActions(recent).map((r) => r.text), ['t1', 't2', 't3']);
  assert.equal(lastActions(recent, 5).length, 5);
  assert.deepEqual(lastActions(undefined), []);
});

test('chart key: same content same key, a new step or live change a new one', () => {
  const k = chartKey('feature', link('a'), true);
  assert.equal(chartKey('feature', link('a'), true), k);
  assert.notEqual(chartKey('feature', link('b', ['a', 'b']), true), k);
  assert.notEqual(chartKey('feature', link('a'), false), k);
  assert.notEqual(chartKey('project', link('a'), true), k);
  assert.equal(chartKey('feature', null, true), '');
});

test('which charts a bot has and which one the bot view shows', () => {
  const both = { feature: link(), project: link() };
  assert.deepEqual(kindsOf(both), ['feature', 'project']);
  assert.deepEqual(kindsOf({ feature: null, project: link() }), ['project']);
  assert.deepEqual(kindsOf(undefined), []);
  assert.equal(pickChart(both, 'auto', 'project'), 'project');
  assert.equal(pickChart(both, 'feature', 'project'), 'feature');
  assert.equal(pickChart(both, 'hide', 'project'), null);
  assert.equal(pickChart({ feature: null, project: link() }, 'feature', 'project'), 'project', 'a pick the bot lacks falls back');
  assert.equal(pickChart({ feature: null, project: null }, 'auto', undefined), null);
});

test('step position in the chart', () => {
  assert.deepEqual(stepOf(link('b', ['a', 'b'])), { n: 2, total: 2 });
  assert.equal(stepOf(link(null, [])), null);
  assert.equal(stepOf(null), null);
});

test('view settings: defaults, saved values, missing or corrupt storage', () => {
  const store = (value) => ({ getItem: () => value, setItem() {} });
  assert.deepEqual(loadView(store(null)), VIEW_DEFAULTS);
  assert.deepEqual(loadView(store('not json')), VIEW_DEFAULTS);
  assert.deepEqual(loadView(store('42')), VIEW_DEFAULTS);
  assert.deepEqual(loadView(undefined), VIEW_DEFAULTS);
  assert.deepEqual(loadView(store('{"sidebar":false,"chart":"project","split":0.5,"side":512}')), { sidebar: false, chart: 'project', split: 0.5, pos: 'bottom', side: 512 });
  assert.deepEqual(loadView(store('{"sidebar":"no","chart":"x","split":9,"side":"wide"}')), { sidebar: true, chart: 'auto', split: 0.7, pos: 'bottom', side: 430 });
  // The bot list's width stays in range, whole pixels.
  assert.equal(loadView(store('{"side":50}')).side, 300);
  assert.equal(loadView(store('{"side":5000}')).side, 720);
  assert.equal(loadView(store('{"side":401.6}')).side, 402);
  const saved = {};
  saveView({ setItem: (k, v) => { saved[k] = v; } }, { sidebar: false, chart: 'hide', split: 0.3 });
  assert.equal(JSON.parse(saved[VIEW_KEY]).chart, 'hide');
  assert.doesNotThrow(() => saveView({ setItem() { throw new Error('full'); } }, VIEW_DEFAULTS));
  assert.doesNotThrow(() => saveView(undefined, VIEW_DEFAULTS));
});

test('the sidebar signature ignores what it never draws', () => {
  const a = bot('1', '/p/a', 'working', { state: { status: 'working', recent: [{ text: 'x', at: 1 }], files: { '/p/a/x': { reads: 1, edits: 0 } } } });
  const b = { ...a, state: { ...a.state, recent: [{ text: 'y', at: 2 }], files: {} } };
  assert.equal(listSignature([a], null, null), listSignature([b], null, null));
  assert.notEqual(listSignature([a], null, null), listSignature([a], '1', null));
  assert.notEqual(listSignature([a], null, null), listSignature([{ ...a, state: { status: 'idle' } }], null, null));
});

test('partOf names the project part owning a file, relative or absolute', () => {
  const project = { nodes: [{ id: 'hooks', label: 'Hooks', files: ['src/status/store.js'] }, { id: 'abs', label: 'Abs', files: ['/x/y.js'] }] };
  assert.deepEqual(partOf('/p/src/status/store.js', project, '/p'), { id: 'hooks', label: 'Hooks' });
  assert.deepEqual(partOf('/x/y.js', project, '/p'), { id: 'abs', label: 'Abs' });
  assert.equal(partOf('/p/other.js', project, '/p'), null);
  assert.equal(partOf('/p/a.js', null, '/p'), null, 'no graph');
});

test('files touched: most edited first, with part and counts', () => {
  const project = { nodes: [{ id: 'hooks', label: 'Hooks', files: ['src/store.js'] }] };
  const files = { '/p/a.js': { reads: 5, edits: 0 }, '/p/src/store.js': { reads: 1, edits: 5 }, '/p/b.js': { reads: 5, edits: 0 } };
  const rows = filesList(files, project, '/p');
  assert.deepEqual(rows.map((r) => r.rel), ['src/store.js', 'b.js', 'a.js'], 'edits, then reads, then newest');
  assert.equal(rows[0].part, 'Hooks');
  assert.equal(rows[1].part, null);
  assert.deepEqual(filesList(undefined, project), []);
  assert.equal(countsText({ reads: 0, edits: 5 }), '5 edits');
  assert.equal(countsText({ reads: 1, edits: 1 }), '1 edit · 1 read');
});

test('start another bot lists recent folders without a bot, capped', () => {
  const recent = ['/a', '/b', '/c', '/d'].map((cwd) => ({ cwd }));
  assert.deepEqual(startableFolders(recent, ['/b'], 2).map((p) => p.cwd), ['/a', '/c']);
  assert.deepEqual(startableFolders(undefined, []), []);
});

test('full charts no longer carry their own arrowhead marker', () => {
  const svg = flowSvg(link());
  assert.ok(!svg.includes('<marker') && !svg.includes('<defs'));
  assert.match(svg, /marker-end="url\(#flow-arrow\)"/);
});

test('chart position: saved, validated, and which way the chart runs', () => {
  const store = (value) => ({ getItem: () => value, setItem() {} });
  assert.equal(loadView(store(null)).pos, 'bottom');
  assert.equal(loadView(store('{"pos":"left"}')).pos, 'left');
  assert.equal(loadView(store('{"pos":"middle"}')).pos, 'bottom');
  assert.deepEqual(CHART_POSITIONS, ['top', 'bottom', 'left', 'right']);
  assert.deepEqual(CHART_POSITIONS.map(isSideways), [false, false, true, true]);
});

test('divider maths: the chart share from the pointer, on each side', () => {
  const rect = { left: 0, top: 0, right: 1024, bottom: 624, width: 1024, height: 624 }; // 1000 x 600 inside the padding
  assert.equal(chartFraction('bottom', { x: 0, y: 624 - 12 - 240 }, rect), 0.4);
  assert.equal(chartFraction('top', { x: 0, y: 12 + 240 }, rect), 0.4);
  assert.equal(chartFraction('right', { x: 1024 - 12 - 400, y: 0 }, rect), 0.4);
  assert.equal(chartFraction('left', { x: 12 + 400, y: 0 }, rect), 0.4);
  assert.equal(chartFraction('left', { x: 5000, y: 0 }, rect), 0.7, 'kept in range');
  assert.equal(chartFraction('left', { x: -5, y: 0 }, rect), 0.2);
  assert.ok(Math.abs(dividerShift('bottom', 0.4, 0.5, rect) + 60) < 1e-9, 'a bigger bottom chart moves the divider up');
  assert.ok(Math.abs(dividerShift('left', 0.4, 0.5, rect) - 100) < 1e-9);
  assert.equal(SPLIT_KEYS.bottom.ArrowUp, 1);
  assert.equal(SPLIT_KEYS.left.ArrowLeft, -1);
});

test('a vertical chart runs top to bottom: taller than wide for a chain, same boxes', () => {
  const chain = { flow: { feature: 'F', nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, files: [] })), edges: [['a', 'b'], ['b', 'c'], ['c', 'd']] }, activeId: 'a', visited: ['a'] };
  const size = (svg) => svg.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
  const [w, h] = size(flowSvg(chain));
  const [vw, vh] = size(flowSvg(chain, { vertical: true }));
  assert.ok(w > h, 'across: wide');
  assert.ok(vh > vw, 'down: tall');
  assert.equal((flowSvg(chain, { vertical: true }).match(/class="flow-node/g) ?? []).length, 4);
  assert.notEqual(chartKey('feature', chain, false, true), chartKey('feature', chain, false, false), 'the direction is part of the redraw key');
});

test('stepChartZoom: 10% a click, from fit (100%) to 400%', async () => {
  const { stepChartZoom, CHART_ZOOM } = await import('../public/layout.js');
  assert.equal(stepChartZoom(1, 1), 1.1);
  assert.equal(stepChartZoom(1.1, 1), 1.2);
  assert.equal(stepChartZoom(1.2, -1), 1.1);
  assert.equal(stepChartZoom(1, -1), 1, 'fit is as far out as it goes');
  assert.equal(stepChartZoom(CHART_ZOOM.max, 1), CHART_ZOOM.max);
});

test('freeStretch: the card takes a stretch no chip crosses, the nearest tall enough, else the tallest', async () => {
  const { freeStretch } = await import('../public/inspector.js');
  const chip = (top, bottom) => ({ top, bottom, left: 0, right: 50 });
  assert.deepEqual(freeStretch([], 10, 500, 200, 100), { start: 100, size: 200 }, 'nothing in the way');
  assert.deepEqual(freeStretch([chip(100, 130)], 10, 500, 200, 90), { start: 136, size: 200 }, 'below the chip: above is too short');
  assert.deepEqual(freeStretch([chip(300, 330)], 10, 500, 200, 150), { start: 94, size: 200 }, 'above the chip, as near as it can');
  const crowded = freeStretch([chip(60, 90), chip(150, 180), chip(260, 290)], 10, 400, 200, 100);
  assert.equal(crowded.size, 104, 'no stretch is tall enough: the tallest, and the card scrolls');
  assert.deepEqual(crowded, { start: 296, size: 104 });
});
