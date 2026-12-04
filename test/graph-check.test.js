import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkGraph, isSource, sourceFiles } from '../src/graph-check.js';
import { FlowWatcher, readCharts } from '../src/flows.js';

const tempDir = () => mkdtempSync(join(tmpdir(), 'claude-team-check-'));
const write = (cwd, path, text = '') => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
const gitRepo = () => {
  const cwd = tempDir();
  execFileSync('git', ['init', '-q'], { cwd });
  return cwd;
};
const graph = (cwd, ...parts) => ({ nodes: parts.map((files, i) => ({ id: `p${i}`, label: `P${i}`, files: files.map((f) => join(cwd, f)) })) });
const writeGraph = (cwd, parts) => write(cwd, '.claude-team/project.json', JSON.stringify({ nodes: parts.map((files, i) => ({ id: `p${i}`, files })) }));

test('isSource keeps code files that run and drops tests, docs and config', () => {
  for (const p of ['server.js', 'src/a.mjs', 'b.cjs', 'c.jsx', 'd.ts', 'e.tsx', 'f.py', 'g.go', 'h.rs', 'I.java', 'j.rb', 'scripts/k.sh', 'public/index.html', 'public/style.css', 'src/testing.js', 'src/latest.js']) {
    assert.ok(isSource(p), p);
  }
  for (const p of ['test/a.js', 'src/tests/b.js', 'x/__tests__/c.js', 'docs/d.js', 'src/a.test.js', 'src/b.spec.ts', 'package.json', 'README.md', '.eslintrc', 'data/x.json', 'Makefile', 'a.js.map']) {
    assert.ok(!isSource(p), p);
  }
});

test('checkGraph lists missing files and unowned source files, relative to the folder, by exact path', () => {
  const cwd = tempDir();
  write(cwd, 'src/a.js');
  write(cwd, 'src/b.js');
  const project = graph(cwd, ['src/a.js', 'src/gone.js'], ['src/old.js']);
  assert.deepEqual(checkGraph(project, cwd, ['src/a.js', 'src/b.js', 'a.js']), {
    missing: ['src/gone.js', 'src/old.js'],
    unowned: ['src/b.js', 'a.js'],
  }, 'a.js is not src/a.js');
  assert.deepEqual(checkGraph(project, cwd, null).unowned, null, 'no file list, no unowned check');
  assert.deepEqual(checkGraph(graph(cwd, []), cwd, []), { missing: [], unowned: [] });
});

test('sourceFiles lists tracked and new source files in a git folder, without ignored, deleted, test, docs or config files', async () => {
  const cwd = gitRepo();
  for (const p of ['src/a.js', 'src/gone.js', 'test/a.test.js', 'docs/x.js', 'package.json', 'build/out.js']) write(cwd, p);
  write(cwd, '.gitignore', 'build/\n');
  execFileSync('git', ['add', '.'], { cwd });
  write(cwd, 'src/new.js');
  rmSync(join(cwd, 'src/gone.js'));
  assert.deepEqual(await sourceFiles(cwd), ['src/a.js', 'src/new.js']);
});

test('sourceFiles is null outside a git repo and when git is too slow', async () => {
  assert.equal(await sourceFiles(tempDir()), null);
  const cwd = gitRepo();
  write(cwd, 'a.js');
  assert.equal(await sourceFiles(cwd, { timeoutMs: 1 }), null);
});

test('readCharts adds missing at once and leaves unowned for later', () => {
  const cwd = gitRepo();
  write(cwd, 'src/a.js');
  write(cwd, 'src/b.js');
  writeGraph(cwd, [['src/a.js', 'src/gone.js']]);
  assert.deepEqual(readCharts(cwd).project.checks, { missing: ['src/gone.js'], unowned: null });
});

/** Every onChange call of a watcher, and a promise for the nth one. */
function reports() {
  const seen = [];
  const waiters = [];
  const push = (charts) => { seen.push(charts); waiters.filter((w) => w.n <= seen.length).forEach((w) => w.done(seen[w.n - 1])); };
  const nth = (n) => new Promise((done, fail) => {
    if (seen.length >= n) return done(seen[n - 1]);
    waiters.push({ n, done });
    setTimeout(() => fail(new Error(`no report ${n}`)), 3000);
  });
  return { seen, push, nth };
}

test('FlowWatcher sends the charts, then again with unowned once git answers', async () => {
  const cwd = gitRepo();
  write(cwd, 'src/a.js');
  write(cwd, 'src/b.js');
  writeGraph(cwd, [['src/a.js', 'src/gone.js']]);
  const { push, nth } = reports();
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir, charts) => push(charts) });
  try {
    watcher.sync([cwd]);
    assert.deepEqual((await nth(1)).project.checks, { missing: ['src/gone.js'], unowned: null });
    assert.deepEqual((await nth(2)).project.checks, { missing: ['src/gone.js'], unowned: ['src/b.js'] });
    assert.deepEqual(watcher.all()[0].project.checks.unowned, ['src/b.js'], 'new pages get the checked graph');
  } finally {
    watcher.stopAll();
  }
});

test('FlowWatcher drops a git answer when the graph changed meanwhile', async () => {
  const cwd = gitRepo();
  write(cwd, 'src/a.js');
  writeGraph(cwd, [['src/a.js']]);
  const { seen, push, nth } = reports();
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir, charts) => push(charts) });
  try {
    watcher.sync([cwd]);
    writeGraph(cwd, [['src/a.js'], ['src/b.js']]); // before git answers for the first graph
    await nth(1);
    const last = await new Promise((done) => {
      const wait = () => (seen.at(-1)?.project.nodes.length === 2 && seen.at(-1).project.checks.unowned ? done(seen) : setTimeout(wait, 10));
      wait();
    });
    const changed = last.findIndex((c) => c.project.nodes.length === 2);
    assert.ok(last.slice(changed).every((c) => c.project.nodes.length === 2), 'no answer for the old graph after the new one was sent');
  } finally {
    watcher.stopAll();
  }
});

test('FlowWatcher sends nothing more after a folder stops being watched', async () => {
  const cwd = gitRepo();
  write(cwd, 'src/a.js');
  writeGraph(cwd, [['src/a.js']]);
  const { seen, push } = reports();
  const watcher = new FlowWatcher({ intervalMs: 20, onChange: (dir, charts) => push(charts) });
  watcher.sync([cwd]);
  watcher.stopAll();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(seen.length, 1);
});
