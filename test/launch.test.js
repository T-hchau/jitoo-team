import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOnPath, paneEnv, validateCwd } from '../src/launch.js';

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
