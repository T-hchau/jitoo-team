import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { catLauncher, tempRegistryFile } from './helpers.js';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectDirName } from '../src/transcripts.js';

const SID = '11111111-2222-3333-4444-555555555555';

function client(app) {
  const base = `http://127.0.0.1:${app.port}`;
  const headers = { origin: base, 'content-type': 'application/json' };
  return {
    post: (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) }),
    del: (path) => fetch(base + path, { method: 'DELETE', headers }),
    get: (path) => fetch(base + path).then((r) => r.json()),
    report: (paneId, payload) => fetch(`${base}/api/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-claude-team-token': app.token },
      body: JSON.stringify({ paneId, kind: 'hook', payload }),
    }),
  };
}

/** Records every launch so tests can see the resume id passed to claude. */
function recordingLauncher() {
  const calls = [];
  const launcher = (ctx) => { calls.push(ctx); return catLauncher(ctx); };
  return { launcher, calls };
}

test('panes survive a server restart as resumable entries; resume replaces them', async () => {
  const registryFile = tempRegistryFile();
  const first = await startServer({ port: 0, launcher: catLauncher, registryFile });
  const c1 = client(first);
  const pane = await (await c1.post('/api/sessions', { cwd: '/tmp' })).json();
  const registered = first.registry.get(pane.id);
  assert.equal(registered.cwd, '/tmp');
  assert.equal(await c1.get('/api/dormant').then((l) => l.length), 0, 'running panes are not dormant');
  await first.close(); // shutdown kills PTYs but keeps the registry

  const { launcher, calls } = recordingLauncher();
  const second = await startServer({ port: 0, launcher, registryFile });
  try {
    const c2 = client(second);
    const dormant = await c2.get('/api/dormant');
    assert.deepEqual(dormant.map((e) => [e.paneId, e.claudeSessionId]), [[pane.id, registered.claudeSessionId]]);

    const res = await c2.post('/api/sessions', { cwd: '/tmp', resumeId: registered.claudeSessionId, replacePaneId: pane.id });
    assert.equal(res.status, 201);
    const resumed = await res.json();
    assert.equal(calls.at(-1).resumeId, registered.claudeSessionId, 'launcher got the resume id');
    assert.equal(second.registry.get(pane.id), null, 'old entry retired');
    assert.equal(second.registry.get(resumed.id).claudeSessionId, registered.claudeSessionId);
    assert.deepEqual(await c2.get('/api/dormant'), []);
  } finally {
    await second.close();
  }
});

test('resume validation, closing forgets, dormant entries can be forgotten', async () => {
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile() });
  const c = client(app);
  try {
    const bad = await c.post('/api/sessions', { cwd: '/tmp', resumeId: '--dangerously-skip-permissions' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'invalid session id');

    const pane = await (await c.post('/api/sessions', { cwd: '/tmp', resumeId: SID })).json();
    assert.equal(app.registry.get(pane.id).claudeSessionId, SID);
    assert.equal((await c.del(`/api/dormant?id=${pane.id}`)).status, 404, 'cannot forget a running pane');
    assert.equal((await c.del(`/api/sessions?id=${pane.id}`)).status, 200);
    assert.equal(app.registry.get(pane.id), null, 'closing a pane forgets it');

    app.registry.upsert({ paneId: 'old', cwd: '/tmp', claudeSessionId: SID });
    assert.equal((await c.del('/api/dormant?id=old')).status, 200);
    assert.equal((await c.del('/api/dormant?id=old')).status, 404);
  } finally {
    await app.close();
  }
});

test('a new Claude session id from hooks (e.g. after /clear) updates the registry', async () => {
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile() });
  const c = client(app);
  try {
    const pane = await (await c.post('/api/sessions', { cwd: '/tmp' })).json();
    await c.report(pane.id, { hook_event_name: 'SessionStart', session_id: SID });
    assert.equal(app.registry.get(pane.id).claudeSessionId, SID);
  } finally {
    await app.close();
  }
});

test('GET /api/history lists past sessions and marks the ones already open', async () => {
  const projects = await mkdtemp(join(tmpdir(), 'ct-hist-'));
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile(), projectsDir: projects });
  const c = client(app);
  try {
    const dir = join(projects, projectDirName('/tmp'));
    await mkdir(dir);
    await writeFile(join(dir, `${SID}.jsonl`), JSON.stringify({ type: 'user', cwd: '/tmp', message: { content: 'hello' } }));

    let list = await c.get('/api/history?cwd=/tmp');
    assert.deepEqual(list.map((s) => [s.sessionId, s.title, s.running]), [[SID, 'hello', false]]);

    const pane = await (await c.post('/api/sessions', { cwd: '/tmp', resumeId: SID })).json();
    await c.report(pane.id, { hook_event_name: 'SessionStart', session_id: SID });
    list = await c.get('/api/history?cwd=/tmp');
    assert.equal(list[0].running, true);

    const bad = await fetch(`http://127.0.0.1:${app.port}/api/history?cwd=relative`);
    assert.equal(bad.status, 400);
  } finally {
    await app.close();
    await rm(projects, { recursive: true, force: true });
  }
});

test('an exited pane can be resumed in place of itself', async () => {
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile() });
  const c = client(app);
  try {
    const pane = await (await c.post('/api/sessions', { cwd: '/tmp', resumeId: SID })).json();
    const exited = new Promise((r) => app.manager.on('exit', (id) => id === pane.id && r()));
    app.manager.write(pane.id, '\x04'); // ends cat
    await exited;
    assert.equal(app.manager.info(pane.id).exited, true);
    const res = await c.post('/api/sessions', { cwd: '/tmp', resumeId: SID, replacePaneId: pane.id });
    assert.equal(res.status, 201);
    assert.equal(app.manager.info(pane.id), null, 'exited pane removed');
    assert.equal(app.manager.list().length, 1);
  } finally {
    await app.close();
  }
});
