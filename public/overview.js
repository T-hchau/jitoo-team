// Overview: session cards grouped by what they need from you, plus summary stats.
// Pure helpers (lanes, summaries, durations, sparkline maths) are exported for tests;
// render* functions build DOM and are only called in the browser.
import { compact } from './widgets.js';
import { botMarkup, hueFor } from './bot.js';
import { chartCaption, flowSvg, isWorking } from './flow.js';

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

// ── DOM ────────────────────────────────────────────────────────────────

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** Time-in-state label; kept fresh by tickDurations(). */
function since(state) {
  const span = el('span', 'since');
  if (state.statusSince) span.dataset.since = state.statusSince;
  return span;
}

/** Refresh every "for 3m" label under root. */
export function tickDurations(root, now = Date.now()) {
  for (const node of root.querySelectorAll('[data-since]')) node.textContent = formatDuration(now - Number(node.dataset.since));
}

function ring(pct) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const wrap = el('span', 'ring');
  wrap.title = 'Context window used';
  const box = svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' });
  box.append(svg('circle', { cx: 18, cy: 18, r, class: 'ring-track' }));
  const level = pct >= 90 ? 'high' : pct >= 70 ? 'warn' : 'ok';
  box.append(svg('circle', {
    cx: 18, cy: 18, r, class: `ring-fill ring-${level}`,
    'stroke-dasharray': `${((Math.min(100, pct) / 100) * c).toFixed(1)} ${c.toFixed(1)}`,
  }));
  wrap.append(box, el('span', 'ring-label', `${Math.round(pct)}% context`));
  return wrap;
}

function spark(values) {
  const points = sparkPoints(values, 96, 26);
  const wrap = el('span', 'spark');
  wrap.title = 'Tokens used over time';
  if (points) {
    const box = svg('svg', { viewBox: '0 0 96 26', 'aria-hidden': 'true' });
    box.append(svg('polyline', { points }));
    wrap.append(box);
  }
  wrap.append(el('span', 'spark-label', `${compact(tokensOf({ tokenHistory: values }))} tokens`));
  return wrap;
}

/**
 * A button inside a card. The card is itself a button, so clicks and keys stay here instead of
 * opening the session. `focus` names it so focus can come back to it after a re-render.
 */
function innerButton(className, focus, title, onClick) {
  const button = el('button', className);
  button.type = 'button';
  button.title = title;
  button.dataset.focus = focus;
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  button.addEventListener('keydown', (e) => e.stopPropagation());
  return button;
}

/** The bot's chart (feature or project) as a small button; it opens the full view, not the session. */
function miniFlow(session, onFlow) {
  const { kind, link } = session.chart;
  const title = kind === 'project' ? 'Show the project graph' : 'Show the full feature flow';
  const button = innerButton(`card-flow ${kind}`, 'chart', title, () => onFlow(session.id));
  const chart = el('span', 'card-flow-chart');
  // All chart text is escaped by flowSvg. Cards are rebuilt on every status event, so the
  // flowing dots take their phase from the clock.
  const live = !session.exited && isWorking(session.state?.status);
  chart.innerHTML = flowSvg(link, { mini: true, project: kind === 'project', live, phase: Date.now() });
  const caption = el('span', 'card-flow-caption');
  const cap = chartCaption(kind, link);
  caption.append(el('strong', '', cap.title), el('span', '', cap.line));
  button.append(chart, caption);
  return button;
}

const CONFETTI_PIECES = 12;

/**
 * A one-time confetti burst (shapes and colours in style.css). Cards are rebuilt on every event,
 * so the burst starts `age` ms in: a rebuilt card carries on with it instead of replaying it.
 */
function confetti(age) {
  const burst = el('div', 'confetti');
  burst.setAttribute('aria-hidden', 'true');
  burst.style.setProperty('--age', `-${Math.max(0, age)}ms`);
  for (let i = 0; i < CONFETTI_PIECES; i++) burst.append(el('i'));
  return burst;
}

/** A paused card has no live state to describe, so it says what you can do with it. */
const PAUSED_SUMMARY = { verb: 'Paused.', text: 'Resume it to pick up the conversation.' };

