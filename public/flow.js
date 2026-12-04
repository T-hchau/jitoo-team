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
/** Is a bot with this status busy (so its charts' edges flow)? */
export const isWorking = (status) => WORKING.has(status);

/** The edges that carry moving dots: those into the active step, while the bot works. */
export const flowingEdges = (link, live) => (live && link.activeId ? link.flow.edges.filter(([, to]) => to === link.activeId) : []);

/** One trip of the dots along an edge; `phase` (a clock, in ms) keeps redrawn charts in step. */
const FLOW_PERIOD_MS = 900;

/**
 * Which chart a card shows: the feature chart while the bot works, otherwise the project graph,
 * otherwise whatever feature chart there is.
 * @returns {{ kind: 'feature'|'project', link: object } | null}
 */
export function chartFor(state, featureLink, projectLink) {
  if (featureLink && isWorking(state)) return { kind: 'feature', link: featureLink };
  if (projectLink) return { kind: 'project', link: projectLink };
  return featureLink ? { kind: 'feature', link: featureLink } : null;
}

/** A long edge's waypoint takes this much of a column's height, as a share of a box's. */
const WAYPOINT = 0.3;
const isWaypoint = (id) => id.startsWith('\0');
const edgeKey = ([a, b]) => `${a}\0${b}`;

/** What goes across edge [from, to], as the chart says (null if it doesn't). */
export const edgeRole = (flow, edge) => flow.roles?.[edgeKey(edge)] ?? null;

/**
 * Place nodes in left-to-right columns: a node sits one column right of its furthest
 * predecessor (longest-path layering), and a node nothing feeds sits just before the first
 * node it feeds. Edges that close a cycle don't count for placement.
 * Edges both ways between two nodes are one two-way link (`twoWay` holds the kept edge's key).
 * Within a column, nodes are ordered to cross as few edges as it can, and columns are centred,
 * so `row` (a box's top, in box heights) can be fractional. An edge that skips columns runs
 * through thin waypoints (`via`, keyed `${from}\0${to}`), one per column it crosses.
 * `loops` are the edges that closed a cycle; `crossed` lists the pairs of edges still crossing.
 * @returns {{ columns, rows, place: Record<string, {col, row}>, links: string[][], twoWay: Set<string>, via: Record<string, {col, row}[]>, loops: string[][], crossed: string[][][], crossings: number }}
 */
