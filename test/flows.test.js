import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { FlowWatcher, MAX_NODES, parseFlow, readCharts } from '../src/flows.js';
import { flowsDir, projectFile } from '../src/flow-instruction.js';
import { dirSignature, fileSignature, poll } from '../src/poll.js';
import { startServer } from '../server.js';
import { catLauncher, tempRegistryFile } from './helpers.js';

const CWD = '/proj';
const tempProject = () => mkdtempSync(join(tmpdir(), 'claude-team-flows-'));
const writeFlow = (cwd, name, flow) => {
  mkdirSync(flowsDir(cwd), { recursive: true });
  writeFileSync(join(flowsDir(cwd), name), typeof flow === 'string' ? flow : JSON.stringify(flow));
};
const parse = (flow) => parseFlow(JSON.stringify(flow), CWD, '/proj/.claude-team/flows/f.json');

/** Resolves with the next value pushed to `seen`, or rejects after 2 s. */
function changes() {
  const seen = [];
  let wake;
  const push = (v) => { seen.push(v); wake?.(); };
  const next = () => new Promise((resolve, reject) => {
    wake = () => resolve(seen.at(-1));
    setTimeout(() => reject(new Error('no change seen')), 2000);
  });
  return { seen, push, next };
}

test('parseFlow keeps a valid chart and resolves node files against the folder', () => {
  const flow = parse({
    feature: '  Add session ',
    nodes: [
      { id: 'click', label: 'User clicks New', files: ['public/app.js', '/abs/x.js', 'public/./app.js'] },
      { id: 'api', label: 'POST /api/sessions', files: ['src/http.js'] },
    ],
    edges: [['click', 'api']],
  });
  assert.deepEqual(flow, {
    path: '/proj/.claude-team/flows/f.json',
    feature: 'Add session',
    nodes: [
      { id: 'click', label: 'User clicks New', files: ['/proj/public/app.js', '/abs/x.js'] },
      { id: 'api', label: 'POST /api/sessions', files: ['/proj/src/http.js'] },
    ],
    edges: [['click', 'api']],
  });
});

test('parseFlow keeps edge roles (array or object form), trimmed and capped; none means no roles', () => {
  const flow = parse({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [['a', 'b', '  sends status '], { from: 'b', to: 'c', role: 'x'.repeat(100) }, ['c', 'a', 7]] });
  assert.deepEqual(flow.edges, [['a', 'b'], ['b', 'c'], ['c', 'a']]);
  assert.deepEqual(flow.roles, { 'a\0b': 'sends status', 'b\0c': 'x'.repeat(60) });
  assert.equal(parse({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [['a', 'b']] }).roles, undefined);
});

test('parseFlow drops bad nodes and edges', () => {
  const flow = parse({
    nodes: [{ id: 'a' }, { id: 'a', label: 'dup' }, { label: 'no id' }, null, { id: ' ' }, { id: 7, files: 'x' }, { id: 'b', files: [3, '', 'ok.js'] }],
    edges: [['a', '7'], ['a', 'missing'], ['a', 'a'], ['a', '7'], { from: 'b', to: 'a' }, 'junk', [null, 'a']],
  });
  assert.deepEqual(flow.nodes.map((n) => [n.id, n.label, n.files]), [['a', 'a', []], ['7', '7', []], ['b', 'b', ['/proj/ok.js']]]);
  assert.deepEqual(flow.edges, [['a', '7'], ['b', 'a']]);
  assert.equal(flow.feature, 'f', 'falls back to the file name');
});

test('parseFlow caps labels and node count', () => {
  const nodes = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, label: 'x'.repeat(200) }));
  const flow = parse({ feature: 'y'.repeat(200), nodes, edges: [['n0', 'n59']] });
  assert.equal(flow.nodes.length, MAX_NODES);
  assert.equal(flow.nodes[0].label.length, 80);
  assert.equal(flow.feature.length, 80);
  assert.deepEqual(flow.edges, [], 'edges to dropped nodes go too');
});

test('parseFlow rejects files with no usable nodes', () => {
  for (const bad of ['{ nope', 'null', '[]', '{"nodes": {}}', '{"nodes": []}', '{"nodes": [{"label": "x"}]}', '']) {
    assert.equal(parseFlow(bad, CWD, '/p/f.json'), null, bad);
  }
  assert.ok(parse({ nodes: [{ id: 'a' }] }).edges.length === 0, 'missing edges is fine');
});

