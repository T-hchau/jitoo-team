import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTranscriptPath, sumUsage, transcriptUsage } from '../src/transcripts.js';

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
