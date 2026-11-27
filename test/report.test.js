import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fallbackLine, report, runCommand, statusline } from '../bin/report.js';

const SAMPLE = JSON.stringify({ model: { display_name: 'Opus' }, context_window: { used_percentage: 33.6 } });

test('fallbackLine shows model and context, tolerates junk', () => {
  assert.equal(fallbackLine(SAMPLE), 'Opus | ctx 34%');
  assert.equal(fallbackLine('{}'), '');
  assert.equal(fallbackLine('nope'), '');
});

test('runCommand passes stdin, returns stdout; null on failure or timeout', async () => {
  assert.equal(await runCommand('cat', 'abc'), 'abc');
  assert.equal(await runCommand('exit 3', ''), null);
  assert.equal(await runCommand('echo hi', 'ignored'), 'hi\n', 'commands that ignore stdin are fine');
  const started = Date.now();
  assert.equal(await runCommand('sleep 5', '', 200), null);
  assert.ok(Date.now() - started < 1500);
});

test('statusline prints the user command output and still reports', async () => {
  let reported;
  const fetchImpl = async (url, init) => { reported = JSON.parse(init.body); return { ok: true }; };
  const out = await statusline({ payloadText: SAMPLE, env: { ...env, CLAUDE_TEAM_USER_STATUSLINE: 'echo mine' }, fetchImpl });
  assert.equal(out, 'mine\n');
  assert.equal(reported.kind, 'statusline');
  assert.equal(reported.payload.model.display_name, 'Opus');
});

test('statusline falls back when there is no user command or it fails', async () => {
  const fetchImpl = async () => ({ ok: true });
  assert.equal(await statusline({ payloadText: SAMPLE, env, fetchImpl }), 'Opus | ctx 34%');
  assert.equal(
    await statusline({ payloadText: SAMPLE, env: { ...env, CLAUDE_TEAM_USER_STATUSLINE: 'exit 1' }, fetchImpl }),
    'Opus | ctx 34%',
  );
});

test('statusline still renders when the server is down', async () => {
  const fetchImpl = async () => { throw new Error('down'); };
  assert.equal(await statusline({ payloadText: SAMPLE, env: { ...env, CLAUDE_TEAM_USER_STATUSLINE: 'echo ok' }, fetchImpl }), 'ok\n');
});

const SCRIPT = fileURLToPath(new URL('../bin/report.js', import.meta.url));
const env = { CLAUDE_TEAM_URL: 'http://127.0.0.1:1', CLAUDE_TEAM_TOKEN: 'tok', CLAUDE_TEAM_PANE: 'pane-1' };

test('report posts kind, paneId and payload with the token', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true }; };
  const ok = await report({ kind: 'hook', payloadText: '{"hook_event_name":"Stop"}', env, fetchImpl });
  assert.equal(ok, true);
  assert.equal(seen.url, 'http://127.0.0.1:1/api/report');
  assert.equal(seen.init.headers['x-claude-team-token'], 'tok');
  assert.deepEqual(JSON.parse(seen.init.body), { paneId: 'pane-1', kind: 'hook', payload: { hook_event_name: 'Stop' } });
});

test('report does nothing outside a Claude Team pane or with bad input', async () => {
  const fetchImpl = async () => assert.fail('must not call');
  assert.equal(await report({ kind: 'hook', payloadText: '{}', env: {}, fetchImpl }), false);
  assert.equal(await report({ kind: 'hook', payloadText: 'not json', env, fetchImpl }), false);
  assert.equal(await report({ kind: 'hook', payloadText: '', env, fetchImpl }), false);
});

test('report swallows network errors and rejections', async () => {
  assert.equal(await report({ kind: 'hook', payloadText: '{}', env, fetchImpl: async () => { throw new Error('down'); } }), false);
  assert.equal(await report({ kind: 'hook', payloadText: '{}', env, fetchImpl: async () => ({ ok: false }) }), false);
});

function runScript(childEnv, stdin) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, 'hook'], { env: { ...process.env, ...childEnv } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('exit', (code) => resolve({ code, out }));
    child.stdin.end(stdin);
  });
}

test('script: delivers to a real server and exits 0', async () => {
  const bodies = [];
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { bodies.push(JSON.parse(b)); res.end('{}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const { code, out } = await runScript({ ...env, CLAUDE_TEAM_URL: `http://127.0.0.1:${port}` }, '{"hook_event_name":"Stop"}');
  server.close();
  assert.equal(code, 0);
  assert.equal(out, '', 'hook output must stay silent');
  assert.equal(bodies[0].payload.hook_event_name, 'Stop');
});

test('script: server down still exits 0 quickly', async () => {
  const started = Date.now();
  const { code } = await runScript(env, '{"hook_event_name":"Stop"}');
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 3000);
});

test('script: hanging server is cut off by the timeout', async () => {
  const server = createServer(() => {}); // never responds
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const started = Date.now();
  const { code } = await runScript({ ...env, CLAUDE_TEAM_URL: `http://127.0.0.1:${server.address().port}` }, '{}');
  server.closeAllConnections();
  server.close();
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 3000, 'gave up within the timeout');
});
