// The main area's dashboard: a chart tile per bot, or with one bot its feature flow and project
// graph side by side with its recent actions and files touched. Also the bot view's chart pane.
// Browser only. A chart is redrawn only when its key (layout.js chartKey) changes, so a busy
// terminal never makes the charts work.
import { chartCaption, flowSvg, isWorking, miniMap, neighborhood, paneFit } from './flow.js';
import { laneOf, summaryOf } from './overview.js';
import { chartKey, countsText, filesList, gridShape, kindsOf, lastActions, stepOf } from './layout.js';
import { el, svg, since, tickDurations, innerButton, opensOnClick, focusOf, restoreFocus, shortPath } from './dom.js';
import { actionRow } from './sidebar.js';

const KIND_NAME = { feature: 'Feature', project: 'Project' };

/** The chart caption: "Feature: Left sidebar · step 3 of 6", or "Project · last on: Cards". */
export function captionText(kind, link) {
  const { title, line } = chartCaption(kind, link);
  const step = stepOf(link);
  const head = kind === 'feature' ? `${KIND_NAME[kind]}: ${title}` : title;
  return step ? `${head} · step ${step.n} of ${step.total}` : `${head} · ${line}`;
}

/**
 * Draw `link` into `holder` as a full chart, unless the same drawing is already there. Chart text
 * is escaped by flowSvg. Returns true when it redrew.
 * `fit` ({ vertical, scale, compact }, from paneFit) draws the compact pane version at that scale; a chart bigger
 * than its pane scrolls, and keeps its scroll while the same pane redraws.
 */
export function drawChart(holder, kind, link, live, fit = null, interactive = false) {
  const key = chartKey(kind, link, live, fit?.vertical) + (fit ? `|${fit.scale.toFixed(2)}${fit.compact ? 'c' : ''}` : '');
  if (holder.dataset.key === key) return false;
  holder.dataset.key = key;
  // In a tile the boxes are not interactive (a click opens the full view), so they leave the tab order.
  const svg = link ? flowSvg(link, { project: kind === 'project', live, vertical: !!fit?.vertical, compact: fit?.compact ?? false }) : '';
  const [left, top] = [holder.scrollLeft, holder.scrollTop];
  holder.innerHTML = interactive ? svg : svg.replaceAll(' tabindex="0" role="button"', '');
  const chart = holder.firstElementChild;
  if (fit && chart) {
    chart.style.width = `${chart.getAttribute('width') * fit.scale}px`;
    chart.style.height = `${chart.getAttribute('height') * fit.scale}px`;
    [holder.scrollLeft, holder.scrollTop] = [left, top];
    showActive(holder);
  }
  return true;
}

/** Scroll a pane just enough to bring the lit step into view. */
function showActive(holder) {
  const node = holder.querySelector('.flow-node.active');
  if (!node) return;
  const [box, view] = [node.getBoundingClientRect(), holder.getBoundingClientRect()];
  const pad = 12;
  holder.scrollLeft += Math.min(0, box.left - view.left - pad) || Math.max(0, box.right - view.right + pad);
  holder.scrollTop += Math.min(0, box.top - view.top - pad) || Math.max(0, box.bottom - view.bottom + pad);
}

const liveOf = (session) => !session.exited && isWorking(session.state?.status);

/** The "last actions" list: newest first, each with how long ago. `n` of them; text via textContent. */
export function renderLog(list, recent, n) {
  const rows = lastActions(recent, n);
  list.replaceChildren(...rows.map((r) => {
    const li = el('li');
    const ago = since(r.at);
    ago.classList.add('ago');
    li.append(ago, el('span', 'log-text', r.text));
    return li;
  }));
  if (!rows.length) list.append(el('li', 'log-empty', 'Nothing yet'));
}

/** A chart as a button that opens the full view (the click does not open the bot). It reads its bot and chart kind from data-target and data-kind when clicked. */
function chartButton(onFlow) {
  const button = innerButton('tile-chart', 'chart', 'Open this chart full size, with zoom', () => onFlow(button.dataset.target, button.dataset.kind));
  return button;
}

/** The chart placeholder for a bot with no chart yet, with the Draw project graph action when offered. */
function noChart(session, actions) {
  const box = el('div', 'tile-nochart');
  box.append(el('p', '', 'No chart yet. The bot draws one as it works.'));
  const row = actionRow(session, actions, 'tile-actions');
  if (row) box.append(row);
  return box;
}

