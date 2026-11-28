// What a bot is asking you, if anything: `question: { text, from }`.
//   from 'tool':  AskUserQuestion or ExitPlanMode is waiting for your answer (hook events).
//   from 'reply': its latest reply ends with a question (read from the transcript by the server).
// A tool question wins over a reply question; the overview shows either in the Questions lane.
import { isHookEvent } from './hooks.js';

const QUESTION_MAX = 160;

const clip = (text) => (text.length > QUESTION_MAX ? `${text.slice(0, QUESTION_MAX - 1)}…` : text);

/** Tool name → the question it asks, from its input. Add a question tool by adding an entry. */
const ASKERS = {
  AskUserQuestion: (input) => {
    const text = input?.questions?.[0]?.question;
    return typeof text === 'string' && text.trim() ? clip(text.trim().replace(/\s+/g, ' ')) : 'Has a question for you';
  },
  ExitPlanMode: () => 'Approve the plan?',
};

const withQuestion = (pane, question) => {
  if (JSON.stringify(pane.question) === JSON.stringify(question)) return pane;
  if (question) return { ...pane, question };
  const { question: _, ...rest } = pane;
  return rest;
};

function fromHook(pane, payload) {
  const asker = ASKERS[payload.tool_name];
  switch (payload.hook_event_name) {
    case 'PreToolUse':
      return asker ? withQuestion(pane, { text: asker(payload.tool_input), from: 'tool' }) : pane;
    case 'PostToolUse':
      return asker && pane.question?.from === 'tool' ? withQuestion(pane, null) : pane;
    case 'UserPromptSubmit':
    case 'SessionStart':
      return withQuestion(pane, null);
    case 'Stop': // a reply question arrives just after Stop, from the transcript
      return pane.question?.from === 'tool' ? withQuestion(pane, null) : pane;
    default:
      return pane;
  }
}

// Only a finished turn counts: while working, the latest reply is an old one you already answered.
function fromReply(pane, payload) {
  if (pane.status !== 'idle' || pane.question?.from === 'tool') return pane;
  const text = typeof payload.question === 'string' && payload.question ? payload.question : null;
  return withQuestion(pane, text && { text, from: 'reply' });
}

export const questionSource = {
  match: (evt) => isHookEvent(evt) || (evt.kind === 'reply' && !!evt.payload && typeof evt.payload === 'object'),
  apply: (pane, evt) => (evt.kind === 'reply' ? fromReply(pane, evt.payload) : fromHook(pane, evt.payload)),
};
