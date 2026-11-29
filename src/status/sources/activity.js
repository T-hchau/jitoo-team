// Hook events → what a session is doing: the last prompt, the current tool in plain words,
// and progress through Claude's task checklist (TodoWrite, or the TaskCreate/TaskUpdate tools).
import { basename } from 'node:path';
import { isHookEvent } from './hooks.js';

const PROMPT_MAX = 300;
const DETAIL_MAX = 60;

const clip = (text, max = DETAIL_MAX) => {
  const line = String(text ?? '').trim().split('\n')[0];
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const file = (input) => (input?.file_path || input?.notebook_path ? basename(input.file_path || input.notebook_path) : 'a file');

/** Tool name → plain-language description of what it is doing. Add a tool by adding an entry. */
const DESCRIBERS = {
  Edit: (i) => `Editing ${file(i)}`,
  MultiEdit: (i) => `Editing ${file(i)}`,
  NotebookEdit: (i) => `Editing ${file(i)}`,
  Write: (i) => `Writing ${file(i)}`,
  Read: (i) => `Reading ${file(i)}`,
  // Claude's own description ("Run the test suite") reads better than the raw command.
  Bash: (i) => clip(i?.description) || `Running ${clip(i?.command) || 'a command'}`,
  Grep: (i) => `Searching for “${clip(i?.pattern, 40)}”`,
  Glob: (i) => `Finding ${clip(i?.pattern, 40) || 'files'}`,
  WebFetch: (i) => {
    try {
      return `Reading ${new URL(i.url).host}`;
    } catch {
      return 'Reading a web page';
    }
  },
  WebSearch: (i) => `Searching the web for “${clip(i?.query, 40)}”`,
  Task: (i) => `Delegating: ${clip(i?.description) || 'a subtask'}`,
  Agent: (i) => `Delegating: ${clip(i?.description) || 'a subtask'}`,
};
const TASK_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);

/** "Editing app.js", "Running npm test", "Using github: create_issue", … */
export function describeTool(name, input) {
  if (typeof name !== 'string' || name === '') return null;
  if (DESCRIBERS[name]) return DESCRIBERS[name](input ?? {});
  if (TASK_TOOLS.has(name)) return 'Updating its task list';
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `Using ${mcp[1]}: ${mcp[2]}`;
  return `Using ${name}`;
}

const STATUSES = new Set(['pending', 'in_progress', 'completed']);
const labelOf = (t) => clip(t.activeForm || t.subject || t.content, 120);

/** Items → { items, done, total, current }. */
export function summarizeTasks(items) {
  const active = items.find((t) => t.status === 'in_progress');
  return {
    items,
    done: items.filter((t) => t.status === 'completed').length,
    total: items.length,
    current: active ? active.label : null,
  };
}

/** Find a task id in a TaskCreate result, whatever shape it comes in. */
function createdId(response) {
  if (response && typeof response === 'object') {
    const id = response.task?.id ?? response.id ?? response.taskId;
    if (id !== undefined && id !== null) return String(id);
  }
  const text = typeof response === 'string' ? response : JSON.stringify(response ?? '');
  return /#(\d+)/.exec(text)?.[1] ?? null;
}

/**
 * Apply one completed task-tool call to the current items. Returns the new items, or null when
 * the call doesn't change the checklist (unknown tool or unrecognised shape).
 */
export function applyTaskTool(items, name, input, response) {
  if (name === 'TodoWrite' && Array.isArray(input?.todos)) {
    return input.todos
      .filter((t) => t && STATUSES.has(t.status))
      .map((t, i) => ({ id: String(t.id ?? i + 1), label: labelOf(t), status: t.status }));
  }
  if (name === 'TaskCreate' && (input?.subject || input?.activeForm)) {
    const id = createdId(response) ?? String(Math.max(0, ...items.map((t) => Number(t.id) || 0)) + 1);
    return [...items.filter((t) => t.id !== id), { id, label: labelOf(input), status: 'pending' }];
  }
  if (name === 'TaskUpdate' && input?.taskId !== undefined) {
    const id = String(input.taskId);
    if (!items.some((t) => t.id === id)) return null;
    if (input.status === 'deleted') return items.filter((t) => t.id !== id);
    return items.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t };
      if (STATUSES.has(input.status)) next.status = input.status;
      if (input.activeForm || input.subject) next.label = labelOf(input);
      return next;
    });
  }
  return null;
}

/** How many recent actions a session keeps (`recent`: history for the page to show). */
export const RECENT_MAX = 5;

/** The recent actions with `text` on top: newest first, capped; a repeat of the newest only moves its time. */
function pushRecent(recent = [], text, at) {
  const rest = recent[0]?.text === text ? recent.slice(1) : recent;
  return [{ text, at }, ...rest].slice(0, RECENT_MAX);
}

/**
 * Changes to apply for one hook payload (fields set to null are cleared). `at` is the event's time.
 * `recent` is history, so it outlives SessionStart (a resume or /clear).
 */
function changesFor(pane, payload, at) {
  switch (payload.hook_event_name) {
    case 'SessionStart':
      return { activity: null, tasks: null };
    case 'UserPromptSubmit':
      return typeof payload.prompt === 'string' ? { lastPrompt: clip(payload.prompt, PROMPT_MAX), activity: null } : { activity: null };
    case 'PreToolUse': {
      const activity = describeTool(payload.tool_name, payload.tool_input);
      return activity ? { activity, recent: pushRecent(pane.recent, activity, at) } : { activity: null };
    }
    case 'PostToolUse': {
      const items = applyTaskTool(pane.tasks?.items ?? [], payload.tool_name, payload.tool_input, payload.tool_response);
      return items ? { tasks: summarizeTasks(items) } : {};
    }
    case 'Stop':
    case 'SessionEnd':
      return { activity: null };
    default:
      return {};
  }
}

export const activitySource = {
  match: isHookEvent,
  apply(pane, { payload, at }) {
    const changes = changesFor(pane, payload, at);
    const next = { ...pane };
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    const same = Object.keys({ ...pane, ...next }).every((k) => JSON.stringify(next[k]) === JSON.stringify(pane[k]));
    return same ? pane : next;
  },
};
