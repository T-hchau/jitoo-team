// The left sidebar: filter chips, one compact card per bot grouped by folder, and "Start another bot".
// Browser only; the choices it makes (grouping, order, filters) are in layout.js and overview.js.
import { compact } from './widgets.js';
import { WRAP_UP_PCT, botMarkup, hueFor } from './bot.js';
import { LANES, PAUSED_SUMMARY, actionsFor, groupByLane, justFinished, laneOf, sparkPoints, summaryOf, tokensOf } from './overview.js';
import { groupByFolder, listSignature, startableFolders } from './layout.js';
import { el, svg, since, tickDurations, innerButton, opensOnClick, focusOf, restoreFocus, shortPath } from './dom.js';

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

const CONFETTI_PIECES = 12;

/**
 * A one-time confetti burst (shapes and colours in style.css). Cards are rebuilt on events, so
 * the burst starts `age` ms in: a rebuilt card carries on with it instead of replaying it.
 */
function confetti(age) {
  const burst = el('div', 'confetti');
  burst.setAttribute('aria-hidden', 'true');
  burst.style.setProperty('--age', `-${Math.max(0, age)}ms`);
  for (let i = 0; i < CONFETTI_PIECES; i++) burst.append(el('i'));
  return burst;
}

/** The action buttons a bot offers (Resume, Draw project graph, Fix graph, Forget), as a row; null when none. */
export function actionRow(session, actions, className = 'card-actions') {
  const offered = actionsFor(session);
  if (!offered.length) return null;
  const row = el('div', className);
  row.append(...offered.map((a) => {
    const button = innerButton(`card-action card-${a.id}`, a.id, a.title, () => a.run(actions, session));
    button.textContent = a.label;
    return button;
  }));
  return row;
}

/**
 * One bot's compact card: everything the old card had except the chart (the chart is on the
 * dashboard). A paused session (saved, no terminal) doesn't open on click and offers Resume and Forget.
 */
