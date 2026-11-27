import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Registry } from '../src/registry.js';
import { tempRegistryFile } from './helpers.js';

const entry = (paneId, extra = {}) => ({ paneId, cwd: '/Users/x/proj', claudeSessionId: `s-${paneId}`, ...extra });

test('round-trips to disk and derives a label from the folder', () => {
  const file = tempRegistryFile();
  const a = new Registry(file);
  a.upsert(entry('p1'));
  a.upsert(entry('p2', { cwd: '/tmp/other' }));
  const b = new Registry(file);
  assert.deepEqual(b.all().map((e) => [e.paneId, e.label]), [['p1', 'proj'], ['p2', 'other']]);
  assert.ok(b.get('p1').updatedAt);
  assert.equal(existsSync(`${file}.tmp`), false, 'no temp file left behind');
});

test('missing or corrupt files start empty and are rewritten on change', () => {
  assert.deepEqual(new Registry(tempRegistryFile()).all(), []);
  const file = tempRegistryFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{ not json');
  const r = new Registry(file);
  assert.deepEqual(r.all(), []);
  r.upsert(entry('p1'));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1);
});

test('invalid entries in the file are skipped', () => {
  const file = tempRegistryFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify([entry('ok'), { paneId: 'x' }, null, 7, { ...entry('y'), cwd: 5 }]));
  assert.deepEqual(new Registry(file).all().map((e) => e.paneId), ['ok']);
  writeFileSync(file, JSON.stringify({ not: 'an array' }));
  assert.deepEqual(new Registry(file).all(), []);
});

test('upsert merges fields, rejects incomplete entries, and skips no-op writes', () => {
  const r = new Registry(tempRegistryFile());
  let changes = 0;
  r.on('change', () => changes++);
  r.upsert(entry('p1'));
  r.upsert({ paneId: 'p1', claudeSessionId: 's-new' });
  assert.equal(r.get('p1').claudeSessionId, 's-new');
  assert.equal(r.get('p1').cwd, '/Users/x/proj', 'other fields kept');
  r.upsert({ paneId: 'p1', claudeSessionId: 's-new' });
  assert.equal(changes, 2, 'identical upsert does not write');
  assert.throws(() => r.upsert({ paneId: 'p2', cwd: '/x' }), /needs/);
});

test('remove deletes once', () => {
  const r = new Registry(tempRegistryFile());
  r.upsert(entry('p1'));
  assert.equal(r.remove('p1'), true);
  assert.equal(r.remove('p1'), false);
  assert.equal(r.get('p1'), null);
});
