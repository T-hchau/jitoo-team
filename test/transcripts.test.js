import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTranscriptPath, listSessions, projectDirName, summarizeHead, sumUsage, transcriptUsage } from '../src/transcripts.js';

test('projectDirName matches Claude Code folder naming', () => {
  assert.equal(projectDirName('/Users/me/Code'), '-Users-me-Code');
  assert.equal(projectDirName('/Users/me/my.app_v2'), '-Users-me-my-app-v2');
});

test('summarizeHead finds cwd and the first real prompt', () => {
  const head = [
    JSON.stringify({ type: 'mode' }),
    JSON.stringify({ type: 'user', cwd: '/p', isMeta: true, message: { content: 'meta stuff' } }),
    JSON.stringify({ type: 'user', cwd: '/p', message: { content: '<command-name>/clear</command-name>' } }),
    JSON.stringify({ type: 'user', cwd: '/p', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    JSON.stringify({ type: 'user', cwd: '/p', message: { content: [{ type: 'text', text: '  fix the login bug  ' }] } }),
    '{"type":"user","cut off',
  ].join('\n');
  assert.deepEqual(summarizeHead(head), { cwd: '/p', title: 'fix the login bug' });
  assert.deepEqual(summarizeHead(''), { cwd: null, title: null });
  const long = summarizeHead(JSON.stringify({ type: 'user', cwd: '/p', message: { content: 'x'.repeat(300) } }));
  assert.equal(long.title.length, 100);
  assert.ok(long.title.endsWith('…'));
});

test('listSessions: newest first, matches recorded cwd, skips empty and foreign files', async () => {
  const projects = await mkdtemp(join(tmpdir(), 'ct-hist-'));
  try {
    const cwd = '/Users/x/a-b';
    const dir = join(projects, projectDirName(cwd));
    await mkdir(dir);
    const ids = ['aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002',
      'aaaaaaaa-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000004'];
    const prompt = (c, text) => JSON.stringify({ type: 'user', cwd: c, message: { content: text } });
    await writeFile(join(dir, `${ids[0]}.jsonl`), prompt(cwd, 'older task'));
    await writeFile(join(dir, `${ids[1]}.jsonl`), prompt(cwd, 'newer task'));
    await writeFile(join(dir, `${ids[2]}.jsonl`), prompt('/Users/x/a/b', 'other folder, same dir name'));
    await writeFile(join(dir, `${ids[3]}.jsonl`), JSON.stringify({ type: 'mode', cwd }));
    await writeFile(join(dir, 'notes.jsonl'), prompt(cwd, 'not a session file'));
    await utimes(join(dir, `${ids[0]}.jsonl`), new Date(2026, 0, 1), new Date(2026, 0, 1));
    await utimes(join(dir, `${ids[1]}.jsonl`), new Date(2026, 5, 1), new Date(2026, 5, 1));

    const list = await listSessions(cwd, { projectsDir: projects });
    assert.deepEqual(list.map((s) => [s.sessionId, s.title]), [[ids[1], 'newer task'], [ids[0], 'older task']]);
    assert.match(list[0].mtime, /^2026-06-0/);
    assert.equal((await listSessions(cwd, { projectsDir: projects, limit: 1 })).length, 1);
    assert.deepEqual(await listSessions('/nowhere', { projectsDir: projects }), []);
  } finally {
    await rm(projects, { recursive: true, force: true });
  }
});

const line = (obj) => JSON.stringify(obj);
const assistant = (id, usage) => line({ type: 'assistant', message: { id, role: 'assistant', usage } });

// Hand count: msg_1 = 10 in / 5 out / 100 cache read / 20 cache write (written twice, counted once),
//             msg_2 = 3 in / 7 out (first line has partial output, last line wins).
const FIXTURE = [
  line({ type: 'user', message: { role: 'user', content: 'hi' } }),
  assistant('msg_1', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
  assistant('msg_1', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
  '{"type":"assistant","message":{"id":"msg_bro', // half-written line
  assistant('msg_2', { input_tokens: 3, output_tokens: 1 }),
  assistant('msg_2', { input_tokens: 3, output_tokens: 7 }),
  line({ type: 'summary', summary: 'x' }),
  '',
].join('\n');

test('sumUsage counts each message once and matches the hand count', () => {
  assert.deepEqual(sumUsage(FIXTURE), { input: 13, output: 12, cacheRead: 100, cacheCreation: 20, messages: 2 });
});

test('sumUsage handles empty, junk-only and odd entries', () => {
  const zero = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, messages: 0 };
  assert.deepEqual(sumUsage(''), zero);
  assert.deepEqual(sumUsage('nope\n{\n[]\nnull\n42'), zero);
  assert.deepEqual(sumUsage(line({ type: 'user', message: { usage: { input_tokens: 99 } } })), zero, 'non-assistant ignored');
  // Missing id: each line counts separately; non-numeric fields count as 0.
  const noId = [
    line({ type: 'assistant', message: { usage: { input_tokens: 1, output_tokens: 'x' } } }),
    line({ type: 'assistant', message: { usage: { input_tokens: 2 } } }),
  ].join('\n');
  assert.deepEqual(sumUsage(noId), { input: 3, output: 0, cacheRead: 0, cacheCreation: 0, messages: 2 });
});

test('isTranscriptPath only allows .jsonl inside the projects dir', () => {
  const dir = '/Users/x/.claude/projects';
  assert.equal(isTranscriptPath('/Users/x/.claude/projects/-a/s.jsonl', dir), true);
  assert.equal(isTranscriptPath('/Users/x/.claude/projects/-a/../../settings.json', dir), false);
  assert.equal(isTranscriptPath('/Users/x/.claude/projects/../secret.jsonl', dir), false);
  assert.equal(isTranscriptPath('/etc/passwd', dir), false);
  assert.equal(isTranscriptPath('/Users/x/.claude/projects-evil/s.jsonl', dir), false);
  assert.equal(isTranscriptPath(undefined, dir), false);
});

test('transcriptUsage reads a real file; null when missing or outside', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ct-projects-'));
  try {
    await mkdir(join(dir, '-p'));
    const file = join(dir, '-p', 's.jsonl');
    await writeFile(file, FIXTURE);
    assert.equal((await transcriptUsage(file, dir)).output, 12);
    assert.equal(await transcriptUsage(join(dir, '-p', 'missing.jsonl'), dir), null);
    assert.equal(await transcriptUsage(file, '/somewhere/else'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
