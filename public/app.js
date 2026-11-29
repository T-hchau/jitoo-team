// Page entry: one WebSocket for all sessions, a form to start them, the overview of session cards,
// and the 1:1 view that shows one session's terminal full screen.
import { Pane } from './pane.js';
import { ACCOUNT_WIDGETS, renderWidgets } from './widgets.js';
import { filterByLane, pausedSession, renderCards, renderSummary, renderSwitcher, tickDurations } from './overview.js';
import { setupZoom, termFontSize } from './zoom.js';
import { pickFolder } from './folder-picker.js';
import { botMarkup } from './bot.js';
import { CHART_ZOOM, chartCaption, edgeRole, chartFor, chartTabs, clampChartZoom, designNotes, flowSvg, isWorking, linkFlow, linkProject, nodeCard, stepChartZoom } from './flow.js';

const overviewEl = document.getElementById('overview');
const focusEl = document.getElementById('focus');
const cardsEl = document.getElementById('cards');
const summaryEl = document.getElementById('summary');
const switcherEl = document.getElementById('switcher');
const termsEl = document.getElementById('terms');
const backBtn = document.getElementById('back');
const statusEl = document.getElementById('server-status');
const form = document.getElementById('new-session');
const cwdInput = document.getElementById('cwd');
const formError = document.getElementById('form-error');
const accountEl = document.getElementById('account');
const resumeInput = document.getElementById('resume-id');
const historyEl = document.getElementById('history');
const historyToggle = document.getElementById('history-toggle');
const browseBtn = document.getElementById('browse');
const recentList = document.getElementById('recent-projects');
const attentionBtn = document.getElementById('attention');
const flowView = document.getElementById('flow-view');
const flowViewTitle = document.getElementById('flow-view-title');
const flowViewSub = document.getElementById('flow-view-sub');
const flowViewChart = document.getElementById('flow-view-chart');
const flowViewTabs = document.getElementById('flow-view-tabs');
const flowZoomLevel = document.getElementById('flow-zoom-level');
const flowViewNotes = document.getElementById('flow-view-notes');
const flowCard = document.getElementById('flow-card');
const flowRoles = document.getElementById('flow-roles');

const panes = new Map();
let socket;
let termFont = termFontSize(1);
/** Charts per session folder, as sent by the server: { list: feature charts, project: graph|null }. */
const flowsByCwd = new Map();
/** Id of the session whose chart is open full size, or null, and the tab shown ('feature'|'project'). */
let flowViewId = null;
let flowViewKind = null;
/** Zoom of the full view: 1 fits the whole chart (see CHART_ZOOM). */
let flowZoom = 1;
/** The node whose card shows in the full view, and whether a click pinned it there. */
let cardId = null;
let cardPinned = false;

const conn = {
  send(msg) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  },
};

/** Id of the session shown 1:1, or null while the overview is shown. */
let openId = null;

/** A session's charts: `charts` has each kind it has, `chart` is the one its card shows. */
function chartsOf(p) {
  const touched = p.state?.touchedFiles;
  const { list, project } = flowsByCwd.get(p.cwd) ?? {};
  const feature = linkFlow(touched, list);
  const charts = { feature, project: linkProject(touched, project, feature) };
  return { charts, chart: chartFor(p.exited ? 'stopped' : p.state?.status, charts.feature, charts.project) };
}

/** Saved sessions with no terminal (from an earlier run), as the server last sent them. */
let pausedList = [];

/** Every bot for the overview: running and ended panes, then paused ones. */
const sessions = () => [
  ...[...panes.values()].map((p) => ({
    id: p.id, name: p.name, cwd: p.cwd, state: p.state, exited: !!p.exited,
    resumable: !!p.exited && !!p.state?.claudeSessionId, ...chartsOf(p),
  })),
  ...pausedList.map(pausedSession).map((s) => ({ ...s, ...chartsOf(s) })),
];
/** Sessions with a terminal, for the 1:1 switcher. */
const openable = (list) => list.filter((s) => !s.paused);

