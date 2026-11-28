// Feature flowcharts on bots: which chart a session is working on and which step is current.
// Pure helpers, shared by the page and the tests.

/** The first node of the chart that lists `file`, or undefined. */
const ownerOf = (flow, file) => flow.nodes.find((n) => n.files.includes(file));

/**
 * Pick the chart a session is working on, from the files it touched (newest last) and the
 * charts of its folder. The newest file that is a chart file, or a file of a chart's node,
 * picks the chart; the newest file of one of that chart's nodes picks the active node.
 * @returns {{ flow: object, activeId: string|null, visited: string[] } | null}
 */
export function linkFlow(touchedFiles = [], flows = []) {
  let flow = null;
  for (let i = touchedFiles.length - 1; i >= 0 && !flow; i--) {
    const file = touchedFiles[i];
    flow = flows.find((f) => f.path === file || ownerOf(f, file)) ?? null;
  }
  return flow && linkSteps(flow, touchedFiles);
}

/**
 * Light a chart from touched files: the newest file's owner is active, every owner is visited.
 * `fallbackId` (a node of the chart) is active when no file matches, and is always visited.
 */
function linkSteps(flow, touchedFiles, fallbackId = null) {
  let activeId = null;
  const visited = new Set();
  for (let i = touchedFiles.length - 1; i >= 0; i--) {
    const node = ownerOf(flow, touchedFiles[i]);
    if (!node) continue;
    activeId ??= node.id;
    visited.add(node.id);
  }
  if (fallbackId) {
    activeId ??= fallbackId;
    visited.add(fallbackId);
  }
  return { flow, activeId, visited: flow.nodes.map((n) => n.id).filter((id) => visited.has(id)) };
}

/**
 * Light the project graph for a session: the part it touched last, else the part its feature
 * chart (`featureLink`, from linkFlow) belongs to. A `part` that isn't in the graph is ignored.
 * @returns {{ flow: object, activeId: string|null, visited: string[] } | null} null without a graph
 */
export function linkProject(touchedFiles = [], project = null, featureLink = null) {
  if (!project) return null;
  const part = featureLink?.flow.part;
  return linkSteps(project, touchedFiles, project.nodes.some((n) => n.id === part) ? part : null);
}

/** Statuses during which a bot is busy on its feature, so its card shows the feature chart. */
const WORKING = new Set(['working', 'starting', 'needs-input']);

/**
 * Which chart a card shows: the feature chart while the bot works, otherwise the project graph,
 * otherwise whatever feature chart there is.
 * @returns {{ kind: 'feature'|'project', link: object } | null}
 */
export function chartFor(state, featureLink, projectLink) {
  if (featureLink && WORKING.has(state)) return { kind: 'feature', link: featureLink };
  if (projectLink) return { kind: 'project', link: projectLink };
  return featureLink ? { kind: 'feature', link: featureLink } : null;
}

/**
 * Place nodes in left-to-right columns: a node sits one column right of its furthest
 * predecessor (longest-path layering). Edges that close a cycle don't count for placement.
 * Within a column, nodes keep their order in the file.
 * @returns {{ columns: number, rows: number, place: Record<string, {col: number, row: number}> }}
 */
export function layoutFlow(nodes, edges) {
  const ids = nodes.map((n) => n.id);
  const out = new Map(ids.map((id) => [id, []]));
  for (const [a, b] of edges) if (out.has(a) && out.has(b) && a !== b) out.get(a).push(b);

  // Depth-first search; an edge back to a node still on the stack closes a cycle and is dropped.
  const mark = new Map();
  const forward = new Map(ids.map((id) => [id, []]));
  const visit = (id) => {
    mark.set(id, 'open');
    for (const to of out.get(id)) {
      if (mark.get(to) === 'open') continue;
      forward.get(id).push(to);
      if (!mark.has(to)) visit(to);
    }
    mark.set(id, 'done');
  };
  for (const id of ids) if (!mark.has(id)) visit(id);

  // Longest path over the acyclic edges, in topological order.
  const indegree = new Map(ids.map((id) => [id, 0]));
  for (const tos of forward.values()) for (const to of tos) indegree.set(to, indegree.get(to) + 1);
  const col = new Map(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => indegree.get(id) === 0);
  while (queue.length) {
    const id = queue.shift();
    for (const to of forward.get(id)) {
      col.set(to, Math.max(col.get(to), col.get(id) + 1));
      indegree.set(to, indegree.get(to) - 1);
      if (indegree.get(to) === 0) queue.push(to);
    }
  }

  const perColumn = [];
  const place = {};
  for (const id of ids) {
    const c = col.get(id);
    perColumn[c] = (perColumn[c] ?? 0) + 1;
    place[id] = { col: c, row: perColumn[c] - 1 };
  }
  return { columns: perColumn.length, rows: Math.max(0, ...perColumn), place };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Chart text comes from files the bots write: always escape it before it goes into markup. */
export const escapeXml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

/** Split a label into at most `lines` lines of about `width` chars, ending in … if cut. */
export function wrapLabel(text, width = 22, lines = 3) {
  const out = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const piece = word.length > width ? `${word.slice(0, width - 1)}…` : word;
    if (line && `${line} ${piece}`.length > width) {
      out.push(line);
      line = piece;
    } else line = line ? `${line} ${piece}` : piece;
  }
  if (line) out.push(line);
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  kept[lines - 1] = `${kept[lines - 1].slice(0, width - 1)}…`;
  return kept;
}

