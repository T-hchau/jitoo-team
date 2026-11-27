// Project map: projects as nodes (coloured by their most urgent session), connections as lines.
// buildGraph and layoutCircle are pure; renderMap draws the SVG in the browser.
import { LANES, laneOf } from './overview.js';
import { botMarkup, hueFor } from './bot.js';

const trimSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
const nameOf = (p) => p.split('/').filter(Boolean).pop() ?? '/';
const urgency = (lane) => (lane ? LANES.indexOf(lane) : LANES.length);

/**
 * Nodes are every project in a connection plus the folder of every session. A node takes the
 * most urgent lane among its sessions, and that session's id (so clicking opens it).
 * @returns {{ nodes: {path, name, lane, sessionId}[], edges: {from, to, label?}[] }}
 */
export function buildGraph(connections, sessions) {
  const nodes = new Map();
  const node = (path) => {
    const key = trimSlash(path);
    if (!nodes.has(key)) nodes.set(key, { path: key, name: nameOf(key), lane: null, sessionId: null });
    return nodes.get(key);
  };
  for (const c of connections) {
    node(c.from);
    node(c.to);
  }
  for (const s of sessions) {
    const n = node(s.cwd);
    const lane = laneOf(s.state, s.exited);
    if (urgency(lane) < urgency(n.lane)) Object.assign(n, { lane, sessionId: s.id });
  }
  const list = [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
  const edges = connections.map((c) => ({ ...c, from: trimSlash(c.from), to: trimSlash(c.to) }));
  return { nodes: list, edges };
}

/** n points spread on an ellipse inside w×h (one point sits in the middle). */
export function layoutCircle(n, w, h, margin = 46) {
  if (n === 0) return [];
  if (n === 1) return [{ x: w / 2, y: h / 2 }];
  const rx = w / 2 - margin * 2;
  const ry = h / 2 - margin;
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: +(w / 2 + rx * Math.cos(a)).toFixed(1), y: +(h / 2 + ry * Math.sin(a)).toFixed(1) };
  });
}

// ── DOM ────────────────────────────────────────────────────────────────

const SVG = 'http://www.w3.org/2000/svg';
const W = 760;
const H = 300;
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

const HINT = `{ "connections": [
  { "from": "~/Code/knowledge-map", "to": "~/Code/claude-team", "label": "records" }
] }`;

/** Draw the map, or how to add connections when there are none yet. */
export function renderMap(container, connections, sessions, onOpen) {
  const head = document.createElement('h2');
  head.className = 'map-title';
  head.textContent = 'Project map';
  if (connections.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'map-hint';
    const p = document.createElement('p');
    p.textContent = 'No project connections yet. Ask your knowledge-map session to list them in ~/.claude-team/connections.json, like this:';
    const pre = document.createElement('pre');
    pre.textContent = HINT;
    hint.append(p, pre);
    container.replaceChildren(head, hint);
    return;
  }

  const { nodes, edges } = buildGraph(connections, sessions);
  const pos = new Map(layoutCircle(nodes.length, W, H).map((p, i) => [nodes[i].path, p]));
  const box = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'map', role: 'img', 'aria-label': 'Project connections' });

  for (const e of edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    const g = svg('g', { class: 'map-edge' });
    g.append(svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
    if (e.label) {
      g.append(svg('title', {}, `${nameOf(e.from)} → ${nameOf(e.to)}: ${e.label}`));
      g.append(svg('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 6 }, e.label));
    }
    box.append(g);
  }

  for (const n of nodes) {
    const { x, y } = pos.get(n.path);
    const g = svg('g', { class: `map-node ${n.lane ? `lane-${n.lane.id}` : 'no-session'}`, transform: `translate(${x} ${y})` });
    g.append(svg('title', {}, n.lane ? `${n.path}\n${n.lane.pill}. Click to open.` : `${n.path}\nNo session running`));
    if (n.lane) {
      // The project's own bot, in the same pose and colour as its card.
      const holder = svg('g', { class: 'map-bot' });
      holder.innerHTML = botMarkup(n.lane.id, hueFor(n.path)); // constant shapes only, no user text
      const bot = holder.firstElementChild;
      for (const [k, v] of Object.entries({ x: -33, y: -46, width: 66, height: 55 })) bot.setAttribute(k, v);
      g.append(holder);
    } else {
      g.append(svg('circle', { r: 11 }));
    }
    g.append(svg('text', { y: 30 }, n.name));
    if (n.sessionId) {
      g.setAttribute('tabindex', '0');
      g.setAttribute('role', 'button');
      g.addEventListener('click', () => onOpen(n.sessionId));
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          onOpen(n.sessionId);
        }
      });
    }
    box.append(g);
  }
  container.replaceChildren(head, box);
}
