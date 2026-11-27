// Hook events → activity status, plus the ids we need for resume and token counting.
const STATUS_BY_EVENT = {
  SessionStart: 'idle',
  UserPromptSubmit: 'working',
  PreToolUse: 'working',
  PostToolUse: 'working',
  Stop: 'idle',
  SessionEnd: 'ended',
};

// Notification types that mean "the user must act now".
const NEEDS_INPUT_TYPES = new Set(['permission_prompt', 'elicitation_dialog']);

/** Does this Notification ask the user to act (vs. an idle reminder or info)? */
export function notificationNeedsInput(payload) {
  const type = payload.notification_type;
  if (type) return NEEDS_INPUT_TYPES.has(type);
  // Older payloads have only a message.
  const message = String(payload.message ?? '');
  if (/waiting for your input/i.test(message)) return false;
  return /permission|approve|needs your/i.test(message);
}

function statusFor(payload, current) {
  const event = payload.hook_event_name;
  if (event === 'Notification') return notificationNeedsInput(payload) ? 'needs-input' : current;
  return STATUS_BY_EVENT[event] ?? current;
}

/** Is this a hook report with an event name? Shared by every hook-driven source. */
export const isHookEvent = (evt) => evt.kind === 'hook' && !!evt.payload && typeof evt.payload.hook_event_name === 'string';

export const hooksSource = {
  match: isHookEvent,
  apply(pane, { payload }) {
    const next = { ...pane, status: statusFor(payload, pane.status) };
    if (typeof payload.session_id === 'string') next.claudeSessionId = payload.session_id;
    if (typeof payload.transcript_path === 'string') next.transcriptPath = payload.transcript_path;
    const changed = Object.keys(next).some((k) => next[k] !== pane[k]);
    return changed ? next : pane;
  },
};