// Sizes in SVG units: mini charts are dots, the full view has labelled boxes.
const MINI = { colGap: 22, rowGap: 14, pad: 6, r: 4 };
const FULL = { colGap: 200, rowGap: 74, pad: 16, w: 160, h: 54 };

/** Shown for a node in the full view's tooltip: its files, relative to the session folder. */
const filesText = (files, cwd) => files.map((f) => (cwd && f.startsWith(`${cwd}/`) ? f.slice(cwd.length + 1) : f)).join('\n');

const stateOf = (id, link) => (id === link.activeId ? 'active' : link.visited.includes(id) ? 'visited' : 'todo');

/** An edge as a smooth curve from the right side of one point to the left side of another. */
const curve = (x1, y1, x2, y2) => {
  const bend = Math.max(24, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
};

/**
 * SVG markup for a linked chart (`linkFlow`'s result). `mini` draws dots and lines for the card;
 * otherwise boxes with labels, arrows and each node's files as a tooltip.
 */
export function flowSvg(link, { mini = false, cwd = '' } = {}) {
  const { nodes, edges } = link.flow;
  const { columns, rows, place } = layoutFlow(nodes, edges);
  const s = mini ? MINI : FULL;
  const nodeW = mini ? 0 : s.w;
  const nodeH = mini ? 0 : s.h;
  const width = s.pad * 2 + (columns - 1) * s.colGap + nodeW;
  const height = s.pad * 2 + (rows - 1) * s.rowGap + nodeH;
  const at = (id) => ({ x: s.pad + place[id].col * s.colGap, y: s.pad + place[id].row * s.rowGap });

  const lines = edges.map(([a, b]) => {
    const p = at(a);
    const q = at(b);
    const lit = link.visited.includes(a) && link.visited.includes(b) ? ' lit' : '';
    const d = curve(p.x + nodeW, p.y + nodeH / 2, q.x, q.y + nodeH / 2);
    return `<path class="flow-edge${lit}" d="${d}"${mini ? '' : ' marker-end="url(#flow-arrow)"'}/>`;
  });

  const shapes = nodes.map((n) => {
    const { x, y } = at(n.id);
    const cls = `flow-node ${stateOf(n.id, link)}`;
    if (mini) return `<circle class="${cls}" cx="${x}" cy="${y}" r="${s.r}"/>`;
    const label = wrapLabel(n.label);
    const top = y + nodeH / 2 - ((label.length - 1) * 15) / 2 + 4;
    const text = label.map((l, i) => `<tspan x="${x + nodeW / 2}" y="${top + i * 15}">${escapeXml(l)}</tspan>`).join('');
    const tip = escapeXml(`${n.label}${n.files.length ? `\n${filesText(n.files, cwd)}` : ''}`);
    return `<g class="${cls}"><title>${tip}</title><rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="12"/><text>${text}</text></g>`;
  });

  const defs = mini ? '' : '<defs><marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>';
  const cls = mini ? 'flow-svg mini' : 'flow-svg full';
  return `<svg class="${cls}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${defs}${lines.join('')}${shapes.join('')}</svg>`;
}

/** The current step's label, or null when the bot isn't on a step of the chart yet. */
export const activeLabel = (link) => link.flow.nodes.find((n) => n.id === link.activeId)?.label ?? null;

/** How each kind of chart is named, and what its lit node means. */
const KINDS = {
  feature: { tab: 'Feature', title: (link) => link.flow.feature, on: (step) => `on: ${step}`, none: 'mapping the flow' },
  project: { tab: 'Project', title: () => 'Project', on: (part) => `last on: ${part}`, none: 'idle' },
};

/** The kinds of chart a session has, in tab order: [{ kind, label }]. */
export const chartTabs = (charts) => Object.keys(KINDS).filter((kind) => charts?.[kind]).map((kind) => ({ kind, label: KINDS[kind].tab }));

/** Caption for a chart of `kind`: its title and a line naming the lit node. */
export function chartCaption(kind, link) {
  const k = KINDS[kind];
  const step = activeLabel(link);
  return { title: k.title(link), line: step ? k.on(step) : k.none };
}
