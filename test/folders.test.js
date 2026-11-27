import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseFolder, listProjects } from '../src/folders.js';
import { startServer } from '../server.js';
import { catLauncher, tempRegistryFile } from './helpers.js';

const fakeExec = (stdout, err = null) => {
  const calls = [];
  const exec = (file, args, cb) => { calls.push({ file, args }); setImmediate(() => cb(err, stdout)); };
  return { exec, calls };
};

test('chooseFolder returns the chosen path without the trailing slash', async () => {
  const { exec, calls } = fakeExec('/Users/x/My Project/\n');
  assert.deepEqual(await chooseFolder({ defaultDir: '/Users/x', exec }), { path: '/Users/x/My Project' });
  assert.equal(calls[0].file, '/usr/bin/osascript');
  assert.deepEqual(calls[0].args.slice(-2), ['--', '/Users/x'], 'default folder passed as argv, not spliced into the script');
});

test('chooseFolder: root stays "/", cancel and failure are reported', async () => {
  assert.deepEqual(await chooseFolder({ defaultDir: '/', exec: fakeExec('/\n').exec }), { path: '/' });
  assert.deepEqual(await chooseFolder({ defaultDir: '/', exec: fakeExec('\n').exec }), { cancelled: true });
  await assert.rejects(chooseFolder({ defaultDir: '/', exec: fakeExec('', new Error('x')).exec }), /folder picker/);
});

test('listProjects: newest first, real cwd, existing folders only, one entry per folder', async () => {
  const projects = await mkdtemp(join(tmpdir(), 'ct-projects-'));
  const real = await mkdtemp(join(tmpdir(), 'ct-real-'));
  const realB = await mkdtemp(join(tmpdir(), 'ct-realb-'));
  try {
    const session = async (dirName, file, cwd, time) => {
      await mkdir(join(projects, dirName), { recursive: true });
      const path = join(projects, dirName, file);
      await writeFile(path, JSON.stringify({ type: 'user', cwd, message: { content: 'hi' } }));
      await utimes(path, time, time);
    };
    await session('-a', 'old.jsonl', real, new Date(2026, 0, 1));
    await session('-a', 'new.jsonl', real, new Date(2026, 5, 1));
    await session('-a-dup', 's.jsonl', real, new Date(2026, 2, 1)); // same cwd, older
    await session('-b', 's.jsonl', realB, new Date(2026, 3, 1));
    await session('-gone', 's.jsonl', '/no/longer/here', new Date(2026, 8, 1));
    await mkdir(join(projects, '-empty'));
    await writeFile(join(projects, 'stray-file'), 'x');

    const list = await listProjects({ projectsDir: projects });
    assert.deepEqual(list.map((p) => p.cwd), [real, realB]);
    assert.match(list[0].lastUsed, /^2026-06-0/);
    assert.equal((await listProjects({ projectsDir: projects, limit: 1 })).length, 1);
    assert.deepEqual(await listProjects({ projectsDir: join(projects, 'missing') }), []);
  } finally {
    await Promise.all([projects, real, realB].map((d) => rm(d, { recursive: true, force: true })));
  }
});

test('POST /api/pick-folder: same-origin only, one dialog at a time, safe default folder', async () => {
  const seen = [];
  let release;
  const pickFolder = ({ defaultDir }) => {
    seen.push(defaultDir);
    return new Promise((r) => { release = () => r({ path: '/picked' }); });
  };
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile(), pickFolder });
  const base = `http://127.0.0.1:${app.port}`;
  const post = (body, origin = base) => fetch(`${base}/api/pick-folder`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await post({}, 'http://evil.com')).status, 403);
    assert.equal(seen.length, 0, 'a foreign page never opens a dialog');

    const first = post({ defaultDir: '/tmp' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await post({})).status, 409, 'second picker refused while one is open');
    release();
    assert.deepEqual(await (await first).json(), { path: '/picked' });
    assert.equal(seen[0], '/tmp');

    const third = post({ defaultDir: 'not/absolute' });
    await new Promise((r) => setTimeout(r, 50));
    release();
    await third;
    assert.equal(seen[1], homedir(), 'invalid default folder falls back to home');
  } finally {
    await app.close();
  }
});