/**
 * Buttons a card offers, by case. Add a case by adding an entry: `when(session)` decides if the
 * card shows it, `run(actions, session)` does it.
 */
const CARD_ACTIONS = [
  { id: 'resume', label: '↻ Resume', title: 'Start this conversation again', when: (s) => s.resumable, run: (a, s) => a.resume?.(s) },
  { id: 'graph', label: 'Draw project graph', title: 'Ask this bot to draw the graph of its project’s main parts', when: (s) => !s.charts?.project && atPrompt(s.state, s.exited), run: (a, s) => a.drawGraph?.(s) },
  { id: 'forget', label: 'Forget', title: 'Remove this card (the conversation stays in Claude history)', when: (s) => s.paused, run: (a, s) => a.forget?.(s) },
];

/** The CARD_ACTIONS a session's card offers, in order. */
export const actionsFor = (session) => CARD_ACTIONS.filter((a) => a.when(session ?? {}));

/** Make a card open its session on click, Enter or Space. */
function opensOnClick(node, session, onOpen) {
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', `Open ${session.name}`);
  node.addEventListener('click', () => onOpen(session.id));
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(session.id);
    }
  });
}

/**
 * One session's card. It adapts to the case: a paused session (`session.paused`: saved, no
 * terminal) doesn't open on click, and says so; CARD_ACTIONS adds Resume and Forget where they fit.
 */