export function layoutFlow(nodes, edges) {
  const ids = nodes.map((n) => n.id);
  const known = new Set(ids);
  const links = [];
  const twoWay = new Set();
  const kept = new Set();
  for (const edge of edges) {
    const [a, b] = edge;
    if (!known.has(a) || !known.has(b) || a === b || kept.has(edgeKey(edge))) continue;
    if (kept.has(`${b}\0${a}`)) twoWay.add(`${b}\0${a}`);
    else {
      kept.add(edgeKey(edge));
      links.push(edge);
    }
  }
  const out = new Map(ids.map((id) => [id, []]));
  for (const [a, b] of links) out.get(a).push(b);

  // Depth-first search; an edge back to a node still on the stack closes a cycle and is dropped.
  const mark = new Map();
  const forward = new Map(ids.map((id) => [id, []]));
  const loops = [];
  const visit = (id) => {
    mark.set(id, 'open');
    for (const to of out.get(id)) {
      if (mark.get(to) === 'open') {
        loops.push([id, to]);
        continue;
      }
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
  const sources = ids.filter((id) => indegree.get(id) === 0);
  const queue = [...sources];
  while (queue.length) {
    const id = queue.shift();
    for (const to of forward.get(id)) {
      col.set(to, Math.max(col.get(to), col.get(id) + 1));
      indegree.set(to, indegree.get(to) - 1);
      if (indegree.get(to) === 0) queue.push(to);
    }
  }
  // A node nothing feeds moves right, next to the first node it feeds, so its edges stay short.
  for (const id of sources) if (forward.get(id).length) col.set(id, Math.min(...forward.get(id).map((to) => col.get(to))) - 1);

  // An edge that skips columns gets a thin waypoint in each column it crosses, so it runs
  // between the boxes instead of through them. A loop edge runs back around the outside of the
  // graph (see `around`), so it takes no part in placing the boxes.
  const loopKeys = new Set(loops.map(edgeKey));
  const inside = links.filter((edge) => !loopKeys.has(edgeKey(edge)));
  let order = [];
  for (const id of ids) (order[col.get(id)] ??= []).push(id);
  const chains = inside.map(([a, b]) => {
    const chain = [a];
    for (let c = col.get(a) + 1; c < col.get(b); c++) {
      const via = `\0${a}\0${b}\0${c}`;
      order[c].push(via);
      chain.push(via);
    }
    chain.push(b);
    return chain;
  });
  const segments = chains.flatMap((chain, e) => chain.slice(1).map((to, i) => [chain[i], to, e]));

  // Rows: start in file order, then sweep the columns right and left, sorting each by the
  // average row of its neighbours on the side already placed. Keep the order with the fewest
  // crossings; the file order wins ties.
  const near = new Map();
  for (const [a, b] of segments) {
    near.set(a, [...(near.get(a) ?? []), b]);
    near.set(b, [...(near.get(b) ?? []), a]);
  }
  const size = (id) => (isWaypoint(id) ? WAYPOINT : 1);
  const heights = order.map((column) => column.reduce((s, id) => s + size(id), 0));
  const rows = Math.max(0, ...heights);
  // A box's row is its top; a waypoint's row is where a box's top would be with the same middle.
  const placeOf = (cols) => {
    const place = {};
    cols.forEach((column, c) => {
      let top = (rows - heights[c]) / 2;
      for (const id of column) {
        place[id] = { col: c, row: top + size(id) / 2 - 0.5 };
        top += size(id);
      }
    });
    return place;
  };
  const sweep = (cols, dir) => {
    const next = cols.map((c) => [...c]);
    const steps = dir > 0 ? [...next.keys()].slice(1) : [...next.keys()].reverse().slice(1);
    for (const c of steps) {
      const place = placeOf(next);
      const key = new Map(next[c].map((id) => {
        const seen = (near.get(id) ?? []).filter((n) => (dir > 0 ? place[n].col < c : place[n].col > c)).map((n) => place[n].row);
        return [id, seen.length ? seen.reduce((s, r) => s + r, 0) / seen.length : place[id].row];
      }));
      next[c].sort((x, y) => key.get(x) - key.get(y));
    }
    return next;
  };
  let all = placeOf(order);
  let crossings = crossingPairs(all, segments).length;
  for (let i = 0; i < 6 && crossings > 0; i++) {
    for (const dir of [1, -1]) {
      order = sweep(order, dir);
      const tried = placeOf(order);
      const n = crossingPairs(tried, segments).length;
      if (n < crossings) [all, crossings] = [tried, n];
    }
  }
  const place = Object.fromEntries(ids.map((id) => [id, all[id]]));
  // Each long edge's waypoints, keyed `${from}\0${to}`.
  const via = Object.fromEntries(chains.filter((c) => c.length > 2).map((c) => [`${c[0]}\0${c.at(-1)}`, c.slice(1, -1).map((id) => all[id])]));
  // The edges left crossing, as pairs (a long edge may cross another in several columns: once here).
  const crossed = [];
  const seen = new Set();
  for (const [i, j] of crossingPairs(all, segments)) {
    const [e, f] = [segments[i][2], segments[j][2]].sort((x, y) => x - y);
    if (e === f || seen.has(`${e},${f}`)) continue;
    seen.add(`${e},${f}`);
    crossed.push([inside[e], inside[f]]);
  }
  const { around, lanes } = aroundLanes(loops, place, rows);
  return { columns: order.length, rows, place, links, twoWay, via, loops, crossed, crossings: crossed.length, around, lanes };
}

/**
 * Loop edges run around the graph, over the top or under the bottom (whichever their ends are
 * nearer), each in a lane of its own. Shorter loops take the inner lanes, so loops on one side
 * nest instead of crossing each other.
 * @returns {{ around: Record<string, {side: 'top' | 'bottom', lane: number}>, lanes: {top: number, bottom: number} }}
 */
function aroundLanes(loops, place, rows) {
  const span = ([a, b]) => Math.abs(place[a].col - place[b].col);
  const sides = { top: [], bottom: [] };
  for (const edge of loops) {
    const mid = (place[edge[0]].row + place[edge[1]].row) / 2;
    sides[mid <= (rows - 1) / 2 ? 'top' : 'bottom'].push(edge);
  }
  const around = {};
  for (const [side, edges] of Object.entries(sides)) {
    edges.sort((x, y) => span(x) - span(y)).forEach((edge, lane) => { around[edgeKey(edge)] = { side, lane }; });
  }
  return { around, lanes: { top: sides.top.length, bottom: sides.bottom.length } };
}

/**
 * The pairs of edges that cross, as [i, j] indexes into `edges`, drawing each edge straight
 * between its ends' (col, row). Edges that share an end never count.
 */
export function crossingPairs(place, edges) {
  const side = (p, q, r) => Math.sign((q.col - p.col) * (r.row - p.row) - (q.row - p.row) * (r.col - p.col));
  const pairs = [];
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const [a, b] = edges[i];
      const [c, d] = edges[j];
      if (!place[a] || !place[b] || !place[c] || !place[d]) continue;
      if (a === c || a === d || b === c || b === d) continue;
      const [p, q, r, s] = [place[a], place[b], place[c], place[d]];
      if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) pairs.push([i, j]);
    }
  }
  return pairs;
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