/** What a card's buttons do. */
const cardActions = {
  open: (id) => openSession(id),
  flow: (id) => openFlow(id),
  resume: (s) => resumePane(s),
  drawGraph: (s) => conn.send({ type: 'draw-graph', id: s.id }),
  forget: (s) => fetch(`/api/dormant?id=${encodeURIComponent(s.id)}`, { method: 'DELETE' }),
};

/** Lane id the grid is filtered to (a summary tile is pressed), or null to show every bot. */
let laneFilter = null;
function setLaneFilter(id) {
  laneFilter = id;
  render();
}

/** Redraw everything derived from session state: cards, stats, switcher, attention. */
function render() {
  const list = sessions();
  const view = filterByLane(list, laneFilter);
  laneFilter = view.filter; // clears itself once that lane empties
  renderSummary(summaryEl, list, laneFilter, setLaneFilter);
  renderCards(cardsEl, view.items, cardActions);
  renderFlowView(list);
  renderSwitcher(switcherEl, openable(list), openId, openSession);
  cardsEl.hidden = list.length === 0; // the napping bot says it better than an empty grid
  overviewEl.classList.toggle('empty', list.length === 0);
  syncAttention();
}

/** Show one session full screen. Every terminal stays mounted so output keeps streaming. */
function openSession(id) {
  const pane = panes.get(id);
  if (!pane) return;
  openId = id;
  history.replaceState(null, '', `#session=${encodeURIComponent(id)}`);
  for (const p of panes.values()) p.setActive(p === pane);
  overviewEl.hidden = true;
  focusEl.hidden = false;
  renderSwitcher(switcherEl, openable(sessions()), openId, openSession);
  pane.reveal();
}

function showOverview() {
  const was = openId;
  openId = null;
  for (const p of panes.values()) p.setActive(false); // the overview sets no terminal sizes
  history.replaceState(null, '', location.pathname);
  focusEl.hidden = true;
  overviewEl.hidden = false;
  if (was) cardsEl.querySelector(`[data-id="${CSS.escape(was)}"]`)?.focus();
}

/** Open a bot's chart full size, on the tab its card shows; it follows the bot live until closed. */
function openFlow(id) {
  const list = sessions();
  flowViewId = id;
  flowViewKind = list.find((s) => s.id === id)?.chart?.kind ?? null;
  flowZoom = 1; // every chart opens fitted
  renderFlowView(list);
  if (flowViewId && !flowView.open) flowView.showModal();
  zoomFlow(() => {}); // size it now that it is shown, and sync the zoom controls
}

/**
 * Change the full view's zoom or chart (`update`) while keeping the point under `anchor`
 * (pointer coordinates; default the middle of the view) where it was. At 1 the chart fits the
 * view (CSS caps its size); zoomed, it is drawn wider than that and the view scrolls.
 */
function zoomFlow(update, anchor = null) {
  const box = flowViewChart;
  const rect = box.getBoundingClientRect();
  const ax = anchor ? anchor.x - rect.left : box.clientWidth / 2;
  const ay = anchor ? anchor.y - rect.top : box.clientHeight / 2;
  const fx = (box.scrollLeft + ax) / (box.scrollWidth || 1);
  const fy = (box.scrollTop + ay) / (box.scrollHeight || 1);
  update();
  const svg = box.querySelector('svg');
  if (svg) {
    const vb = svg.viewBox.baseVal;
    svg.classList.remove('zoomed');
    svg.style.width = '';
    // Fitted, the chart fills the view, growing up to FIT_GROW times its natural size.
    svg.style.maxWidth = `${vb.width * FIT_GROW}px`;
    svg.style.maxHeight = `${vb.height * FIT_GROW}px`;
    if (flowZoom > 1) {
      // The fitted drawing's width: the box is letterboxed to the chart's shape.
      const { width, height } = svg.getBoundingClientRect();
      const fitted = vb.height ? Math.min(width, (height * vb.width) / vb.height) : width;
      svg.classList.add('zoomed');
      svg.style.maxWidth = svg.style.maxHeight = 'none';
      svg.style.width = `${fitted * flowZoom}px`;
    }
  }
  box.scrollLeft = fx * box.scrollWidth - ax;
  box.scrollTop = fy * box.scrollHeight - ay;
  placeOverlay();
  flowZoomLevel.textContent = `${Math.round(flowZoom * 100)}%`;
  for (const b of flowView.querySelectorAll('[data-zoom]')) {
    b.disabled = b.dataset.zoom === 'in' ? flowZoom >= CHART_ZOOM.max : flowZoom <= 1;
  }
}

