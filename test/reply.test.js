import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefOf, lastReply } from '../src/transcripts.js';
import { StatusStore } from '../src/status/store.js';
import { replySource } from '../src/status/sources/reply.js';
import { LANES, summaryOf } from '../public/overview.js';

const line = (type, content, id) => JSON.stringify({ type, message: { id, role: type, content } });
const text = (t) => ({ type: 'text', text: t });
const tool = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } };

test('briefOf: first paragraph, markdown removed, one line', () => {
  assert.equal(briefOf('**Done.** I fixed the [crash](https://x.y) in `app.js`.\n\nMore detail here.'), 'Done. I fixed the crash in app.js.');
  assert.equal(briefOf('# Summary\n\nThe map now updates live.'), 'Summary', 'a heading with text is a paragraph of its own');
  assert.equal(briefOf('## \n\n- First point\n- Second point'), 'First point Second point');
  assert.equal(briefOf('```js\ncode()\n```\n\nAfter the code.'), 'After the code.');
  assert.equal(briefOf('| a | b |\n|---|---|\n\nTable skipped.'), 'Table skipped.');
  assert.equal(briefOf(''), null);
  assert.equal(briefOf(null), null);
  assert.equal(briefOf('```\nonly code'), null, 'unclosed code block');
});

test('briefOf clips long text at a word boundary', () => {
  const long = `${'word '.repeat(100)}end`;
  const out = briefOf(long, 50);
  assert.ok(out.length <= 50, out);
  assert.ok(out.endsWith('…'));
  assert.ok(!out.slice(0, -1).endsWith(' w'), 'no half words');
  assert.equal(briefOf('x'.repeat(80), 50).length, 50, 'one huge word is cut hard');
});

test('lastReply: the latest assistant message that said something', () => {
  const jsonl = [
    line('user', 'fix it'),
    line('assistant', [text('Let me look.')], 'm1'),
    line('assistant', [tool], 'm2'),
    line('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
    line('assistant', [text('Fixed the crash.')], 'm3'),
    line('assistant', [text('Tests pass.')], 'm3'), // same message, next block
    line('assistant', [tool], 'm4'), // tool-only message after it: skipped
    '{"partial', // half-written line
  ].join('\n');
  assert.equal(lastReply(jsonl), 'Fixed the crash. Tests pass.');
});

test('lastReply: string content, no id, and nothing said yet', () => {
  assert.equal(lastReply(line('assistant', 'Plain string reply.')), 'Plain string reply.');
  assert.equal(lastReply([line('user', 'hi'), line('assistant', [tool], 'm1')].join('\n')), null);
  assert.equal(lastReply(''), null);
  assert.equal(lastReply(undefined), null);
});

test('reply source stores the brief and ignores repeats and bad payloads', () => {
  const store = new StatusStore([replySource]);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply({ paneId: 'p', kind: 'reply', payload: { text: 'Fixed it.' } });
  store.apply({ paneId: 'p', kind: 'reply', payload: { text: 'Fixed it.' } });
  assert.equal(store.pane('p').lastReply, 'Fixed it.');
  assert.equal(emits, 1);
  assert.equal(store.apply({ paneId: 'p', kind: 'reply', payload: { text: 7 } }), false);
  assert.equal(store.apply({ paneId: 'p', kind: 'reply' }), false);
});

test('finished and off-duty bots show the result, falling back to the prompt', () => {
  const lane = (id) => LANES.find((l) => l.id === id);
  const s = { lastReply: 'Fixed the crash.', lastPrompt: 'fix it' };
  assert.deepEqual(summaryOf(s, lane('done')), { verb: 'Result:', text: 'Fixed the crash.' });
  assert.deepEqual(summaryOf(s, lane('stopped')), { verb: 'Result:', text: 'Fixed the crash.' });
  assert.deepEqual(summaryOf({ lastPrompt: 'fix it' }, lane('done')), { verb: 'Finished', text: '“fix it”' });
  assert.equal(summaryOf(s, lane('working')).text, '“fix it”', 'working bots still show their task, not an old result');
});
