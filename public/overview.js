// Overview logic: lanes, summaries, durations, card actions and sparkline maths (pure, shared with the tests).

/** Is the session still running? A dead process or ended session is off duty. */
const live = (s, exited) => !exited && s.status !== 'exited' && s.status !== 'ended';
/** An open question: a tool asking now, or a finished reply that ends with a question. */
const asking = (s) => s.question?.from === 'tool' || (s.question?.from === 'reply' && s.status === 'idle');

/**
 * Is the bot waiting at its prompt, so typed text becomes a new message? Not while it works, and
 * not while a permission prompt or question dialog would take the keys. Shared with the server.
 */
export const atPrompt = (state, exited = false) => {
  const s = state ?? {};
  return live(s, exited) && s.status === 'idle' && s.question?.from !== 'tool';
};

/**
 * Lanes, most urgent first. `match(state, exited)` says whether a session belongs in the lane
 * (lanes don't overlap). `pick` lists which state fields describe the session best in that
 * lane, in order of preference. Add a lane (or reorder) here; nothing else needs to change.
 */
export const LANES = [
  { id: 'needs', label: 'Needs you', pill: 'Needs you', match: (s, x) => live(s, x) && s.status === 'needs-input', verb: 'Blocked on', pick: ['activity', 'current', 'prompt'] },
  { id: 'questions', label: 'Questions', pill: 'Question', match: (s, x) => live(s, x) && s.status !== 'needs-input' && asking(s), verb: 'Asks:', pick: ['question', 'prompt'] },
  { id: 'done', label: 'Done', pill: 'Done', match: (s, x) => live(s, x) && s.status === 'idle' && !asking(s), verb: 'Finished', pick: ['reply', 'prompt', 'current'] },
  { id: 'working', label: 'Working', pill: 'Working', match: (s, x) => live(s, x) && (s.status === 'working' || s.status === 'starting') && !asking(s), verb: 'Working on', pick: ['current', 'activity', 'prompt'] },
  { id: 'stopped', label: 'Off duty', pill: 'Off duty', match: (s, x) => !live(s, x), verb: 'Last asked', pick: ['reply', 'prompt'] },
];
const FALLBACK_LANE = LANES.find((l) => l.id === 'working');

/** Which lane a session belongs in. A dead process is off duty whatever its last status. */
export function laneOf(state, exited = false) {
  const s = state ?? {};
  return LANES.find((l) => l.match(s, exited)) ?? FALLBACK_LANE;
}

const FIELDS = {
  current: (s) => s.tasks?.current,
  activity: (s) => s.activity,
  prompt: (s) => (s.lastPrompt ? `“${s.lastPrompt}”` : null),
  reply: (s) => s.lastReply,
  question: (s) => s.question?.text,
};
/** Fields that read better with their own lead-in than with the lane's verb. */
const FIELD_VERBS = { reply: 'Result:' };

/** { verb, text } describing the session for its lane, or null when nothing is known yet. */
export function summaryOf(state, lane) {
  for (const key of lane.pick) {
    const text = FIELDS[key](state ?? {});
    if (text) return { verb: FIELD_VERBS[key] ?? lane.verb, text };
  }
  return null;
}

/** 42 → "42s", 600 → "10m", 5400 → "1h 30m", 90000 → "1d 1h". */
export function formatDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** SVG polyline points for values in a w×h box; '' when there are fewer than two values. */
export function sparkPoints(values, w, h, pad = 1.5) {
  if (!Array.isArray(values) || values.length < 2) return '';
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = (w - pad * 2) / (values.length - 1);
  return values
    .map((v, i) => `${(pad + i * step).toFixed(1)},${(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1)}`)
    .join(' ');
}

/** Sessions grouped by lane, every lane in LANES order: [{ lane, items }]. */
export function groupByLane(sessions) {
  return LANES.map((lane) => ({ lane, items: sessions.filter((s) => laneOf(s.state, s.exited) === lane) }));
}

/**
 * The cards to show for a lane filter (a lane id, or null for all): most urgent first (LANES
 * order), keeping their order within a lane.
 * A filter on a lane with no sessions left clears itself: returns { filter: null, items: all }.
 */
export function filterByLane(sessions, filter) {
  const groups = groupByLane(sessions);
  const chosen = groups.find((g) => g.lane.id === filter && g.items.length);
  return chosen ? { filter, items: chosen.items } : { filter: null, items: groups.flatMap((g) => g.items) };
}

/**
 * A saved session from an earlier run (registry entry { paneId, cwd, claudeSessionId, label,
 * updatedAt }) as an overview session: off duty, paused (no terminal to open) and resumable.
 */
export function pausedSession(entry) {
  return {
    id: entry.paneId,
    name: entry.label || entry.cwd.split('/').filter(Boolean).pop() || '/',
    cwd: entry.cwd,
    state: { claudeSessionId: entry.claudeSessionId, statusSince: Date.parse(entry.updatedAt) || undefined },
    exited: true,
    paused: true,
    resumable: true,
  };
}

/** How long a bot that just finished celebrates on its card. */
export const CELEBRATE_MS = 8000;

/** Did the bot land in Done within the last CELEBRATE_MS? (It needs `statusSince` to tell.) */
export function justFinished(state, now = Date.now(), exited = false) {
  const since = state?.statusSince;
  return laneOf(state, exited).id === 'done' && typeof since === 'number' && now >= since && now - since < CELEBRATE_MS;
}

/** Latest total tokens of a session (the last sparkline point), or 0. */
export const tokensOf = (state) => state?.tokenHistory?.at(-1) ?? 0;

/** A paused card has no live state to describe, so it says what you can do with it. */
export const PAUSED_SUMMARY = { verb: 'Paused.', text: 'Resume it to pick up the conversation.' };

/**
 * Buttons a card offers, by case. Add a case by adding an entry: `when(session)` decides if the
 * card shows it, `run(actions, session)` does it.
 */
const CARD_ACTIONS = [
  { id: 'resume', label: '↻ Resume', title: 'Start this conversation again', when: (s) => s.resumable, run: (a, s) => a.resume?.(s) },
  { id: 'graph', label: 'Draw project graph', title: 'Ask this bot to draw the graph of its project’s main parts', when: (s) => !s.charts?.project && atPrompt(s.state, s.exited), run: (a, s) => a.drawGraph?.(s) },
  { id: 'fix-graph', label: 'Fix graph', title: 'Tell this bot what’s wrong with its project graph, or ask it to check it again', when: (s) => !!s.charts?.project && atPrompt(s.state, s.exited), run: (a, s) => a.fixGraph?.(s) },
  { id: 'forget', label: 'Forget', title: 'Remove this card (the conversation stays in Claude history)', when: (s) => s.paused, run: (a, s) => a.forget?.(s) },
];

/** The CARD_ACTIONS a session's card offers, in order. */
export const actionsFor = (session) => CARD_ACTIONS.filter((a) => a.when(session ?? {}));
