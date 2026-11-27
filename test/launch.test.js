import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOnPath, validateCwd } from '../src/launch.js';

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
