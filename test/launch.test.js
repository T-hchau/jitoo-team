import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLaunch, buildPaneSettings, findOnPath, isSessionId, paneEnv, REPORTED_HOOKS, shellQuote, userStatusLineFrom, validateCwd,
} from '../src/launch.js';

test('shellQuote survives spaces and quotes', () => {
  assert.equal(shellQuote('/a b/c'), `'/a b/c'`);
  assert.equal(shellQuote(`it's`), `'it'\\''s'`);
});

test('pane settings register report.js for every reported hook with absolute paths', () => {
  const settings = buildPaneSettings({ nodePath: '/opt/node/bin/node', reportScript: '/My Code/bin/report.js' });
  assert.deepEqual(Object.keys(settings.hooks), REPORTED_HOOKS);
  for (const event of REPORTED_HOOKS) {
    const [{ hooks: [h] }] = settings.hooks[event];
    assert.equal(h.type, 'command');
    assert.equal(h.command, `'/opt/node/bin/node' '/My Code/bin/report.js' hook`);
  }
  assert.deepEqual(settings.statusLine, { type: 'command', command: `'/opt/node/bin/node' '/My Code/bin/report.js' statusline` });
});

test('pane statusline keeps the user padding', () => {
  const settings = buildPaneSettings({ nodePath: 'n', reportScript: 'r', userStatusLine: { type: 'command', command: 'x', padding: 0 } });
  assert.equal(settings.statusLine.padding, 0);
});

test('userStatusLineFrom reads only a usable command statusLine', () => {
  assert.deepEqual(
    userStatusLineFrom('{"statusLine":{"type":"command","command":"bash ~/s.sh"}}'),
    { type: 'command', command: 'bash ~/s.sh' },
  );
  assert.equal(userStatusLineFrom('{}'), null);
  assert.equal(userStatusLineFrom('{"statusLine":{"type":"static","command":"x"}}'), null);
  assert.equal(userStatusLineFrom('{"statusLine":{"type":"command","command":"  "}}'), null);
  assert.equal(userStatusLineFrom('not json'), null);
  assert.equal(userStatusLineFrom('null'), null);
});

test('buildLaunch: resume uses --resume and reports that id', () => {
  const id = '12345678-90ab-cdef-1234-567890abcdef';
  const base = { paneId: 'p', sessionId: 'fresh', serverUrl: 'u', token: 't', settings: {}, baseEnv: {} };
  const resumed = buildLaunch({ ...base, resumeId: id });
  assert.deepEqual(resumed.args.slice(0, 2), ['--resume', id]);
  assert.equal(resumed.claudeSessionId, id);
  assert.equal(buildLaunch(base).claudeSessionId, 'fresh');
  for (const bad of ['--dangerously-skip-permissions', '', 'abc', `${id} x`, 42]) {
    assert.throws(() => buildLaunch({ ...base, resumeId: bad }), /invalid session id/, String(bad));
  }
});

test('isSessionId accepts UUIDs only', () => {
  assert.equal(isSessionId('12345678-90AB-cdef-1234-567890abcdef'), true);
  assert.equal(isSessionId('12345678-90ab-cdef-1234-567890abcde'), false);
  assert.equal(isSessionId(undefined), false);
});

test('buildLaunch passes the user statusline command only when there is one', () => {
  const base = { paneId: 'p', sessionId: 's', serverUrl: 'u', token: 't', settings: {}, baseEnv: {} };
  assert.equal(buildLaunch(base).env.CLAUDE_TEAM_USER_STATUSLINE, undefined);
  assert.equal(buildLaunch({ ...base, userStatusLineCommand: 'bash x.sh' }).env.CLAUDE_TEAM_USER_STATUSLINE, 'bash x.sh');
});

test('buildLaunch: session id, settings JSON and pane env', () => {
  const settings = { hooks: {} };
  const { args, env } = buildLaunch({
    paneId: 'p1', sessionId: 's1', serverUrl: 'http://127.0.0.1:7420', token: 'tok', settings,
    baseEnv: { PATH: '/bin', CLAUDECODE: '1' },
  });
  assert.deepEqual(args, ['--session-id', 's1', '--settings', '{"hooks":{}}']);
  assert.deepEqual(env, { PATH: '/bin', CLAUDE_TEAM_URL: 'http://127.0.0.1:7420', CLAUDE_TEAM_TOKEN: 'tok', CLAUDE_TEAM_PANE: 'p1' });
});

test('buildLaunch adds --append-system-prompt only when text is given', () => {
  const base = { paneId: 'p', sessionId: 's', serverUrl: 'u', token: 't', settings: {}, baseEnv: {} };
  assert.ok(!buildLaunch(base).args.includes('--append-system-prompt'));
  assert.ok(!buildLaunch({ ...base, appendSystemPrompt: '' }).args.includes('--append-system-prompt'));
  const text = "line one\nit's '$HOME' `x`";
  const { args } = buildLaunch({ ...base, appendSystemPrompt: text });
  assert.deepEqual(args.slice(-2), ['--append-system-prompt', text], 'passed as one argv entry, unquoted');
});

test('paneEnv drops parent-session markers and keeps user config', () => {
  const env = paneEnv({
    PATH: '/bin',
    HOME: '/Users/x',
    CLAUDECODE: '1',
    CLAUDE_PID: '123',
    CLAUDE_EFFORT: 'high',
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CODE_EXECPATH: '/x',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_CHILD_NOTES_DIR: '/n',
    CLAUDE_CODE_SESSION_ID: 'abc',
    CLAUDE_CODE_SESSION_ATTENDED: '1',
    CLAUDE_CODE_MESSAGING_SOCKET: '/s',
    CLAUDE_CODE_MESSAGING_TOKEN: 't',
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_MODEL: 'm',
  });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/Users/x', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'm' });
  assert.deepEqual(paneEnv({}), {});
});

test('findOnPath finds executables and skips the rest', () => {
  assert.equal(findOnPath('sh', '/nonexistent:/bin'), '/bin/sh');
  assert.equal(findOnPath('sh', ''), null);
  assert.equal(findOnPath('definitely-not-a-command-xyz', '/bin:/usr/bin'), null);
  assert.equal(findOnPath('hosts', '/etc'), null, 'not executable');
  assert.equal(findOnPath('bin', '/'), null, 'directories are not commands');
});

test('validateCwd accepts existing absolute folders only', () => {
  assert.equal(validateCwd('/tmp'), null);
  assert.equal(validateCwd(''), 'folder is required');
  assert.equal(validateCwd('   '), 'folder is required');
  assert.equal(validateCwd(undefined), 'folder is required');
  assert.equal(validateCwd(42), 'folder is required');
  assert.equal(validateCwd('tmp'), 'folder must be an absolute path');
  assert.equal(validateCwd('/no/such/folder/xyz'), 'folder does not exist');
  assert.equal(validateCwd('/etc/hosts'), 'not a folder');
});