/** How far a small chart grows to fill the full view before it stops (it would just look blown up). */
const FIT_GROW = 2.5;

const ZOOM_ACTIONS = { in: (z) => stepChartZoom(z, 1), out: (z) => stepChartZoom(z, -1), fit: () => 1 };
const ZOOM_KEYS = { '+': 'in', '=': 'in', '-': 'out', '0': 'fit' };
const zoomBy = (action) => zoomFlow(() => { flowZoom = ZOOM_ACTIONS[action](flowZoom); });

function renderFlowView(list) {
  if (flowViewId === null) return;
  const session = list.find((s) => s.id === flowViewId);
  const tabs = chartTabs(session?.charts);
  if (!tabs.length) {
    flowView.close();
    return;
  }
  // The chosen tab holds while the view is open; it moves only if that chart disappears.
  if (!tabs.some((t) => t.kind === flowViewKind)) flowViewKind = tabs[0].kind;
  renderFlowTabs(tabs);
  const link = session.charts[flowViewKind];
  const { title, line } = chartCaption(flowViewKind, link);
  flowViewTitle.textContent = title;
  flowViewSub.textContent = `${session.name} · ${line}`;
  // Chart text is escaped by flowSvg. No phase: the markup only changes when the chart does.
  const project = flowViewKind === 'project';
  const markup = flowSvg(link, { project, live: !session.exited && isWorking(session.state?.status) });
  if (flowViewChart.dataset.markup !== markup) {
    // A live chart redraws as the bot moves on; the zoom and the spot you look at stay put.
    zoomFlow(() => {
      flowViewChart.innerHTML = markup;
      flowViewChart.dataset.markup = markup;
    });
  }
  const notes = project ? designNotes(link.flow) : null;
  flowViewNotes.hidden = !notes;
  if (notes) {
    flowViewNotes.textContent = notes.text;
    flowViewNotes.classList.toggle('clean', notes.clean);
  }
  showCard(cardId, cardPinned); // the box may have moved or changed
}

/**
 * What a lit line says about its role, seen from node `id`: what goes across it as the chart
 * says, else just which way it runs. A two-way line says both.
 */
function roleText(flow, id, from, to, both) {
  const said = [edgeRole(flow, [from, to]), both ? edgeRole(flow, [to, from]) : null].filter(Boolean);
  if (said.length) return said.join(' · ');
  if (both) return 'both ways';
  return from === id ? 'feeds' : 'takes from';
}

/**
 * Light up node `id` (null: none), its own lines and the nodes at their other ends; the rest of
 * the chart fades, so one part's links stand out in a busy graph. Each lit line gets a chip
 * with its role (placed by placeOverlay). Chip text goes in with textContent: bots write it.
 */
