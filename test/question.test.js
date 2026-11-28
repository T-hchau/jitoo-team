import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { hooksSource } from '../src/status/sources/hooks.js';
import { replySource } from '../src/status/sources/reply.js';
import { questionSource } from '../src/status/sources/question.js';
import { questionOf, transcriptDigest } from '../src/transcripts.js';
import { laneOf } from '../public/overview.js';

const make = () => new StatusStore([hooksSource, replySource, questionSource]);
const hook = (store, hook_event_name, extra = {}) => store.apply({ paneId: 'p', kind: 'hook', payload: { hook_event_name, ...extra } });
const reply = (store, question) => store.apply({ paneId: 'p', kind: 'reply', payload: { text: 'brief', question } });
const ask = (input) => ({ tool_name: 'AskUserQuestion', tool_input: input });
const q = (store) => store.pane('p').question;

test('AskUserQuestion sets a tool question with the first question, PostToolUse clears it', () => {
  const store = make();
  hook(store, 'PreToolUse', ask({ questions: [{ question: 'Which  database\nshould I use?' }, { question: 'second' }] }));
  assert.deepEqual(q(store), { text: 'Which database should I use?', from: 'tool' });
  assert.equal(laneOf(store.pane('p')).id, 'questions');
  hook(store, 'PostToolUse', ask({}));
  assert.equal(q(store), undefined);
  assert.equal('question' in store.pane('p'), false, 'the field is removed, not left as null');
});

test('ExitPlanMode asks to approve the plan', () => {
  const store = make();
  hook(store, 'PreToolUse', { tool_name: 'ExitPlanMode', tool_input: { plan: '...' } });
  assert.deepEqual(q(store), { text: 'Approve the plan?', from: 'tool' });
  hook(store, 'PostToolUse', { tool_name: 'ExitPlanMode' });
  assert.equal(q(store), undefined);
});

test('a missing or odd tool_input still asks, and long questions are clipped', () => {
  for (const input of [undefined, null, {}, { questions: 'x' }, { questions: [] }, { questions: [{ question: 7 }] }, { questions: [{ question: '  ' }] }]) {
    const store = make();
    hook(store, 'PreToolUse', ask(input));
    assert.deepEqual(q(store), { text: 'Has a question for you', from: 'tool' }, JSON.stringify(input));
  }
  const store = make();
  hook(store, 'PreToolUse', ask({ questions: [{ question: 'x'.repeat(300) }] }));
  assert.equal(q(store).text.length, 160);
  assert.ok(q(store).text.endsWith('…'));
});

test('other tools leave the question alone', () => {
  const store = make();
  hook(store, 'PreToolUse', ask({ questions: [{ question: 'A?' }] }));
  hook(store, 'PreToolUse', { tool_name: 'Bash', tool_input: {} });
  hook(store, 'PostToolUse', { tool_name: 'Bash' });
  assert.equal(q(store).text, 'A?');
});

test('UserPromptSubmit and SessionStart clear any question', () => {
  for (const event of ['UserPromptSubmit', 'SessionStart']) {
    const store = make();
    hook(store, 'PreToolUse', ask({ questions: [{ question: 'A?' }] }));
    hook(store, event, { prompt: 'answer' });
    assert.equal(q(store), undefined, `${event} clears a tool question`);
    hook(store, 'Stop');
    reply(store, 'Ship it?');
    assert.equal(q(store).from, 'reply');
    hook(store, event, { prompt: 'yes' });
    assert.equal(q(store), undefined, `${event} clears a reply question`);
  }
});

test('Stop clears a tool question but not a reply question', () => {
  const store = make();
  hook(store, 'PreToolUse', ask({ questions: [{ question: 'A?' }] }));
  hook(store, 'Stop');
  assert.equal(q(store), undefined, 'an interrupted AskUserQuestion cannot stick');
  reply(store, 'Ship it?');
  hook(store, 'Stop');
  assert.deepEqual(q(store), { text: 'Ship it?', from: 'reply' });
  assert.equal(laneOf(store.pane('p')).id, 'questions');
});

test('reply questions: set, cleared by a reply without one, never replace a tool question', () => {
  const store = make();
  hook(store, 'Stop');
  reply(store, 'Ship it?');
  assert.deepEqual(q(store), { text: 'Ship it?', from: 'reply' });
  reply(store, null);
  assert.equal(q(store), undefined);
  reply(store, 'Again?');
  reply(store, '');
  assert.equal(q(store), undefined, 'an empty question clears too');
  hook(store, 'PreToolUse', ask({ questions: [{ question: 'Tool?' }] }));
  reply(store, 'Reply?');
  assert.deepEqual(q(store), { text: 'Tool?', from: 'tool' });
});

test('repeated identical questions do not re-emit', () => {
  const store = make();
  let emits = 0;
  hook(store, 'Stop');
  store.on('pane', () => emits++);
  reply(store, 'Ship it?');
  reply(store, 'Ship it?');
  assert.equal(emits, 1);
});

test('a reply question is ignored while the bot works (that reply was already answered)', () => {
  const store = make();
  hook(store, 'Stop');
  reply(store, 'Ship it?');
  hook(store, 'UserPromptSubmit', { prompt: 'yes' });
  reply(store, 'Ship it?'); // mid-turn re-read of the transcript still sees the old reply
  assert.equal(q(store), undefined);
  hook(store, 'Stop');
  reply(store, null); // the new reply asks nothing
  assert.equal(laneOf(store.pane('p')).id, 'done');
});

test('questionOf: the last paragraph when it ends with "?", cleaned and clipped', () => {
  assert.equal(questionOf('Done the work.\n\nShould I **ship** it?'), 'Should I ship it?');
  assert.equal(questionOf('Is this right? I think so.\n\nAll done.'), null, 'a "?" mid-reply does not count');
  assert.equal(questionOf('Want me to fix `app.js`?'), 'Want me to fix app.js?');
  assert.equal(questionOf('Pick one?\n\n```js\ncode()\n```'), 'Pick one?', 'code after the question is skipped');
  assert.equal(questionOf('- Option A\n- Option B?'), 'Option A Option B?');
  assert.equal(questionOf(''), null);
  assert.equal(questionOf(null), null);
  const long = questionOf(`${'word '.repeat(60)}ok?`);
  assert.ok(long.length <= 160 && long.endsWith('…'), long);
});

test('transcriptDigest returns the question with the brief', async () => {
  const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const projects = await mkdtemp(join(tmpdir(), 'ct-q-'));
  await mkdir(join(projects, 'proj'));
  const path = join(projects, 'proj', 's.jsonl');
  const line = (t) => JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: t }] } });
  await writeFile(path, `${line('Fixed the crash.\n\nShall I commit?')}\n`);
  const digest = await transcriptDigest(path, projects);
  assert.equal(digest.reply, 'Fixed the crash.');
  assert.equal(digest.question, 'Shall I commit?');
  await writeFile(path, `${line('Fixed the crash.')}\n`);
  assert.equal((await transcriptDigest(path, projects)).question, null);
});