function card(session, actions, selected) {
  const { state } = session;
  const lane = laneOf(state, session.exited);
  const node = el('article', `card lane-${lane.id}${session.paused ? ' paused' : ''}${selected ? ' selected' : ''}`);
  node.dataset.id = session.id;
  if (!session.paused && actions.open) opensOnClick(node, `Open ${session.name}`, () => actions.open(session.id));

  // Like the design: the bot on the left, everything else in one column beside it.
  const bot = el('div', 'card-bot');
  bot.innerHTML = botMarkup(lane.id, hueFor(session.cwd), state.contextPct); // constant shapes only, no user text
  const main = el('div', 'card-main');
  const top = el('div', 'card-top');
  const pill = el('span', 'pill');
  pill.append(el('span', '', session.paused ? 'Paused' : lane.pill), since(state.statusSince));
  top.append(el('h3', '', session.name), pill);
  if (state.model) top.append(el('span', 'card-model', state.model));
  main.append(top, el('span', 'card-path', shortPath(session.cwd)));

  const summary = session.paused ? PAUSED_SUMMARY : summaryOf(state, lane);
  const body = el('p', 'card-summary');
  if (summary) body.append(el('span', 'card-verb', summary.verb), document.createTextNode(` ${summary.text}`));
  else body.append(el('span', 'card-verb', 'Starting up…'));
  main.append(body);

  const foot = el('footer', 'card-foot');
  if (typeof state.contextPct === 'number') foot.append(ring(state.contextPct));
  if (state.contextPct >= WRAP_UP_PCT && !session.exited && !session.paused) {
    const note = el('span', 'wrap-up', 'Grown into a tree: time to wrap up');
    note.title = 'The context is big. Finish this step, write a handoff and start a fresh chat.';
    foot.append(note);
  }
  if (state.tokenHistory?.length) foot.append(spark(state.tokenHistory));
  if (state.tasks?.total) {
    const { done, total } = state.tasks;
    const progress = el('span', 'progress');
    const bar = el('span', 'progress-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(total));
    bar.setAttribute('aria-valuenow', String(done));
    const fill = el('i');
    fill.style.width = `${(done / total) * 100}%`;
    bar.append(fill);
    progress.append(bar, el('span', 'progress-label', `${done}/${total} tasks`));
    foot.append(progress);
  }
  if (foot.childElementCount) main.append(foot);

  const row = actionRow(session, actions);
  if (row) main.append(row);
  node.append(bot, main);
  const now = Date.now();
  if (justFinished(state, now, session.exited)) node.append(confetti(now - state.statusSince));
  return node;
}

/**
 * The bot cards in `sessions` (already filtered and sorted by lane), grouped by folder with the
 * Off duty bots last. Keeps keyboard focus on the same card (or the same button in it), and skips
 * the rebuild when nothing it draws has changed.
 * `actions`: { open(id), resume(session), drawGraph(session), forget(session) }.
 */
export function renderCards(container, sessions, actions, selectedId = null, filter = null) {
  const signature = listSignature(sessions, selectedId, filter);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  const { id: focusedId, active } = focusOf(container, 'id');
  const inner = active?.dataset.focus;
  const { groups, off } = groupByFolder(sessions);
  const parts = groups.map((g) => {
    const section = el('section', 'group');
    const head = el('h2', 'group-head', g.name);
    head.title = shortPath(g.cwd);
    head.append(el('span', 'group-count', String(g.items.length)));
    section.append(head, ...g.items.map((s) => card(s, actions, s.id === selectedId)));
    return section;
  });
  if (off.length) {
    const section = el('section', 'group off-duty');
    const head = el('h2', 'group-head', 'Off duty');
    head.append(el('span', 'group-count', String(off.length)));
    section.append(head, ...off.map((s) => card(s, actions, s.id === selectedId)));
    parts.push(section);
  }
  container.replaceChildren(...parts);
  restoreFocus(container, focusedId, inner);
  tickDurations(container);
}

/** One filter tile: a bot head, a count and a label; pressed while its filter is on. */
function chip({ id, label, n, on, pose, title, onClick }) {
  const button = el('button', `chip lane-${id}${n ? '' : ' zero'}`);
  button.type = 'button';
  button.dataset.lane = id;
  button.disabled = !n && !on;
  button.setAttribute('aria-pressed', String(on));
  button.title = title;
  button.addEventListener('click', onClick);
  const face = el('span', 'chip-bot');
  face.innerHTML = botMarkup(pose, 250); // constant shapes only, no user text
  const text = el('span', 'chip-text');
  text.append(el('strong', '', String(n)), el('span', '', label));
  button.append(face, text);
  return button;
}

/**
 * The filter chips: All, then one per lane, plus the crew's token total. They set the filter
 * for both the sidebar and the dashboard: onFilter(laneId) to show only that lane, onFilter(null)
 * for all (the All chip, or the pressed chip again). `filter` is the lane shown alone, or null.
 */
export function renderFilters(container, sessions, filter = null, onFilter = () => {}) {
  const counts = new Map(groupByLane(sessions).map((g) => [g.lane.id, g.items.length]));
  const tokens = sessions.reduce((sum, s) => sum + tokensOf(s.state), 0);
  // Same filter, counts and tokens as last time: keep the chips (rebuilding restarts their bot art).
  const signature = [filter, sessions.length, tokens, ...LANES.map((l) => counts.get(l.id))].join('|');
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  const { id: focusedLane } = focusOf(container, 'lane');
  const chips = [chip({ id: 'all', label: 'All bots', n: sessions.length, on: filter === null, pose: 'done', title: 'Show all bots', onClick: () => onFilter(null) })];
  for (const lane of LANES) {
    const on = filter === lane.id;
    chips.push(chip({
      id: lane.id, label: lane.label, n: counts.get(lane.id), on, pose: lane.id,
      title: on ? 'Show all bots' : `Show only ${lane.label}`, onClick: () => onFilter(on ? null : lane.id),
    }));
  }
  const total = el('span', 'chip-tokens', `${compact(tokens)} tokens`);
  total.title = 'Tokens used by the whole crew';
  container.replaceChildren(...chips, total);
  container.hidden = sessions.length === 0;
  if (focusedLane) container.querySelector(`[data-lane="${CSS.escape(focusedLane)}"]`)?.focus();
}

/**
 * "Start another bot": the recent folders with no bot in them, each with a Start button.
 * `recent` is the server's [{ cwd, lastUsed }]; `running` the folders that have a bot.
 */
export function renderStart(container, recent, running, { onStart, onBrowse }) {
  const folders = startableFolders(recent, running);
  const head = el('h2', 'group-head', 'Start another bot');
  const browse = el('button', 'btn ghost start-browse', 'Browse…');
  browse.type = 'button';
  browse.addEventListener('click', onBrowse);
  head.append(browse);
  const rows = folders.map((p) => {
    const row = el('div', 'start-row');
    const name = el('span', 'start-name', p.cwd.split('/').filter(Boolean).pop() ?? p.cwd);
    name.title = p.cwd;
    const start = el('button', 'btn start-go', 'Start');
    start.type = 'button';
    start.addEventListener('click', () => onStart(p.cwd));
    row.append(name, el('span', 'start-path', shortPath(p.cwd)), start);
    return row;
  });
  container.replaceChildren(head, ...rows);
}