function card(session, actions) {
  const { state } = session;
  const lane = laneOf(state, session.exited);
  const node = el('article', `card lane-${lane.id}${session.paused ? ' paused' : ''}`);
  node.dataset.id = session.id;
  if (!session.paused && actions.open) opensOnClick(node, session, actions.open);

  const head = el('header', 'card-head');
  const bot = el('div', 'card-bot');
  bot.innerHTML = botMarkup(lane.id, hueFor(session.cwd)); // constant shapes only, no user text
  const title = el('div', 'card-title');
  const pill = el('span', 'pill');
  pill.append(el('span', '', session.paused ? 'Paused' : lane.pill), since(state));
  title.append(el('h3', '', session.name), el('span', 'card-path', session.cwd.replace(/^\/Users\/[^/]+/, '~')), pill);
  head.append(bot, title);
  node.append(head);
  if (session.chart && actions.flow) node.append(miniFlow(session, actions.flow));

  const summary = session.paused ? PAUSED_SUMMARY : summaryOf(state, lane);
  const body = el('p', 'card-summary');
  if (summary) body.append(el('span', 'card-verb', summary.verb), document.createTextNode(` ${summary.text}`));
  else body.append(el('span', 'card-verb', 'Starting up…'));
  node.append(body);

  if (state.tasks?.total) {
    const { done, total } = state.tasks;
    const progress = el('div', 'progress');
    const bar = el('span', 'progress-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(total));
    bar.setAttribute('aria-valuenow', String(done));
    const fill = el('i');
    fill.style.width = `${(done / total) * 100}%`;
    bar.append(fill);
    progress.append(bar, el('span', 'progress-label', `${done} of ${total} tasks`));
    node.append(progress);
  }

  const foot = el('footer', 'card-foot');
  if (typeof state.contextPct === 'number') foot.append(ring(state.contextPct));
  if (state.tokenHistory?.length) foot.append(spark(state.tokenHistory));
  if (state.model) foot.append(el('span', 'card-model', state.model));
  if (foot.childElementCount) node.append(foot);

  const offered = actionsFor(session);
  if (offered.length) {
    const row = el('div', 'card-actions');
    row.append(...offered.map((a) => {
      const button = innerButton(`card-action card-${a.id}`, a.id, a.title, () => a.run(actions, session));
      button.textContent = a.label;
      return button;
    }));
    node.append(row);
  }
  const now = Date.now();
  if (justFinished(state, now, session.exited)) node.append(confetti(now - state.statusSince));
  return node;
}

/** The focused element under root (or null), and the data-<key> of its closest ancestor having one. */
function focusOf(root, key) {
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  return { id: active?.closest(`[data-${key}]`)?.dataset[key] ?? null, active };
}

/**
 * One grid of cards, in the order given (see filterByLane). Keeps keyboard focus on the same card
 * (or the same button in it) across re-renders.
 * `actions`: { open(id), flow(id) for the chart's full view, resume(session), forget(session) };
 * a card only offers what is given and fits its case.
 */
export function renderCards(container, sessions, actions) {
  const { id: focusedId, active } = focusOf(container, 'id');
  const inner = active?.dataset.focus;
  container.replaceChildren(...sessions.map((s) => card(s, actions)));
  if (focusedId) {
    const cardEl = container.querySelector(`[data-id="${CSS.escape(focusedId)}"]`);
    (inner ? cardEl?.querySelector(`[data-focus="${CSS.escape(inner)}"]`) ?? cardEl : cardEl)?.focus();
  }
  tickDurations(container);
}

/** One filter tile: a bot, a count and a label; pressed while its filter is on. */
function filterTile({ id, label, n, on, pose, title, onClick }) {
  const tile = el('button', `stat lane-${id}${n ? '' : ' zero'}`);
  tile.type = 'button';
  tile.dataset.lane = id;
  tile.disabled = !n;
  tile.setAttribute('aria-pressed', String(on));
  tile.title = title;
  tile.addEventListener('click', onClick);
  const face = el('div', 'stat-bot');
  face.innerHTML = botMarkup(pose, 250);
  const text = el('div', 'stat-text');
  text.append(el('strong', '', String(n)), el('span', '', label));
  tile.append(face, text);
  return tile;
}

/**
 * Header stats: an "All" tile, one tile per lane, a stacked bar of the same split, and total
 * tokens. The tiles set the grid's filter: onFilter(laneId) to show only that lane, onFilter(null)
 * for all (the All tile, or the pressed lane tile again). `filter` is the lane shown alone, or null.
 */
export function renderSummary(container, sessions, filter = null, onFilter = () => {}) {
  const counts = new Map(groupByLane(sessions).map((g) => [g.lane.id, g.items.length]));
  const total = sessions.length;
  const { id: focusedLane } = focusOf(container, 'lane');
  const tiles = el('div', 'stat-tiles');
  const bar = el('div', 'stack-bar');
  tiles.append(filterTile({
    id: 'all', label: 'All bots', n: total, on: filter === null, pose: 'done', title: 'Show all bots', onClick: () => onFilter(null),
  }));
  for (const lane of LANES) {
    const n = counts.get(lane.id);
    const on = filter === lane.id;
    tiles.append(filterTile({
      id: lane.id, label: lane.label, n, on, pose: lane.id,
      title: on ? 'Show all bots' : `Show only ${lane.label}`,
      onClick: () => onFilter(on ? null : lane.id),
    }));
    if (n) {
      const seg = el('i', `lane-${lane.id}`);
      seg.style.flexGrow = String(n);
      seg.title = `${lane.label}: ${n}`;
      bar.append(seg);
    }
  }
  const tokens = el('div', 'stat stat-tokens');
  const tokenText = el('div', 'stat-text');
  tokenText.append(el('strong', '', compact(sessions.reduce((sum, s) => sum + tokensOf(s.state), 0))), el('span', '', 'tokens used by the crew'));
  tokens.append(tokenText);
  tiles.append(tokens);
  container.replaceChildren(tiles, bar);
  container.hidden = total === 0;
  if (focusedLane) container.querySelector(`[data-lane="${CSS.escape(focusedLane)}"]`)?.focus();
}

/** One dot per session in the 1:1 view, to jump straight to another session. */
export function renderSwitcher(container, sessions, activeId, onOpen) {
  container.replaceChildren(...sessions.map((s) => {
    const lane = laneOf(s.state, s.exited);
    const b = el('button', `switch lane-${lane.id}${s.id === activeId ? ' active' : ''}`);
    b.type = 'button';
    b.title = `${s.name}: ${lane.pill}`;
    b.append(el('i'), el('span', '', s.name));
    b.addEventListener('click', () => onOpen(s.id));
    return b;
  }));
}