test('readCharts reads only valid *.json charts, sorted, and survives a missing folder', () => {
  const cwd = tempProject();
  assert.deepEqual(readCharts(cwd), { list: [], project: null });
  writeFlow(cwd, 'b.json', { feature: 'B', nodes: [{ id: 'x' }] });
  writeFlow(cwd, 'a.json', { feature: 'A', nodes: [{ id: 'x' }] });
  writeFlow(cwd, 'broken.json', '{ nope');
  writeFlow(cwd, 'notes.txt', { feature: 'T', nodes: [{ id: 'x' }] });
  writeFlow(cwd, 'huge.json', JSON.stringify({ nodes: [{ id: 'x', label: 'z'.repeat(300 * 1024) }] }));
  assert.deepEqual(readCharts(cwd).list.map((f) => [f.feature, f.path]), [
    ['A', join(flowsDir(cwd), 'a.json')],
    ['B', join(flowsDir(cwd), 'b.json')],
  ]);
});

test('parseFlow keeps a usable part and drops anything else', () => {
  assert.equal(parse({ part: ' cards ', nodes: [{ id: 'a' }] }).part, 'cards');
  assert.equal(parse({ part: 3, nodes: [{ id: 'a' }] }).part, '3');
  for (const bad of [undefined, '', '  ', null, {}, ['x'], true]) {
    assert.ok(!('part' in parse({ part: bad, nodes: [{ id: 'a' }] })), String(bad));
  }
});

const writeProject = (cwd, graph) => {
  mkdirSync(join(cwd, '.claude-team'), { recursive: true });
  writeFileSync(projectFile(cwd), typeof graph === 'string' ? graph : JSON.stringify(graph));
};

test('readCharts reads project.json as the project graph, separate from the feature charts', () => {
  const cwd = tempProject();
  writeProject(cwd, { feature: 'Project', nodes: [{ id: 'cards', label: 'Overview cards', files: ['public/overview.js'] }] });
  const { list, project } = readCharts(cwd);
  assert.deepEqual(list, [], 'the graph is not a feature chart');
  assert.equal(project.path, projectFile(cwd));
  assert.deepEqual(project.nodes, [{ id: 'cards', label: 'Overview cards', files: [join(cwd, 'public/overview.js')] }]);
  writeProject(cwd, '{ broken');
  assert.equal(readCharts(cwd).project, null, 'an invalid graph is null');
});

test('FlowWatcher follows project.json being created, edited and deleted', async () => {
  const cwd = tempProject();
  const { push, next } = changes();
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir, charts) => push(charts) });
  const parts = (charts) => charts.project?.nodes.map((n) => n.id) ?? null;
  try {
    const started = next();
    watcher.sync([cwd]);
    assert.equal(parts(await started), null);
    writeProject(cwd, { nodes: [{ id: 'a' }] });
    assert.deepEqual(parts(await next()), ['a']);
    writeProject(cwd, { nodes: [{ id: 'a' }, { id: 'b' }] });
    assert.deepEqual(parts(await next()), ['a', 'b']);
    rmSync(projectFile(cwd));
    assert.equal(parts(await next()), null);
  } finally {
    watcher.stopAll();
  }
});

test('fileSignature changes on create, edit, atomic replace and delete', () => {
  const dir = tempProject();
  const file = join(dir, 'f.json');
  assert.equal(fileSignature(file), 'missing');
  writeFileSync(file, '1');
  const created = fileSignature(file);
  assert.notEqual(created, 'missing');
  writeFileSync(file, '12');
  const edited = fileSignature(file);
  assert.notEqual(edited, created);
  writeFileSync(join(dir, 'tmp'), '34');
  renameSync(join(dir, 'tmp'), file); // same size: the new inode still shows the change
  assert.notEqual(fileSignature(file), edited);
  rmSync(file);
  assert.equal(fileSignature(file), 'missing');
});

test('dirSignature changes on add, edit and delete, ignoring filtered names', () => {
  const dir = join(tempProject(), 'd');
  const isJson = (n) => n.endsWith('.json');
  assert.equal(dirSignature(dir, isJson), 'missing');
  mkdirSync(dir);
  const empty = dirSignature(dir, isJson);
  writeFileSync(join(dir, 'x.txt'), 'x');
  assert.equal(dirSignature(dir, isJson), empty);
  writeFileSync(join(dir, 'a.json'), '1');
  const one = dirSignature(dir, isJson);
  assert.notEqual(one, empty);
  writeFileSync(join(dir, 'a.json'), '12');
  assert.notEqual(dirSignature(dir, isJson), one);
  rmSync(join(dir, 'a.json'));
  assert.equal(dirSignature(dir, isJson), empty);
});