/** One bot's tile: its name, caption, the lit step zoomed in, then a map of the whole chart and its last actions. */
function makeTile(session, actions) {
  const node = el('article', 'tile');
  node.dataset.id = session.id;
  const title = el('header', 'tile-head');
  const caption = el('p', 'tile-caption');
  const holder = el('div', 'tile-body');
  const map = el('div', 'tile-map');
  const log = el('ol', 'tile-log');
  const foot = el('div', 'tile-foot');
  foot.append(map, log);
  node.append(title, caption, holder, foot);
  node.parts = { title, caption, holder, map, log };
  return node;
}

/** A down arrow with what crosses it, between the rows of a zoomed tile. */
function arrowRow(role) {
  const row = el('div', 'focus-arrow');
  const icon = svg('svg', { width: 10, height: 16, viewBox: '0 0 10 16', 'aria-hidden': 'true' });
  icon.append(svg('path', { d: 'M5 0V12M1 9L5 15L9 9' }));
  row.append(icon);
  if (role) row.append(el('span', '', role));
  return row;
}

/** A row of neighbour steps (feeders or next steps), with "+N more"; null when there are none. */
function neighbourRow(side) {
  if (!side.items.length) return null;
  const row = el('div', 'focus-row');
  for (const item of side.items) row.append(el('span', `focus-near${item.visited ? ' visited' : ''}`, item.label));
  if (side.more) row.append(el('span', 'focus-more', `+${side.more} more`));
  return row;
}

/**
 * Draw the tile's zoomed view into `button`: what feeds the lit step, the step itself big, what
 * comes next. And the whole chart as a tiny map into `map`. Text goes in as text. Redraws only
 * when the chart's key changes; returns whether it did.
 */
export function drawFocus(button, map, kind, link, live) {
  const key = `focus|${chartKey(kind, link, live)}`;
  if (button.dataset.key === key) return false;
  button.dataset.key = key;
  const near = neighborhood(link);
  const step = el('div', `focus-step${near.waiting ? ' waiting' : ''}${live ? ' live' : ''}`);
  const sub = kind === 'feature' ? (near.waiting ? 'Not started yet' : stepText(link)) : near.current.about;
  step.append(el('strong', '', near.current.label));
  if (sub) step.append(el('span', '', sub));
  const prev = neighbourRow(near.prev);
  const next = neighbourRow(near.next);
  const parts = [prev, prev && arrowRow(near.inRole), step, next && arrowRow(near.outRole), next].filter(Boolean);
  const box = el('div', 'tile-focus');
  box.append(...parts);
  button.replaceChildren(box);
  map.innerHTML = miniMap(link); // numbers and fixed classes only
  return true;
}

const stepText = (link) => {
  const step = stepOf(link);
  return step ? `Step ${step.n} of ${step.total}` : '';
};

function fillTile(node, session, actions) {
  const { title, caption, holder, map, log } = node.parts;
  const { state } = session;
  const lane = laneOf(state, session.exited);
  node.className = `tile lane-${lane.id}${session.paused ? ' paused' : ''}`;
  if (!session.paused && actions.open && !node.opens) {
    node.opens = true;
    opensOnClick(node, `Open ${session.name}`, () => actions.open(node.dataset.id));
  }

  // The same name and colour as the bot's card in the sidebar, so the two read as one bot.
  const state_ = el('span', 'tile-state');
  state_.append(el('span', '', (session.paused ? 'Paused' : lane.pill).toLowerCase()), since(state.statusSince));
  title.replaceChildren(el('i', 'tile-dot'), el('h3', '', session.name), el('span', 'tile-path', shortPath(session.cwd)), state_);

  const { kind, link } = session.chart ?? {};
  caption.replaceChildren(...(link ? [el('strong', '', captionText(kind, link))] : [el('span', 'muted', summaryOf(state, lane)?.text ?? 'No chart yet')]));

  if (link) {
    let button = holder.querySelector('.tile-chart');
    if (!button) holder.replaceChildren((button = chartButton(actions.flow)));
    button.dataset.target = session.id;
    button.dataset.kind = kind;
    drawFocus(button, map, kind, link, liveOf(session));
  } else {
    holder.replaceChildren(noChart(session, actions));
    map.replaceChildren();
  }
  renderLog(log, state.recent, 2);
}

/**
 * The grid of tiles for `sessions` (filtered, most urgent first). Tiles are kept between calls,
 * so a bot whose chart hasn't changed costs a few text updates and no redraw.
 */
export function renderTiles(container, sessions, actions) {
  const { id: focusedId, active } = focusOf(container, 'id');
  const inner = active?.dataset.focus;
  const old = new Map([...container.children].map((n) => [n.dataset.id, n]));
  const nodes = sessions.map((s) => {
    const node = old.get(s.id) ?? makeTile(s, actions);
    fillTile(node, s, actions);
    return node;
  });
  const { cols, rows, scroll } = gridShape(sessions.length);
  container.style.setProperty('--cols', String(cols));
  container.style.setProperty('--rows', String(rows));
  container.classList.toggle('scrolls', scroll);
  const same = nodes.length === container.children.length && nodes.every((n, i) => container.children[i] === n);
  if (!same) container.replaceChildren(...nodes);
  restoreFocus(container, focusedId, inner);
  tickDurations(container);
}

