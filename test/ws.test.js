import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server.js';
import { upgradeAllowed } from '../src/ws.js';
import { catLauncher, tempRegistryFile } from './helpers.js';

let app;
before(async () => { app = await startServer({ port: 0, token: 't', launcher: catLauncher, registryFile: tempRegistryFile() }); });
after(() => app.close());

const url = () => `ws://127.0.0.1:${app.port}/ws`;
const goodOrigin = () => `http://127.0.0.1:${app.port}`;

function open(origin = goodOrigin(), path = '/ws') {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}${path}`, { origin });
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    messages.push(msg);
    for (const w of [...waiters]) if (w.match(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  ws.next = (match, ms = 3000) => {
    const hit = messages.find(match);
    if (hit) { messages.splice(messages.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise((resolve, reject) => {
      waiters.push({ match, resolve });
      setTimeout(() => reject(new Error('timeout waiting for ws message')), ms);
    });
  };
  return ws;
}

test('upgradeAllowed requires both our host and our origin', () => {
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }, 1), true);
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1' }, 1), false, 'no origin');
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1', origin: 'http://evil.com' }, 1), false);
  assert.equal(upgradeAllowed({ host: 'evil.com:1', origin: 'http://127.0.0.1:1' }, 1), false);
});

test('a foreign origin cannot open the socket', async () => {
  const ws = new WebSocket(url(), { origin: 'http://evil.com' });
  const [err] = await Promise.race([
    new Promise((r) => ws.once('error', (e) => r([e]))),
    new Promise((r) => ws.once('open', () => r([null]))),
  ]);
  assert.ok(err, 'connection must fail');
  assert.match(err.message, /403/);
});

test('a wrong path is refused', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/other`, { origin: goodOrigin() });
  const err = await new Promise((r) => ws.once('error', r));
  assert.match(err.message, /403/);
});

test('a new connection gets the sessions and their scrollback replayed', async () => {
  const session = app.manager.create({ command: '/bin/cat', cwd: '/tmp' });
  app.manager.write(session.id, 'before-reload\r');
  await new Promise((r) => setTimeout(r, 300)); // let cat echo into scrollback
  const ws = open();
  await ws.next((m) => m.type === 'sessions' && m.list.some((s) => s.id === session.id));
  const replay = await ws.next((m) => m.type === 'replay' && m.id === session.id);
  assert.match(replay.data, /before-reload/);
  ws.close();
  app.manager.remove(session.id);
});

test('created and removed are broadcast; DELETE /api/sessions works', async () => {
  const ws = open();
  await ws.next((m) => m.type === 'sessions');
  const origin = goodOrigin();
  const res = await fetch(`http://127.0.0.1:${app.port}/api/sessions`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ cwd: '/tmp' }),
  });
  const { id } = await res.json();
  const created = await ws.next((m) => m.type === 'created');
  assert.equal(created.session.id, id);

  const del = await fetch(`http://127.0.0.1:${app.port}/api/sessions?id=${id}`, { method: 'DELETE', headers: { origin } });
  assert.equal(del.status, 200);
  assert.equal((await ws.next((m) => m.type === 'removed')).id, id);

  const again = await fetch(`http://127.0.0.1:${app.port}/api/sessions?id=${id}`, { method: 'DELETE', headers: { origin } });
  assert.equal(again.status, 404);
  const noOrigin = await fetch(`http://127.0.0.1:${app.port}/api/sessions?id=x`, { method: 'DELETE', headers: { origin: 'http://evil.com' } });
  assert.equal(noOrigin.status, 403);
  ws.close();
});

test('input reaches the PTY and output comes back; exit is broadcast', async () => {
  const session = app.manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const ws = open();
  const hello = await ws.next((m) => m.type === 'sessions');
  assert.ok(hello.list.some((s) => s.id === session.id), 'existing sessions listed on connect');

  ws.send(JSON.stringify({ type: 'input', id: session.id, data: 'ping-ws\r' }));
  await ws.next((m) => m.type === 'output' && m.id === session.id && m.data.includes('ping-ws'));

  ws.send(JSON.stringify({ type: 'resize', id: session.id, cols: 70, rows: 20 }));
  ws.send('not json');                                   // ignored
  ws.send(JSON.stringify({ type: 'unknown', id: session.id })); // ignored
  ws.send(JSON.stringify(null));                         // ignored

  app.manager.write(session.id, '\x04'); // Ctrl-D ends cat
  const exit = await ws.next((m) => m.type === 'exit' && m.id === session.id);
  assert.equal(exit.exitCode, 0);
  ws.close();
  app.manager.remove(session.id);
});

test('redraw message asks the session to repaint (unknown ids are ignored)', async () => {
  const session = app.manager.create({ command: '/bin/cat', args: [], cwd: '/tmp' });
  const calls = [];
  const original = app.manager.redraw.bind(app.manager);
  app.manager.redraw = (id) => { calls.push(id); return original(id); };
  const ws = open();
  try {
    await ws.next((m) => m.type === 'status' && m.id === session.id); // connect-time replay done
    calls.length = 0; // ignore the repaint the server does on connect
    ws.send(JSON.stringify({ type: 'redraw', id: session.id }));
    ws.send(JSON.stringify({ type: 'redraw', id: 'no-such-pane' }));
    const deadline = Date.now() + 2000;
    while (calls.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, [session.id, 'no-such-pane']);
    assert.equal(original('no-such-pane'), false, 'unknown pane: nothing happens');
  } finally {
    app.manager.redraw = original;
    ws.close();
    app.manager.remove(session.id);
  }
});