function lightUp(id, flow) {
  const svg = flowViewChart.querySelector('svg');
  for (const chip of flowRoles.querySelectorAll('.flow-role')) chip.remove();
  flowRoles.querySelector('svg g').replaceChildren();
  if (!svg) return;
  svg.classList.toggle('focusing', id !== null);
  for (const el of svg.querySelectorAll('.carded, .near')) el.classList.remove('carded', 'near');
  if (id === null) return;
  const ends = new Set([id]);
  for (const edge of svg.querySelectorAll('.flow-edge[data-from]')) {
    const { from, to } = edge.dataset;
    if (from !== id && to !== id) continue;
    edge.classList.add('near');
    ends.add(from).add(to);
    const chip = document.createElement('span');
    const hue = [...edge.classList].find((c) => c.startsWith('hue-'));
    chip.className = `flow-role${hue ? ` ${hue}` : ''}${edge.classList.contains('loop') ? ' loop' : ''}`;
    chip.textContent = roleText(flow, id, from, to, edge.hasAttribute('marker-start'));
    chip.edge = edge;
    flowRoles.append(chip);
  }
  for (const node of svg.querySelectorAll('.flow-node[data-id]')) {
    if (node.dataset.id === id) node.classList.add('carded');
    else if (ends.has(node.dataset.id)) node.classList.add('near');
  }
}

/**
 * Show node `id`'s card beside its box in the full view (null hides it). A pinned card stays
 * when the pointer leaves. Text goes in with textContent: it comes from files the bots write.
 */
