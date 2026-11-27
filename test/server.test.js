import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { startServer } from '../server.js';
import { resolveStatic } from '../src/http.js';
import { catLauncher } from './helpers.js';

let app;
before(async () => { app = await startServer({ port: 0, token: 'test-token', launcher: catLauncher }); });
after(() => app.close());

/** Raw request so we can set Host/Origin freely. */
function call({ method = 'GET', path = '/', headers = {}, host = '127.0.0.1', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host, port: app.port, method, path, headers: { host: `127.0.0.1:${app.port}`, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('serves the page on 127.0.0.1', async () => {
  const res = await call();
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.body, /Claude Team/);
});

test('serves static assets with the right type', async () => {
  const res = await call({ path: '/app.js' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /javascript/);
});

test('health endpoint answers', async () => {
  const res = await call({ path: '/api/health' });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true });
});

test('rejects a foreign Host header with 403', async () => {
  const res = await call({ headers: { host: `evil.example:${app.port}` } });
  assert.equal(res.status, 403);
});

test('rejects a foreign Origin with 403', async () => {
  const res = await call({ method: 'POST', path: '/api/health', headers: { origin: 'http://evil.com' } });
  assert.equal(res.status, 403);
});

test('POST without origin or token is rejected', async () => {
  const res = await call({ method: 'POST', path: '/api/anything' });
  assert.equal(res.status, 403);
});

test('POST with token reaches routing (unknown API → 404)', async () => {
  const res = await call({ method: 'POST', path: '/api/anything', headers: { 'x-claude-team-token': 'test-token' } });
  assert.equal(res.status, 404);
});

test('missing files and path traversal give 404', async () => {
  assert.equal((await call({ path: '/nope.js' })).status, 404);
  assert.equal((await call({ path: '/../package.json' })).status, 404);
  assert.equal((await call({ path: '/%2e%2e/package.json' })).status, 404);
  assert.equal((await call({ path: '/%E0%A4%A' })).status, 404, 'malformed escape');
});

test('resolveStatic never escapes its root', () => {
  const mounts = [{ prefix: '/', dir: '/srv/public' }];
  assert.equal(resolveStatic('/', mounts), '/srv/public/index.html');
  assert.equal(resolveStatic('/a/b.js', mounts), '/srv/public/a/b.js');
  assert.equal(resolveStatic('/../etc/passwd', mounts), null);
  assert.equal(resolveStatic('/%2e%2e/etc/passwd', mounts), null);
  assert.equal(resolveStatic('/a%00.js', mounts), null);
  assert.equal(resolveStatic('/x', [{ prefix: '/vendor/', dir: '/srv/v' }]), null, 'no mount matches');
});

test('serves the xterm vendor files', async () => {
  const js = await call({ path: '/vendor/xterm/lib/xterm.mjs' });
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
  assert.equal((await call({ path: '/vendor/addon-fit/lib/addon-fit.mjs' })).status, 200);
  assert.equal((await call({ path: '/vendor/xterm/../../ws/package.json' })).status, 404);
});

const json = (body) => ({ 'content-type': 'application/json', origin: `http://127.0.0.1:${app.port}`, body });

test('POST /api/sessions starts a session in a valid folder', async () => {
  const { body, ...headers } = json(JSON.stringify({ cwd: '/tmp' }));
  const res = await call({ method: 'POST', path: '/api/sessions', headers, body });
  assert.equal(res.status, 201);
  const session = JSON.parse(res.body);
  assert.equal(session.cwd, '/tmp');
  assert.equal(session.exited, false);
  assert.ok(app.manager.info(session.id));
  app.manager.remove(session.id);
});

test('POST /api/sessions rejects bad folders and bad JSON', async () => {
  for (const [payload, error] of [
    [{ cwd: 'relative/path' }, 'folder must be an absolute path'],
    [{ cwd: '/definitely/not/here' }, 'folder does not exist'],
    [{ cwd: '/etc/hosts' }, 'not a folder'],
    [{}, 'folder is required'],
  ]) {
    const { body, ...headers } = json(JSON.stringify(payload));
    const res = await call({ method: 'POST', path: '/api/sessions', headers, body });
    assert.equal(res.status, 400, JSON.stringify(payload));
    assert.equal(JSON.parse(res.body).error, error);
  }
  const { body, ...headers } = json('{not json');
  assert.equal((await call({ method: 'POST', path: '/api/sessions', headers, body })).status, 400);
});

test('startServer refuses to start when claude is not on PATH', async () => {
  const saved = process.env.PATH;
  process.env.PATH = '/nonexistent';
  try {
    await assert.rejects(startServer({ port: 0 }), /not found on PATH/);
  } finally {
    process.env.PATH = saved;
  }
});

const report = (body, token = 'test-token') => {
  const text = JSON.stringify(body);
  return call({ method: 'POST', path: '/api/report', headers: { 'content-type': 'application/json', 'x-claude-team-token': token }, body: text });
};

test('POST /api/report updates pane status; needs the token and a known pane', async () => {
  const { id } = app.manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const hook = (hook_event_name, extra = {}) => report({ paneId: id, kind: 'hook', payload: { hook_event_name, session_id: 's1', ...extra } });

  assert.equal((await hook('UserPromptSubmit')).status, 200);
  assert.equal(app.store.pane(id).status, 'working');
  await hook('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  assert.equal(app.store.pane(id).status, 'needs-input');
  await hook('Stop');
  assert.equal(app.store.pane(id).status, 'idle');
  await hook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  assert.equal(app.store.pane(id).status, 'idle', 'idle reminder does not flip to needs-input');
  assert.equal(app.store.pane(id).claudeSessionId, 's1');

  assert.equal((await report({ paneId: id, kind: 'hook', payload: { hook_event_name: 'Stop' } }, 'wrong')).status, 403);
  // Same-origin browser requests are not enough for this endpoint.
  const browser = await call({
    method: 'POST', path: '/api/report',
    headers: { origin: `http://127.0.0.1:${app.port}`, 'content-type': 'application/json' },
    body: JSON.stringify({ paneId: id, kind: 'hook', payload: {} }),
  });
  assert.equal(browser.status, 403);
  assert.equal((await report({ paneId: 'nope', kind: 'hook', payload: { hook_event_name: 'Stop' } })).status, 404);
  app.manager.remove(id);
});

test('PTY exit marks the pane exited', async () => {
  const exited = new Promise((resolve) => {
    const onExit = (exitId) => { if (exitId === id) { app.manager.off('exit', onExit); resolve(); } };
    app.manager.on('exit', onExit);
  });
  const { id } = app.manager.create({ command: '/bin/sh', args: ['-c', 'exit 2'], cwd: '/tmp' });
  await exited;
  assert.deepEqual(app.store.pane(id), { status: 'exited', exitCode: 2 });
  app.manager.remove(id);
  assert.equal(app.store.pane(id).status, 'starting', 'state forgotten after removal');
});

test('does not listen on a LAN interface', async () => {
  const lan = Object.values(networkInterfaces()).flat()
    .find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!lan) return; // offline machine: nothing to check
  await assert.rejects(call({ host: lan.address }), /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/);
});