test('poll calls onChange only when the read value changes', async () => {
  let sig = 0;
  let value = 'a';
  const { seen, push, next } = changes();
  const stop = poll({ signature: () => String(sig), read: () => value, onChange: push, intervalMs: 10 });
  try {
    sig++; // stat changed, contents didn't
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(seen, []);
    value = 'b';
    sig++;
    assert.equal(await next(), 'b');
  } finally {
    stop();
  }
});

test('FlowWatcher reports on start and follows create, atomic replace, invalid file and delete', async () => {
  const cwd = tempProject();
  const { push, next } = changes();
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir, charts) => push({ dir, ...charts }) });
  const features = (v) => v.list.map((f) => f.feature);
  try {
    const started = next();
    watcher.sync([cwd]);
    assert.deepEqual(await started, { dir: cwd, list: [], project: null }, 'reports the folder when watching starts');

    writeFlow(cwd, 'a.json', { feature: 'A', nodes: [{ id: 'x' }] });
    assert.deepEqual(features(await next()), ['A']);

    writeFileSync(join(flowsDir(cwd), 'tmp'), JSON.stringify({ feature: 'A2', nodes: [{ id: 'x' }] }));
    renameSync(join(flowsDir(cwd), 'tmp'), join(flowsDir(cwd), 'a.json'));
    assert.deepEqual(features(await next()), ['A2']);

    writeFlow(cwd, 'a.json', '{ broken');
    assert.deepEqual(features(await next()), []);

    writeFlow(cwd, 'a.json', { feature: 'A3', nodes: [{ id: 'x' }] });
    await next();
    rmSync(join(flowsDir(cwd), 'a.json'));
    assert.deepEqual(features(await next()), []);
    assert.deepEqual(watcher.all(), [{ cwd, list: [], project: null }]);
  } finally {
    watcher.stopAll();
  }
});

test('FlowWatcher.sync starts new folders once and stops dropped ones', async () => {
  const a = tempProject();
  const b = tempProject();
  const reported = [];
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir) => reported.push(dir) });
  try {
    watcher.sync([a, a]);
    watcher.sync([a, b]);
    assert.deepEqual(reported, [a, b], 'a folder already watched is not re-reported');
    watcher.sync([b]);
    assert.deepEqual(watcher.all().map((e) => e.cwd), [b]);
    writeFlow(a, 'x.json', { nodes: [{ id: 'x' }] });
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(reported, [a, b], 'a stopped folder is no longer polled');
  } finally {
    watcher.stopAll();
  }
  assert.deepEqual(watcher.all(), []);
});

test('the server watches open sessions\' folders and broadcasts their charts', async () => {
  const cwd = tempProject();
  writeFlow(cwd, 'feat.json', { feature: 'Feat', nodes: [{ id: 'a', files: ['src/a.js'] }] });
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile(), flowsPollMs: 20 });
  const origin = `http://127.0.0.1:${app.port}`;
  const { push, next } = changes();
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === 'flows') push(msg);
  });
  await new Promise((r) => ws.once('open', r));
  try {
    const first = next();
    const res = await fetch(`${origin}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ cwd }) });
    assert.equal(res.status, 201);
    const msg = await first;
    assert.equal(msg.cwd, cwd);
    assert.deepEqual(msg.list.map((f) => [f.feature, f.nodes[0].files]), [['Feat', [join(cwd, 'src/a.js')]]]);
    assert.equal(msg.project, null);

    writeFlow(cwd, 'feat.json', { feature: 'Feat v2', nodes: [{ id: 'a' }] });
    assert.equal((await next()).list[0].feature, 'Feat v2');

    writeProject(cwd, { nodes: [{ id: 'core' }] });
    assert.equal((await next()).project.nodes[0].id, 'core');

    // A page that connects later gets the charts straight away.
    const late = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin });
    const onConnect = await new Promise((resolve) => late.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'flows') resolve(m);
    }));
    late.close();
    assert.equal(onConnect.list[0].feature, 'Feat v2');
    assert.equal(onConnect.cwd, cwd);
    assert.equal(onConnect.project.nodes[0].id, 'core', 'a late page gets the project graph too');
  } finally {
    ws.close();
    await app.close();
  }
});

test('parseFlow keeps a node\'s about line, capped, and drops a bad one', () => {
  const flow = parse({ nodes: [{ id: 'a', about: '  Does a thing  ' }, { id: 'b', about: 'x'.repeat(200) }, { id: 'c', about: 3 }, { id: 'd', about: ' ' }] });
  assert.equal(flow.nodes[0].about, 'Does a thing');
  assert.equal(flow.nodes[1].about.length, 120);
  assert.ok(!('about' in flow.nodes[2]) && !('about' in flow.nodes[3]));
});