function showCard(id, pinned = false) {
  const session = sessions().find((s) => s.id === flowViewId);
  const link = session?.charts?.[flowViewKind];
  const box = id && flowViewChart.querySelector(`.flow-node[data-id="${CSS.escape(id)}"]`);
  const card = box && nodeCard(link, id, session.cwd, { project: flowViewKind === 'project' });
  cardId = card ? id : null;
  cardPinned = Boolean(card) && pinned;
  lightUp(card ? id : null, link?.flow);
  flowCard.hidden = !card;
  if (!card) return;

  const head = document.createElement('header');
  const name = document.createElement('strong');
  name.textContent = card.label;
  const state = document.createElement('span');
  state.className = 'flow-card-state';
  state.textContent = card.state;
  head.append(name, state);
  const parts = [head];
  if (card.about) {
    const about = document.createElement('p');
    about.className = 'flow-card-about';
    about.textContent = card.about;
    parts.push(about);
  }
  for (const w of card.warnings) parts.push(Object.assign(document.createElement('p'), { className: 'flow-card-warn', textContent: w }));
  const links = [...card.from.map((l) => ({ ...l, way: 'from' })), ...card.to.map((l) => ({ ...l, way: 'to' }))];
  if (links.length) {
    const list = document.createElement('ul');
    list.className = 'flow-card-links';
    list.append(...links.map(({ label, role, way }) => {
      const li = document.createElement('li');
      const lead = document.createElement('span');
      lead.textContent = way === 'to' ? 'feeds →' : '← takes from';
      const other = document.createElement('strong');
      other.textContent = label;
      li.append(lead, other);
      if (role) li.append(Object.assign(document.createElement('em'), { textContent: role }));
      return li;
    }));
    parts.push(list);
  }
  const files = document.createElement('div');
  files.className = 'flow-card-files';
  for (const g of card.groups) {
    const dir = document.createElement('div');
    dir.className = 'flow-card-dir';
    dir.textContent = g.dir || './';
    const list = document.createElement('ul');
    list.append(...g.files.map((f) => Object.assign(document.createElement('li'), { textContent: f })));
    files.append(dir, list);
  }
  if (!card.groups.length) files.append(Object.assign(document.createElement('div'), { className: 'flow-card-dir', textContent: 'no files yet' }));
  parts.push(files);
  const foot = document.createElement('footer');
  foot.textContent = cardPinned ? 'Pinned · click elsewhere or Esc to close' : 'Click to pin';
  parts.push(foot);
  flowCard.replaceChildren(...parts);
  flowCard.className = `flow-card${card.hue === null ? '' : ` hue-${card.hue}`}${cardPinned ? ' pinned' : ''}`;
  placeOverlay();
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How far from its line a role chip may sit, nearest first (px). */
const CHIP_DISTANCES = [16, 30, 46, 64, 86, 112, 144];

/** Does rect `a` overlap rect `b` (grown by `pad` on every side)? */
const hits = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;

/** Points along every line of the chart, on screen, so chips can keep off them. */
function linePoints() {
  const points = [];
  for (const path of flowViewChart.querySelectorAll('.flow-edge')) {
    const len = path.getTotalLength();
    const ctm = path.getScreenCTM();
    for (let d = 0; d <= len; d += 6) points.push(path.getPointAtLength(d).matrixTransform(ctm));
  }
  return points;
}

/**
 * Where a w×h chip for a line through `mid` goes: the nearest spot above, below or beside the
 * line that covers no box, line, card or other chip; else the one covering the least.
 */
function chipSpot(mid, w, h, { boxes, points, taken, view }) {
  let best = null;
  for (const d of CHIP_DISTANCES) {
    for (const [x, y] of [[mid.x - w / 2, mid.y - d - h], [mid.x - w / 2, mid.y + d], [mid.x + d, mid.y - h / 2], [mid.x - d - w, mid.y - h / 2]]) {
      const rect = { left: x, top: y, right: x + w, bottom: y + h };
      if (rect.left < view.left || rect.right > view.right || rect.top < view.top || rect.bottom > view.bottom) continue;
      const cost = boxes.filter((b) => hits(rect, b, 6)).length * 100 + taken.filter((b) => hits(rect, b, 4)).length * 100
        + points.filter((p) => p.x > rect.left - 4 && p.x < rect.right + 4 && p.y > rect.top - 4 && p.y < rect.bottom + 4).length;
      if (cost === 0) return rect;
      if (!best || cost < best.cost) best = { ...rect, cost };
    }
  }
  return best;
}

/**
 * Put the card right under its box, or above it when there is more room there (it scrolls inside
 * if neither has room for all of it). Then each role chip goes just off the graph, near its line,
 * with an arrow from the chip to the line's middle.
 */
function placeOverlay() {
  const box = cardId && flowViewChart.querySelector('.flow-node.carded');
  if (!box) return; // redrawn: showCard places it again
  const body = flowView.querySelector('.flow-view-body').getBoundingClientRect();
  const view = flowViewChart.getBoundingClientRect();

  const r = box.getBoundingClientRect();
  const gap = 10;
  const below = body.bottom - gap - (r.bottom + gap);
  const above = r.top - gap - (body.top + gap);
  flowCard.style.maxHeight = `${Math.max(below, above)}px`;
  const w = flowCard.offsetWidth;
  const h = flowCard.offsetHeight;
  const under = h <= below || below >= above;
  const left = Math.min(Math.max(body.left + gap, r.left + r.width / 2 - w / 2), body.right - w - gap);
  const top = under ? r.bottom + gap : r.top - gap - h;
  flowCard.style.left = `${left - body.left}px`;
  flowCard.style.top = `${top - body.top}px`;

  const chips = [...flowRoles.querySelectorAll('.flow-role')];
  const leaders = flowRoles.querySelector('svg g');
  leaders.replaceChildren();
  if (!chips.length) return;
  const card = { left, top, right: left + w, bottom: top + h };
  const room = {
    boxes: [...flowViewChart.querySelectorAll('.flow-node')].map((n) => n.getBoundingClientRect()),
    points: linePoints(),
    taken: [card],
    view,
  };
  for (const chip of chips) {
    const path = chip.edge;
    const mid = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    chip.hidden = false;
    const spot = mid.x >= view.left && mid.x <= view.right && mid.y >= view.top && mid.y <= view.bottom
      && chipSpot(mid, chip.offsetWidth, chip.offsetHeight, room);
    chip.hidden = !spot;
    if (!spot) continue;
    room.taken.push(spot);
    chip.style.left = `${spot.left - body.left}px`;
    chip.style.top = `${spot.top - body.top}px`;
    // The arrow runs from the chip's nearest edge to the middle of its line.
    const from = { x: Math.min(Math.max(mid.x, spot.left), spot.right), y: Math.min(Math.max(mid.y, spot.top), spot.bottom) };
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('class', chip.className.replace('flow-role', 'flow-role-leader'));
    for (const [k, v] of Object.entries({ x1: from.x - body.left, y1: from.y - body.top, x2: mid.x - body.left, y2: mid.y - body.top })) line.setAttribute(k, v);
    line.setAttribute('marker-end', 'url(#role-arrow)');
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('class', line.getAttribute('class'));
    for (const [k, v] of Object.entries({ cx: mid.x - body.left, cy: mid.y - body.top, r: 3.5 })) dot.setAttribute(k, v);
    leaders.append(line, dot);
  }
}

const hideCard = () => showCard(null);
const nodeOf = (target) => target?.closest?.('.flow-node[data-id]') ?? null;

function renderFlowTabs(tabs) {
  const key = tabs.map((t) => t.kind).join();
  if (flowViewTabs.dataset.key !== key) { // rebuilt only when the set changes, so focus stays put
    flowViewTabs.dataset.key = key;
    flowViewTabs.replaceChildren(...tabs.map(({ kind, label }) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'flow-tab';
      tab.textContent = label;
      tab.dataset.kind = kind;
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => {
        flowViewKind = kind;
        zoomFlow(() => {
          hideCard(); // its node belongs to the other chart
          flowZoom = 1; // another chart starts fitted
          renderFlowView(sessions());
        });
      });
      return tab;
    }));
  }
  for (const tab of flowViewTabs.children) tab.setAttribute('aria-selected', String(tab.dataset.kind === flowViewKind));
}