/** Project parts take a colour each, in node order (CSS `.hue-N` sets `--c`). */
export const HUES = 8;
const hueOf = (flow, id) => flow.nodes.findIndex((n) => n.id === id) % HUES;

/** A part linked to this many others is a hub: a sign it does too much. */
export const HUB_LINKS = 5;

/** The shortest path of node ids from `from` to `to` along the edges ([from] if there is none). */
function pathBetween(edges, from, to) {
  const back = new Map([[from, null]]);
  const queue = [from];
  while (queue.length && !back.has(to)) {
    const id = queue.shift();
    for (const [a, b] of edges) {
      if (a !== id || back.has(b)) continue;
      back.set(b, id);
      queue.push(b);
    }
  }
  if (!back.has(to)) return [from];
  const path = [];
  for (let id = to; id !== null; id = back.get(id)) path.unshift(id);
  return path;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The first SHOWN_PATHS paths by name, then "and N more". */
const SHOWN_PATHS = 3;
function pathList(paths) {
  const sorted = [...paths].sort();
  const rest = sorted.length - SHOWN_PATHS;
  return sorted.slice(0, SHOWN_PATHS).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

/** Notes on the graph's files (`flow.checks`, from the server): listed but missing, and in no part. */
function fileNotes({ missing = [], unowned = null } = {}) {
  return [
    missing.length && `${plural(missing.length, 'listed file')} missing: ${pathList(missing)}`,
    unowned?.length && `${plural(unowned.length, 'file')} not in any part: ${pathList(unowned)}`,
  ];
}

/** Whether a part's absolute file is the folder-relative `path`. */
const isPath = (file, path) => file === path || file.endsWith(`/${path}`);

/**
 * The design check of a laid-out graph: its loops (as node paths), hubs and crossings, a short
 * line summing them up, and each part's own problems (`byNode`) for its card.
 */
function checkDesign(flow, { links, loops, crossed, crossings }) {
  const label = (id) => flow.nodes.find((n) => n.id === id)?.label ?? id;
  const near = new Map(flow.nodes.map((n) => [n.id, new Set()]));
  for (const [a, b] of links) {
    near.get(a).add(b);
    near.get(b).add(a);
  }
  const hubs = flow.nodes.filter((n) => near.get(n.id).size >= HUB_LINKS).map((n) => ({ id: n.id, label: n.label, links: near.get(n.id).size }));
  // A loop edge a → b closes the path b → … → a.
  const cycles = loops.map(([a, b]) => pathBetween(links, b, a));
  const loopText = (c) => [...c, c[0]].map(label).join(' → ');
  const notes = [
    cycles.length && `${plural(cycles.length, 'loop')}: ${cycles.map(loopText).join('; ')}`,
    hubs.length && `${hubs.length === 1 ? 'hub' : 'hubs'}: ${hubs.map((h) => `${h.label} (${h.links} links)`).join(', ')}`,
    crossings && plural(crossings, 'crossing'),
    ...fileNotes(flow.checks),
  ].filter(Boolean);

  const byNode = {};
  const add = (id, text) => (byNode[id] ??= []).push(text);
  for (const h of hubs) add(h.id, `Hub: linked to ${h.links} parts. Could it be split?`);
  for (const c of cycles) for (const id of c) add(id, `In a loop: ${loopText(c)}`);
  const crossCount = new Map();
  for (const pair of crossed) for (const [a, b] of pair) for (const id of [a, b]) crossCount.set(id, (crossCount.get(id) ?? 0) + 1);
  for (const [id, n] of crossCount) add(id, `Its lines cross others ${plural(n, 'time')}`);
  for (const path of flow.checks?.missing ?? []) {
    for (const n of flow.nodes) if (n.files.some((f) => isPath(f, path))) add(n.id, `Lists a file that doesn't exist: ${path}`);
  }

  return { loops, hubs, crossed, crossings, cycles, byNode, clean: !notes.length, text: notes.length ? `⚠ ${notes.join(' · ')}` : 'Clean: no loops, hubs, crossings or file problems' };
}

/**
 * What in a project graph's design wants a refactor: edges that loop back, parts linked to
 * HUB_LINKS or more others, and edges that still cross after the layout did its best.
 * @returns {{ loops: string[][], hubs: {id, label, links}[], crossed: string[][][], crossings: number, cycles: string[][], clean: boolean, text: string }}
 */
export const designNotes = (flow) => checkDesign(flow, layoutFlow(flow.nodes, flow.edges));

// Sizes in SVG units: mini charts are dots; the full view has labelled boxes, roomier for
// project parts, which carry an `about` line.
const MINI = { colGap: 22, rowGap: 14, pad: 6, r: 4, lane: 6 };
const FULL = { colGap: 200, rowGap: 74, pad: 16, w: 160, h: 54, lane: 18 };
const PART = { colGap: 270, rowGap: 108, pad: 16, w: 214, h: 88, lane: 22 };
// The chart beside the terminal: name-only boxes, so the text stays big when the chart is fitted to a small pane.
const COMPACT = { colGap: 190, rowGap: 64, pad: 12, w: 148, h: 52, vLane: 14, vStep: 34, lane: 16 };

/** The size table for a chart; sizes of a laid-out chart in SVG units, running across or down. */
const sizesFor = ({ mini, project, compact }) => (mini ? MINI : compact ? COMPACT : project ? PART : FULL);
function dimsOf({ columns, rows, lanes = { top: 0, bottom: 0 } }, s, mini, vertical) {
  const nodeW = mini ? 0 : s.w;
  const nodeH = mini ? 0 : s.h;
  // Running down, a step is a row and the lanes side by side are the old rows.
  const across = vertical ? nodeW + (s.vLane ?? 26) : s.rowGap;
  const down = vertical ? nodeH + (s.vStep ?? 44) : s.colGap;
  // Room beside the rows for the loop lines that run around the graph (left and right when running down).
  const before = lanes.top * s.lane;
  const room = before + lanes.bottom * s.lane;
  const width = vertical ? s.pad * 2 + (rows - 1) * across + nodeW + room : s.pad * 2 + (columns - 1) * s.colGap + nodeW;
  const height = vertical ? s.pad * 2 + (columns - 1) * down + nodeH : s.pad * 2 + (rows - 1) * s.rowGap + nodeH + room;
  return { nodeW, nodeH, across, down, width, height, before };
}

/** In a pane, boxes are never drawn smaller than this share of their size (the pane scrolls instead), nor bigger than the max. */
export const PANE_SCALE = { min: 0.9, max: 1.5, fullMax: 3 };

/**
 * How to draw a chart in a pane of `w` × `h` px, and at what scale. A chart can run its steps down or across;
 * which of those makes a tall drawing and which a wide one depends on the chart (many steps in a row: down is tall;
 * a few steps with many boxes each: down is wide). `direction` is about the drawing's shape, as you see it:
 * 'down' is the taller of the two (a vertical graph), 'across' the other (a horizontal graph), else the better fit.
 * `fitAll` shrinks the whole chart into the pane, however small the text gets; otherwise the scale has a floor.
 * `full` (the chart has the whole area) also fits everything, and draws the roomy boxes: whole names and, for
 * project parts, their `about` line.
 * `reserve` ({ left, top }): room kept free for notes, on the left of a tall drawing and on top of a wide one.
 * @returns {{ vertical: boolean, tall: boolean, scale: number, compact: boolean }} `vertical`: the steps run down
 */
export function paneFit(flow, w, h, { fitAll = false, full = false, project = false, direction = 'auto', reserve = null } = {}) {
  const layout = layoutFlow(flow.nodes, flow.edges);
  const sizes = sizesFor({ project, compact: !full });
  // Of the two ways to run the steps, one drawing is the taller (a chart can be wide either way: then it is the less wide one).
  const dims = { down: dimsOf(layout, sizes, false, true), across: dimsOf(layout, sizes, false, false) };
  const tallIsDown = dims.down.height / dims.down.width >= dims.across.height / dims.across.width;
  const isTall = (vertical) => vertical === tallIsDown;
  const fit = (vertical) => {
    const d = vertical ? dims.down : dims.across;
    return Math.min((w - (isTall(vertical) ? reserve?.left ?? 0 : 0)) / d.width, (h - (isTall(vertical) ? 0 : reserve?.top ?? 0)) / d.height);
  };
  const [across, down] = [fit(false), fit(true)];
  const vertical = direction === 'down' ? tallIsDown : direction === 'across' ? !tallIsDown : down > across;
  const everything = fitAll || full;
  const scale = Math.min(full ? PANE_SCALE.fullMax : PANE_SCALE.max, Math.max(everything ? 0 : PANE_SCALE.min, vertical ? down : across));
  return { vertical, tall: isTall(vertical), scale, compact: !full };
}

const stateOf = (id, link) => (id === link.activeId ? 'active' : link.visited.includes(id) ? 'visited' : 'todo');
const STATE_WORDS = { active: 'current', visited: 'visited', todo: 'not yet' };

/** A smooth curve on from (x1, y1), leaving rightwards and arriving at (x2, y2) from the left. */
const bendTo = (x1, y1, x2, y2) => {
  const bend = Math.max(24, Math.abs(x2 - x1) / 2);
  return ` C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
};

/**
 * An edge from the right side of box `p` to the left side of box `q` (boxes `w` × `h`), running
 * straight across each waypoint's slot so it never cuts through a box.
 */
function route(p, q, waypoints, w, h) {
  let [x, y] = [p.x + w, p.y + h / 2];
  let d = `M${x},${y}`;
  for (const v of waypoints) {
    d += `${bendTo(x, y, v.x, v.y + h / 2)} L${v.x + w},${v.y + h / 2}`;
    [x, y] = [v.x + w, v.y + h / 2];
  }
  return d + bendTo(x, y, q.x, q.y + h / 2);
}

/** The same, running down: from the bottom of box `p` to the top of box `q`. */
function routeDown(p, q, waypoints, w, h) {
  const bend = (x1, y1, x2, y2) => { const b = Math.max(24, Math.abs(y2 - y1) / 2); return ` C${x1},${y1 + b} ${x2},${y2 - b} ${x2},${y2}`; };
  let [x, y] = [p.x + w / 2, p.y + h];
  let d = `M${x},${y}`;
  for (const v of waypoints) {
    d += `${bend(x, y, v.x + w / 2, v.y)} L${v.x + w / 2},${v.y + h}`;
    [x, y] = [v.x + w / 2, v.y + h];
  }
  return d + bend(x, y, q.x + w / 2, q.y);
}

/** A box's text, centred in it: the name in bold, then its `about` line in smaller type. */
function boxText(n, x, y, w, h, compact) {
  const name = (compact ? wrapLabel(n.label, 18, 3) : wrapLabel(n.label, n.about ? 26 : 22, n.about ? 2 : 3)).map((t) => ({ t, cls: 'name', lh: compact ? 14 : 15 }));
  const about = n.about && !compact ? wrapLabel(n.about, 36, 3).map((t) => ({ t, cls: 'about', lh: 13 })) : [];
  const gap = about.length ? 4 : 0;
  let base = y + (h - [...name, ...about].reduce((s, l) => s + l.lh, 0) - gap) / 2;
  return [...name, ...about].map((l, i) => {
    base += l.lh + (i === name.length ? gap : 0);
    return `<tspan class="${l.cls}" x="${x + w / 2}" y="${base - 3.5}">${escapeXml(l.t)}</tspan>`;
  }).join('');
}

/**
 * SVG markup for a linked chart (`linkFlow`'s result). `mini` draws dots and lines for the card;
 * otherwise focusable boxes (`data-id`) with labels and arrows; the page shows each one's card.
 * `project` colours each part and marks the design check: loop edges, and hubs with a badge.
 * Full-view edges carry `data-from` and `data-to` so the page can light up a part's own lines.
 * `live` (the bot is working) adds dots flowing into the active step; pass `phase` (Date.now())
* when the chart is redrawn often, so the dots carry on from where they were instead of restarting.
 * `vertical` runs the steps top to bottom instead of left to right, for a tall, narrow space.
 */
export function flowSvg(link, { mini = false, project = false, live = false, phase = 0, vertical = false, compact = false } = {}) {
  const flowing = new Set(flowingEdges(link, live));
  const delay = `animation-duration:${FLOW_PERIOD_MS}ms;animation-delay:-${Math.floor(phase) % FLOW_PERIOD_MS}ms`;
  const { flow } = link;
  const { nodes } = flow;
  const layout = layoutFlow(nodes, flow.edges);
  const { columns, rows, place, via, links, twoWay, around } = layout;
  const design = project ? checkDesign(flow, layout) : { loops: [], hubs: [] };
  const loops = new Set(design.loops.map(edgeKey));
  const flowingKeys = new Set([...flowing].map(edgeKey));
  const hubs = new Set(design.hubs.map((h) => h.id));
  const hue = (id) => (project ? ` hue-${hueOf(flow, id)}` : '');
  const s = sizesFor({ mini, project, compact });
  const { nodeW, nodeH, across, down, width, height, before } = dimsOf(layout, s, mini, vertical);
  const toXY = (pt) => (vertical ? { x: s.pad + before + pt.row * across, y: s.pad + pt.col * down } : { x: s.pad + pt.col * s.colGap, y: s.pad + before + pt.row * s.rowGap });
  // A loop line is one smooth arch: out of the top of one box (the bottom, on the bottom side), just
  // over everything between, and down onto the other. Worked out in flow terms: `m` along the flow,
  // `c` across it, so one routine serves both directions.
  const flowPos = (pt) => { const { x, y } = toXY(pt); return vertical ? [y, x] : [x, y]; };
  const [mainSize, crossSize] = vertical ? [nodeH, nodeW] : [nodeW, nodeH];
  const items = [
    ...Object.entries(place).map(([id, pt]) => ({ id, col: pt.col, lo: flowPos(pt)[1], hi: flowPos(pt)[1] + crossSize })),
    ...Object.values(via).flat().map((pt) => ({ col: pt.col, lo: flowPos(pt)[1] + crossSize / 2, hi: flowPos(pt)[1] + crossSize / 2 })),
  ];
  const colStart = (col) => flowPos({ col, row: 0 })[0];
  const arch = (a, b, { side, lane }) => {
    const top = side === 'top';
    const out = (top ? -1 : 1) * s.lane * (lane + 1);
    const beyond = (x, y) => (top ? x < y : x > y);
    const [pm, pc] = flowPos(place[a]);
    const [qm, qc] = flowPos(place[b]);
    // Running down, it leaves from the middle of the box's top edge, where its other lines meet it.
    const [m1, c1] = vertical ? [pm, pc + crossSize / 2] : [pm + mainSize / 2, top ? pc : pc + crossSize];
    const [m2, c2] = [qm + mainSize / 2, top ? qc : qc + crossSize];
    // Where the arch must stay outside of: each box or line it passes over, plus the margin.
    const cols = [...new Set(items.map((i) => i.col))].filter((c) => c >= place[b].col && c <= place[a].col);
    const limits = cols.map((col) => {
      const here = items.filter((i) => i.col === col && i.id !== a && i.id !== b).map((i) => (top ? i.lo : i.hi));
      return here.length ? { from: colStart(col), to: colStart(col) + mainSize, c: (top ? Math.min : Math.max)(...here) + out } : null;
    }).filter(Boolean);
    // The arch's four points with its outer handle(s) at `k` across the flow. Leaving a top edge,
    // the first handle points straight up the flow, so the line rises before it swings out.
    const controls = (k) => [[m1, c1], vertical ? [(m1 + m2) / 2, c1] : [m1, k], [m2, k], [m2, c2]];
    const pointOn = (k, t) => {
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      return [0, 1].map((axis) => controls(k).reduce((sum, pt, i) => sum + w[i] * pt[axis], 0));
    };
    // Raise the arch's handles a step at a time until no point of it touches a box.
    let k = (top ? Math.min : Math.max)(c1, c2) + out;
    for (let i = 0; i < 40; i++) {
      const clear = Array.from({ length: 41 }, (_, j) => pointOn(k, j / 40)).every(([m, c]) => limits.every((l) => m < l.from || m > l.to || !beyond(l.c, c)));
      if (clear) break;
      k += out / 2;
    }
    const pts = controls(k).map(([m, c]) => (vertical ? [c, m] : [m, c]));
    return `M${pts[0].join(',')} C${pts[1].join(',')} ${pts[2].join(',')} ${pts[3].join(',')}`;
  };
  const at = (id) => toXY(place[id]);

  // A two-way link is one line with an arrow at each end; its dots run whichever way leads to the active step.
  const lines = links.map((edge) => {
    const [a, b] = edge;
    const both = twoWay.has(edgeKey(edge));
    const lit = link.visited.includes(a) && link.visited.includes(b) ? ' lit' : '';
    const mark = (loops.has(edgeKey(edge)) ? ' loop' : '') + (via[edgeKey(edge)] ? ' long' : '');
    const out = around[edgeKey(edge)];
    const d = out
      ? arch(a, b, out)
      : (vertical ? routeDown : route)(at(a), at(b), (via[edgeKey(edge)] ?? []).map(toXY), nodeW, nodeH);
    const back = both && flowingKeys.has(`${b}\0${a}`);
    const dots = flowingKeys.has(edgeKey(edge)) || back ? `<path class="flowing" d="${d}" style="${delay}${back ? ';animation-direction:reverse' : ''}"/>` : '';
    const arrows = mini ? '' : ` data-from="${escapeXml(a)}" data-to="${escapeXml(b)}" marker-end="url(#flow-arrow)"${both ? ' marker-start="url(#flow-arrow)"' : ''}`;
    return `<path class="flow-edge${lit}${mark}${hue(a)}" d="${d}"${arrows}/>${dots}`;
  });

  const shapes = nodes.map((n) => {
    const { x, y } = at(n.id);
    const state = stateOf(n.id, link);
    const hub = hubs.has(n.id);
    const cls = `flow-node ${state}${hue(n.id)}${hub ? ' hub' : ''}`;
    if (mini) return `<circle class="${cls}" cx="${x}" cy="${y}" r="${s.r}"/>`;
    const name = escapeXml(`${n.label}, ${STATE_WORDS[state]}`);
    const badge = hub ? `<g class="flow-hub"><circle cx="${x + nodeW - 4}" cy="${y + 4}" r="9"/><text x="${x + nodeW - 4}" y="${y + 8.5}">!</text></g>` : '';
    return `<g class="${cls}" data-id="${escapeXml(n.id)}" tabindex="0" role="button" aria-label="${name}"><rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="12"/><text>${boxText(n, x, y, nodeW, nodeH, compact)}</text>${badge}</g>`;
  });

  // The arrowhead (#flow-arrow) is one shared <defs> in index.html, so many charts on a page don't repeat its id.
  const cls = `flow-svg ${mini ? 'mini' : 'full'}${project ? ' project' : ''}${compact ? ' compact' : ''}`;
  const hidden = mini ? ' aria-hidden="true"' : '';
  return `<svg class="${cls}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"${hidden}>${lines.join('')}${shapes.join('')}</svg>`;
}

/**
 * What the full view's card shows for a node: its name, `about`, colour (project parts only),
 * state, its files grouped by folder (relative to `cwd`), the nodes it takes from and feeds, and
 * (project parts) what the design check found wrong with it.
 * Each link names the node at its other end and its role (what goes across; null if unsaid).
 * @returns {{ label, about, hue, state, groups: {dir, files}[], from: {label, role}[], to: {label, role}[], warnings: string[] } | null}
 */
export function nodeCard(link, id, cwd = '', { project = false } = {}) {
  const { flow } = link;
  const node = flow.nodes.find((n) => n.id === id);
  if (!node) return null;
  const label = (x) => flow.nodes.find((n) => n.id === x)?.label ?? x;
  const groups = [];
  for (const file of node.files) {
    const rel = cwd && file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
    const cut = rel.lastIndexOf('/') + 1;
    const dir = rel.slice(0, cut);
    let group = groups.find((g) => g.dir === dir);
    if (!group) groups.push((group = { dir, files: [] }));
    group.files.push(rel.slice(cut));
  }
  return {
    label: node.label,
    about: node.about ?? null,
    hue: project ? hueOf(flow, id) : null,
    state: STATE_WORDS[stateOf(id, link)],
    groups,
    from: flow.edges.filter(([a, b]) => b === id && a !== id).map((e) => ({ label: label(e[0]), role: edgeRole(flow, e) })),
    to: flow.edges.filter(([a, b]) => a === id && b !== id).map((e) => ({ label: label(e[1]), role: edgeRole(flow, e) })),
    warnings: project ? designNotes(flow).byNode[id] ?? [] : [],
  };
}

/** The current step's label, or null when the bot isn't on a step of the chart yet. */
export const activeLabel = (link) => link.flow.nodes.find((n) => n.id === link.activeId)?.label ?? null;

/** How each kind of chart is named, and what its lit node means. */
const KINDS = {
  feature: { title: (link) => link.flow.feature, on: (step) => `on: ${step}`, none: 'mapping the flow' },
  project: { title: () => 'Project', on: (part) => `last on: ${part}`, none: 'idle' },
};

/** Caption for a chart of `kind`: its title and a line naming the lit node. */
export function chartCaption(kind, link) {
  const k = KINDS[kind];
  const step = activeLabel(link);
  return { title: k.title(link), line: step ? k.on(step) : k.none };
}

/** How many feeders, and next steps, a dashboard tile names before "+N more". */
export const AROUND_MAX = 3;

/**
 * The lit step with what feeds it and what comes after it: what a dashboard tile shows, big
 * enough to read. With no lit step yet it is the chart's first node, and `waiting` is true.
 * A neighbour linked both ways is only a feeder. `inRole`/`outRole`: what crosses the first edge in/out that names it, else null.
 * @returns {{ current: { id, label, about }, waiting: boolean, prev: { items: { id, label, visited }[], more: number }, next: same, inRole, outRole }}
 */
export function neighborhood(link, max = AROUND_MAX) {
  const { flow } = link;
  const current = flow.nodes.find((n) => n.id === link.activeId) ?? flow.nodes[0];
  const labels = new Map(flow.nodes.map((n) => [n.id, n.label]));
  const visited = new Set(link.visited);
  const ins = flow.edges.filter(([a, b]) => b === current.id && a !== current.id);
  // A two-way neighbour shows once, as a feeder.
  const feeds = new Set(ins.map(([a]) => a));
  const outs = flow.edges.filter(([a, b]) => a === current.id && b !== current.id && !feeds.has(b));
  const side = (edges, end) => {
    const ids = [...new Set(edges.map((e) => e[end]))].filter((id) => labels.has(id));
    return { items: ids.slice(0, max).map((id) => ({ id, label: labels.get(id), visited: visited.has(id) })), more: Math.max(0, ids.length - max) };
  };
  const roleOf = (edges) => edges.map((e) => edgeRole(flow, e)).find(Boolean) ?? null;
  return {
    current: { id: current.id, label: current.label, about: current.about ?? null },
    waiting: current.id !== link.activeId,
    prev: side(ins, 0),
    next: side(outs, 1),
    inRole: roleOf(ins),
    outRole: roleOf(outs),
  };
}

/**
 * The whole chart as a tiny map: a dot per node, a line per edge, the lit node bigger. Shows
 * where a tile's step sits. Numbers and fixed classes only (no chart text), so it is safe as innerHTML.
 */
export function miniMap(link, w = 132, h = 60) {
  const { columns, rows, place, links } = layoutFlow(link.flow.nodes, link.flow.edges);
  const pad = 8;
  const sx = columns > 1 ? (w - 2 * pad) / (columns - 1) : 0;
  const sy = rows > 1 ? (h - 2 * pad) / (rows - 1) : 0;
  const at = (id) => {
    const p = place[id];
    return [columns > 1 ? pad + p.col * sx : w / 2, rows > 1 ? pad + p.row * sy : h / 2].map((v) => +v.toFixed(1));
  };
  const visited = new Set(link.visited);
  const lines = links.map(([a, b]) => `M${at(a).join(' ')}L${at(b).join(' ')}`).join('');
  const dots = link.flow.nodes.map(({ id }) => {
    const [x, y] = at(id);
    const active = id === link.activeId;
    const r = active ? 5 : 3;
    const cls = active ? 'mini-dot active' : visited.has(id) ? 'mini-dot visited' : 'mini-dot';
    return `<rect class="${cls}" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${active ? 2.5 : 1.5}"/>`;
  }).join('');
  return `<svg class="mini-map" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path class="mini-edge" d="${lines}"/>${dots}</svg>`;
}