/** One of the one-bot dashboard's chart panels, kept between calls. */
function makePanel(kind, actions) {
  const panel = el('section', `one-panel ${kind}`);
  const caption = el('p', 'tile-caption');
  const holder = chartButton(actions.flow);
  holder.dataset.kind = kind;
  panel.append(caption, holder);
  panel.parts = { caption, holder };
  return panel;
}

/** The "Files touched" list: most edited first, with the project part and counts. */
export function renderFiles(list, session, project) {
  const rows = filesList(session.state?.files, project, session.cwd).slice(0, 30);
  list.replaceChildren(...rows.map((f) => {
    const li = el('li');
    li.title = f.path;
    li.append(el('span', 'file-name', f.rel));
    if (f.part) li.append(el('span', 'file-part', f.part));
    li.append(el('span', 'file-counts', countsText(f)));
    return li;
  }));
  if (!rows.length) list.append(el('li', 'log-empty', 'No files yet'));
}

/**
 * The layout for exactly one bot: its feature flow and project graph side by side (one chart
 * takes the full width), then Recent actions and Files touched. Chart panels persist in
 * `container`, so they too redraw only when their key changes.
 */
export function renderOne(container, session, actions) {
  let charts = container.querySelector('.one-charts');
  if (!charts) {
    charts = el('div', 'one-charts');
    const bottom = el('div', 'one-bottom');
    const recent = el('section', 'one-list');
    recent.append(el('h3', '', 'Recent actions'), el('ol', 'tile-log'));
    const files = el('section', 'one-list');
    files.append(el('h3', '', 'Files touched'), el('ul', 'files-list'));
    bottom.append(recent, files);
    container.replaceChildren(charts, bottom);
  }
  const kinds = kindsOf(session.charts);
  const panels = new Map([...charts.children].map((p) => [p.classList[1], p]));
  for (const kind of kinds) {
    const panel = panels.get(kind) ?? makePanel(kind, actions);
    const { caption, holder } = panel.parts;
    holder.dataset.target = session.id;
    const link = session.charts[kind];
    caption.replaceChildren(el('strong', '', captionText(kind, link)));
    drawChart(holder, kind, link, liveOf(session));
    panels.set(kind, panel);
  }
  const wanted = kinds.map((k) => panels.get(k));
  if (wanted.length !== charts.children.length || wanted.some((p, i) => charts.children[i] !== p)) charts.replaceChildren(...wanted);
  charts.dataset.count = String(kinds.length);
  if (!kinds.length) charts.replaceChildren(noChart(session, actions));
  renderLog(container.querySelector('.one-bottom ol'), session.state?.recent, 5);
  renderFiles(container.querySelector('.one-bottom ul'), session, session.project);
  tickDurations(container);
}

/**
 * The bot view's chart pane: caption and the chart `kind` (null: none to show). The chart runs
 * in `direction` ('down': a tall drawing, 'across': a wide one, 'auto': whichever fits the pane's shape best). `full`: the chart has the whole
 * area, at `zoom` times the size that fits it; `reserve` ({ left, top }) keeps room beside or above it for notes,
 * on the left of a tall drawing and on top of a wide one. `els`: { caption, holder }. Redraws only
 * when the chart's key changes, and returns whether it did.
 */
export function renderChartPane(els, session, kind, { fitAll = false, full = false, zoom = 1, direction = 'auto', reserve = null } = {}) {
  const link = kind ? session.charts?.[kind] : null;
  els.caption.textContent = link ? captionText(kind, link) : 'No chart yet';
  els.holder.dataset.kind = kind ?? '';
  Object.assign(els.holder.style, { marginLeft: '', marginTop: '' }); // measured whole, then given its notes room
  const { clientWidth: w, clientHeight: h } = els.holder;
  const fit = link && w > 0 && h > 0 ? paneFit(link.flow, w - 16, h - 16, { fitAll, full, direction, reserve, project: kind === 'project' }) : { vertical: false, scale: 1 };
  if (full) fit.scale *= zoom; // zoomed past the fit, the holder scrolls
  els.holder.dataset.tall = String(!!fit.tall);
  if (reserve) Object.assign(els.holder.style, fit.tall ? { marginLeft: `${reserve.left}px` } : { marginTop: `${reserve.top}px` });
  return drawChart(els.holder, kind, link ?? null, liveOf(session), fit, true);
}