flowView.addEventListener('close', () => {
  flowViewId = null;
  hideCard();
});
// The card follows the pointer or the keyboard focus, unless a click pinned one.
flowViewChart.addEventListener('pointerover', (e) => {
  const box = nodeOf(e.target);
  if (box && !cardPinned && box.dataset.id !== cardId) showCard(box.dataset.id);
});
flowViewChart.addEventListener('pointerout', (e) => {
  if (!cardPinned && nodeOf(e.target) && nodeOf(e.target) !== nodeOf(e.relatedTarget)) hideCard();
});
flowViewChart.addEventListener('focusin', (e) => {
  const box = nodeOf(e.target);
  if (box && !cardPinned) showCard(box.dataset.id);
});
flowViewChart.addEventListener('focusout', () => { if (!cardPinned) hideCard(); });
flowViewChart.addEventListener('click', (e) => {
  const box = nodeOf(e.target);
  if (!box) return hideCard();
  const again = cardPinned && box.dataset.id === cardId;
  if (again) hideCard();
  else showCard(box.dataset.id, true);
});
flowViewChart.addEventListener('keydown', (e) => {
  const box = nodeOf(e.target);
  if (!box || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  showCard(box.dataset.id, !(cardPinned && box.dataset.id === cardId));
});
flowViewChart.addEventListener('scroll', placeOverlay);
// Esc closes a pinned card first, then the view.
flowView.addEventListener('cancel', (e) => {
  if (!cardPinned) return;
  e.preventDefault();
  hideCard();
});
// The dialog box itself has no padding, so a click whose target is the dialog hit the backdrop.
flowView.addEventListener('click', (e) => { if (e.target === flowView) flowView.close(); });
flowView.addEventListener('click', (e) => { if (!flowViewChart.contains(e.target) && !flowCard.contains(e.target)) hideCard(); });
document.getElementById('flow-view-close').addEventListener('click', () => flowView.close());
for (const b of flowView.querySelectorAll('[data-zoom]')) b.addEventListener('click', () => zoomBy(b.dataset.zoom));
flowView.addEventListener('keydown', (e) => {
  const action = !e.metaKey && !e.ctrlKey && !e.altKey && ZOOM_KEYS[e.key];
  if (!action) return;
  e.preventDefault();
  zoomBy(action);
});
// ⌘ + scroll, or a trackpad pinch (which arrives as a wheel event with ctrlKey), zooms smoothly
// around the pointer.
flowViewChart.addEventListener('wheel', (e) => {
  if (!e.metaKey && !e.ctrlKey) return;
  e.preventDefault();
  zoomFlow(() => { flowZoom = clampChartZoom(flowZoom * Math.exp(-e.deltaY * 0.01)); }, { x: e.clientX, y: e.clientY });
}, { passive: false });

/** Start (or resume) a session. Returns an error message, or null on success. */
async function startSession(body) {
  let res;
  try {
    res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return 'could not reach the server';
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return json.error ?? `error ${res.status}`;
  try {
    addPane(json); // 'created' may also arrive; addPane ignores duplicates
    openSession(json.id);
  } catch (err) {
    console.error(err);
    return `session started but could not be shown: ${err.message}`;
  }
  return null;
}

/** Resume an ended pane or a paused session (anything with id, cwd and state.claudeSessionId). */
async function resumePane(pane) {
  const error = await startSession({ cwd: pane.cwd, resumeId: pane.state.claudeSessionId, replacePaneId: pane.id });
  if (error) formError.textContent = `Could not resume: ${error}`;
}

/** "today 14:05", "yesterday 09:12", or "Nov 20 16:40". */
function when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

async function showHistory() {
  const cwd = cwdInput.value.trim();
  historyEl.hidden = false;
  historyEl.textContent = 'Loading…';
  const res = await fetch(`/api/history?cwd=${encodeURIComponent(cwd)}`);
  const list = await res.json().catch(() => ({}));
  if (!res.ok) {
    historyEl.textContent = list.error ?? `error ${res.status}`;
    return;
  }
  if (list.length === 0) {
    historyEl.textContent = `No past sessions for ${cwd}.`;
    return;
  }
  historyEl.replaceChildren(...list.map((s) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    row.disabled = s.running;
    row.title = s.running ? 'Already open in a pane' : `Resume session ${s.sessionId}`;
    const t = document.createElement('span');
    t.className = 'history-when';
    t.textContent = when(s.mtime);
    const title = document.createElement('span');
    title.className = 'history-title';
    title.textContent = s.running ? `${s.title} (open)` : s.title;
    row.append(t, title);
    row.addEventListener('click', async () => {
      const error = await startSession({ cwd, resumeId: s.sessionId });
      if (error) formError.textContent = error;
      else setHistoryOpen(false);
    });
    return row;
  }));
}

async function closePane(pane) {
  const res = await fetch(`/api/sessions?id=${encodeURIComponent(pane.id)}`, { method: 'DELETE' });
  if (res.status === 404) removePane(pane.id); // already gone on the server
}

function addPane(session) {
  if (panes.has(session.id)) return panes.get(session.id);
  const pane = new Pane(session, conn, { onClose: closePane, onResume: resumePane });
  panes.set(session.id, pane);
  termsEl.append(pane.el);
  pane.setFontSize(termFont);
  pane.mount();
  render();
  return pane;
}

function removePane(id) {
  panes.get(id)?.destroy();
  panes.delete(id);
  if (openId === id) showOverview();
  render();
}

/** Show "N need you" in the top bar and the window title while any pane waits on the user. */
function syncAttention() {
  const waiting = [...panes.values()].filter((p) => p.needsInput).length;
  attentionBtn.hidden = waiting === 0;
  attentionBtn.textContent = waiting === 1 ? '1 needs you' : `${waiting} need you`;
  document.title = waiting ? `(${waiting}) Claude Team` : 'Claude Team';
}

// Each click opens the next waiting session 1:1, cycling through them.
let attentionCursor = -1;
attentionBtn.addEventListener('click', () => {
  const waiting = [...panes.values()].filter((p) => p.needsInput);
  if (waiting.length === 0) return;
  attentionCursor = (attentionCursor + 1) % waiting.length;
  openSession(waiting[attentionCursor].id);
});

function setConn(state, text) {
  statusEl.dataset.state = state;
  statusEl.textContent = text;
}

const onMessage = {
  // Sent on every (re)connect: rebuild from the server's truth, then replay output.
  sessions: ({ list }) => {
    // A reload or reconnect keeps you in the session you had open.
    const wanted = openId ?? new URLSearchParams(location.hash.slice(1)).get('session');
    for (const id of [...panes.keys()]) removePane(id);
    list.forEach(addPane);
    if (wanted && panes.has(wanted)) openSession(wanted);
  },
  replay: ({ id, data }) => panes.get(id)?.write(data),
  created: ({ session }) => addPane(session),
  output: ({ id, data }) => panes.get(id)?.write(data),
  exit: ({ id }) => {
    panes.get(id)?.markExited();
    render();
  },
  removed: ({ id }) => removePane(id),
  status: ({ id, state }) => {
    panes.get(id)?.update(state);
    render();
  },
  account: ({ state }) => renderWidgets(accountEl, ACCOUNT_WIDGETS, state),
  dormant: ({ list }) => {
    pausedList = Array.isArray(list) ? list : [];
    render();
  },
  flows: ({ cwd, list, project }) => {
    flowsByCwd.set(cwd, { list, project });
    render();
  },
};

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onopen = () => setConn('live', 'live');
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    onMessage[msg.type]?.(msg);
  };
  socket.onclose = () => {
    setConn('down', 'offline, reconnecting');
    setTimeout(connect, 1500);
  };
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  formError.textContent = '';
  const cwd = cwdInput.value.trim();
  const resumeId = resumeInput.value.trim();
  const error = await startSession(resumeId ? { cwd, resumeId } : { cwd });
  if (error) {
    formError.textContent = error;
    return;
  }
  localStorage.setItem('claude-team:last-cwd', cwd);
  resumeInput.value = '';
});

// Recent projects for the folder field's dropdown (refreshed when the field gets focus).
async function loadRecentProjects() {
  const list = await fetch('/api/projects').then((r) => (r.ok ? r.json() : []), () => []);
  recentList.replaceChildren(...list.map((p) => {
    const option = document.createElement('option');
    option.value = p.cwd;
    option.label = `${p.cwd.split('/').filter(Boolean).pop() ?? p.cwd} · ${when(p.lastUsed)}`;
    return option;
  }));
}

browseBtn.addEventListener('click', async () => {
  formError.textContent = '';
  browseBtn.disabled = true;
  try {
    const result = await pickFolder(cwdInput.value.trim());
    if (result.error) formError.textContent = result.error;
    else if (result.path) {
      cwdInput.value = result.path;
      form.querySelector('button[type=submit]').focus();
    }
  } finally {
    browseBtn.disabled = false;
  }
});
cwdInput.addEventListener('focus', loadRecentProjects);

function setHistoryOpen(open) {
  historyToggle.setAttribute('aria-expanded', String(open));
  if (open) showHistory();
  else historyEl.hidden = true;
}
historyToggle.addEventListener('click', () => {
  formError.textContent = '';
  setHistoryOpen(historyEl.hidden);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setHistoryOpen(false);
});

backBtn.addEventListener('click', showOverview);
setupZoom({
  out: document.getElementById('zoom-out'),
  reset: document.getElementById('zoom-reset'),
  inn: document.getElementById('zoom-in'),
  apply: (zoom) => {
    document.documentElement.style.setProperty('--zoom', String(zoom));
    termFont = termFontSize(zoom);
    for (const p of panes.values()) p.setFontSize(termFont);
  },
});
setInterval(() => tickDurations(document.body), 1000);

document.getElementById('empty-bot').innerHTML = botMarkup('stopped', 250); // a napping bot
cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
render();
connect();
loadRecentProjects();
