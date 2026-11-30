// Point at a box in a chart to see what it does: its card (what it is, its files, its lines) and a
// chip on each of its lines saying what goes across. One inspector serves the full view and the
// bot view's chart pane; each says where its card goes. Browser only.
import { edgeRole, nodeCard } from './flow.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How far from its line a role chip may sit, nearest first (px). */
const CHIP_DISTANCES = [16, 30, 46, 64, 86, 112, 144];
const GAP = 10;

/** Does rect `a` overlap rect `b` (grown by `pad` on every side)? */
const hits = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
const nodeOf = (target) => target?.closest?.('.flow-node[data-id]') ?? null;
const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) });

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

/** Points along every line of the chart, on screen, so chips can keep off them. */
function linePoints(chart) {
  const points = [];
  for (const path of chart.querySelectorAll('.flow-edge')) {
    const len = path.getTotalLength();
    const ctm = path.getScreenCTM();
    for (let d = 0; d <= len; d += 6) points.push(path.getPointAtLength(d).matrixTransform(ctm));
  }
  return points;
}

/** Spots for a chip, `d` px above, below or beside the line's middle `mid`. */
const nearLine = (mid, w, h, d) => [[mid.x - w / 2, mid.y - d - h], [mid.x - w / 2, mid.y + d], [mid.x + d, mid.y - h / 2], [mid.x - d - w, mid.y - h / 2]];

/**
 * Where a w×h chip for a line through `mid` goes: the nearest spot above, below or beside the
 * line that covers no box, line, card or other chip; else the one covering the least.
 */
function chipSpot(mid, w, h, { boxes, points, taken, bounds, candidates = nearLine }) {
  let best = null;
  for (const d of CHIP_DISTANCES) {
    for (const [x, y] of candidates(mid, w, h, d)) {
      const rect = { left: x, top: y, right: x + w, bottom: y + h };
      if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) continue;
      const cost = boxes.filter((b) => hits(rect, b, 6)).length * 100 + taken.filter((b) => hits(rect, b, 4)).length * 100
        + points.filter((p) => p.x > rect.left - 4 && p.x < rect.right + 4 && p.y > rect.top - 4 && p.y < rect.bottom + 4).length;
      if (cost === 0) return rect;
      if (!best || cost < best.cost) best = { ...rect, cost };
    }
  }
  return best;
}

/**
 * The vertical stretch between `lo` and `hi` that no chip (rects) crosses, for a card of height `h`
 * that would like to start at `want`: the nearest stretch tall enough, else the tallest.
 * @returns {{ start: number, size: number }} where the card goes and how tall it may be (at most `h`)
 */
export function freeStretch(chips, lo, hi, h, want) {
  const stretches = [];
  let from = lo;
  for (const c of [...chips].sort((a, b) => a.top - b.top)) {
    if (c.top - 6 > from) stretches.push([from, c.top - 6]);
    from = Math.max(from, c.bottom + 6);
  }
  if (hi > from) stretches.push([from, hi]);
  if (!stretches.length) return { start: lo, size: hi - lo };
  const fits = stretches.filter(([a, b]) => b - a >= h);
  const [a, b] = fits.length
    ? fits.reduce((best, s) => (Math.abs(Math.min(Math.max(want, s[0]), s[1] - h) - want) < Math.abs(Math.min(Math.max(want, best[0]), best[1] - h) - want) ? s : best))
    : stretches.reduce((best, s) => (s[1] - s[0] > best[1] - best[0] ? s : best));
  const size = Math.min(h, b - a);
  return { start: Math.min(Math.max(want, a), b - size), size };
}

/**
 * The rule for the pane beside the terminal and for the full view: chips and card all sit outside the chart, on the side that faces the terminal (the bot list, in the full view),
 * so nothing covers the chart they explain. Each chip is level with its line (stepping along the
 * edge when another chip is there) with an arrow in to the line; the card goes beyond the chips,
 * level with its box. `side` is where the terminal is ('left' | 'right' | 'above' | 'below'),
 * `view` the chart pane's rect.
 */
export function cardBeside(box, body, view, side) {
  const across = side === 'left' || side === 'right';
  const edge = { left: view.left, right: view.right, above: view.top, below: view.bottom }[side];
  const toward = side === 'left' || side === 'above' ? -1 : 1;
  const room = { left: view.left - body.left, right: body.right - view.right, above: view.top - body.top, below: body.bottom - view.bottom }[side];
  return {
    chipsFirst: true,
    // Where chips may go: just past the chart's edge, stepping sideways from the line's middle. `d` is
    // which distance chipSpot is trying (nearest first): each one is another row further out, so when a
    // row is full of chips the next one goes in the row beyond, never on top of one.
    chipAt(mid, w, h, d) {
      const lift = Math.max(0, CHIP_DISTANCES.indexOf(d)) * ((across ? w : h) + 6);
      const steps = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6].map((k) => k * ((across ? h : w) + 6));
      return steps.map((step) => {
        const out = toward < 0 ? edge - GAP - (across ? w : h) - lift : edge + GAP + lift;
        return across ? [out, mid.y - h / 2 + step] : [mid.x - w / 2 + step, out];
      });
    },
    across,
    bodyTop: body.top,
    bodyBottom: body.bottom,
    maxHeight: across ? body.height - GAP * 2 : room - GAP * 2,
    // Above or below the chart, the chips take some of that room first.
    maxHeightAfter: (used) => (across ? body.height - GAP * 2 : room - GAP * 2 - (used ? used + GAP : 0)),
    // `used`: how far the chips reach out from the chart's edge (0: no chips).
    at(w, h, used = 0) {
      const gap = GAP + (used ? used + GAP : 0);
      const clampX = (x) => Math.min(Math.max(body.left + GAP, x), body.right - w - GAP);
      const clampY = (y) => Math.min(Math.max(body.top + GAP, y), body.bottom - h - GAP);
      if (across) return { left: clampX(toward < 0 ? edge - gap - w : edge + gap), top: clampY(box.top + box.height / 2 - h / 2) };
      return { left: clampX(box.left + box.width / 2 - w / 2), top: clampY(toward < 0 ? edge - gap - h : edge + gap) };
    },
    // How far the placed chips reach out from the chart's edge.
    reach: (rects) => Math.max(0, ...rects.map((r) => toward * ((toward < 0 ? (across ? r.left : r.top) : (across ? r.right : r.bottom)) - edge))),
  };
}

/**
 * Wire a chart for pointing at its boxes.
 *   chart:   the element holding the chart's svg (its boxes are the targets)
 *   body:    the positioned element the card and chips are drawn in (they may leave the chart)
 *   card, roles: the card element, and the chips overlay (a .flow-roles holding an svg g for arrows)
 *   context: () => { link, cwd, project } for the chart shown, or null
 *   cardRule: (boxRect, bodyRect) => cardBeside result
 *   bounds:  (bodyRect, chartRect) => the area chips may use (default: the chart)
 * Returns { show(id, pinned), refresh(), place(), hide(), pinned() }.
 */
export function createInspector({ chart, body, card, roles, context, cardRule, bounds = (_b, view) => view }) {
  let cardId = null;
  let cardPinned = false;

  /**
   * Light up node `id` (null: none), its own lines and the nodes at their other ends; the rest of
   * the chart fades. Each lit line gets a chip with its role (placed by place). Chip text goes in
   * with textContent: bots write it.
   */
  function lightUp(id, flow) {
    const svg = chart.querySelector('svg');
    for (const chip of roles.querySelectorAll('.flow-role')) chip.remove();
    roles.querySelector('svg g').replaceChildren();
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
      const hue = [...edge.classList].find((c) => c.startsWith('hue-'));
      const chip = make('span', `flow-role${hue ? ` ${hue}` : ''}${edge.classList.contains('loop') ? ' loop' : ''}`, roleText(flow, id, from, to, edge.hasAttribute('marker-start')));
      chip.edge = edge;
      roles.append(chip);
    }
    for (const node of svg.querySelectorAll('.flow-node[data-id]')) {
      if (node.dataset.id === id) node.classList.add('carded');
      else if (ends.has(node.dataset.id)) node.classList.add('near');
    }
  }

  /** Show node `id`'s card (null hides it). A pinned card stays when the pointer leaves. */
  function show(id, pinned = false) {
    const ctx = context();
    const box = id && ctx?.link && chart.querySelector(`.flow-node[data-id="${CSS.escape(id)}"]`);
    const info = box && nodeCard(ctx.link, id, ctx.cwd, { project: ctx.project });
    cardId = info ? id : null;
    cardPinned = Boolean(info) && pinned;
    lightUp(info ? id : null, ctx?.link?.flow);
    card.hidden = !info;
    body.classList.toggle('inspecting', Boolean(info)); // lets the page dim what sits behind the card and chips
    if (!info) return;

    const head = make('header');
    head.append(make('strong', '', info.label), make('span', 'flow-card-state', info.state));
    const parts = [head];
    if (info.about) parts.push(make('p', 'flow-card-about', info.about));
    for (const w of info.warnings) parts.push(make('p', 'flow-card-warn', w));
    const links = [...info.from.map((l) => ({ ...l, way: 'from' })), ...info.to.map((l) => ({ ...l, way: 'to' }))];
    if (links.length) {
      const list = make('ul', 'flow-card-links');
      list.append(...links.map(({ label, role, way }) => {
        const li = make('li');
        li.append(make('span', '', way === 'to' ? 'feeds →' : '← takes from'), make('strong', '', label));
        if (role) li.append(make('em', '', role));
        return li;
      }));
      parts.push(list);
    }
    const files = make('div', 'flow-card-files');
    for (const g of info.groups) {
      const list = make('ul');
      list.append(...g.files.map((f) => make('li', '', f)));
      files.append(make('div', 'flow-card-dir', g.dir || './'), list);
    }
    if (!info.groups.length) files.append(make('div', 'flow-card-dir', 'no files yet'));
    parts.push(files, make('footer', '', cardPinned ? 'Pinned · click elsewhere or Esc to close' : 'Click to pin'));
    card.replaceChildren(...parts);
    card.className = `flow-card${info.hue === null ? '' : ` hue-${info.hue}`}${cardPinned ? ' pinned' : ''}`;
    place();
  }

  /** Put the card where the rule says, then each role chip just off the graph, near its line, with an arrow to the line's middle. */
  function place() {
    const box = cardId && chart.querySelector('.flow-node.carded');
    if (!box) return; // redrawn: show places it again
    const bodyRect = body.getBoundingClientRect();
    const view = chart.getBoundingClientRect();
    const rule = cardRule(box.getBoundingClientRect(), bodyRect);
    card.style.maxHeight = `${Math.max(0, rule.maxHeight)}px`;
    const w = card.offsetWidth;
    let h = card.offsetHeight;
    const put = ({ left, top }) => {
      card.style.left = `${left - bodyRect.left}px`;
      card.style.top = `${top - bodyRect.top}px`;
      return { left, top, right: left + w, bottom: top + h };
    };
    // Chips go first, just outside the chart, and the card beyond them.
    if (rule.chipsFirst) {
      const chips = placeChips(bodyRect, view, rule, []);
      const used = rule.reach(chips);
      card.style.maxHeight = `${Math.max(0, rule.maxHeightAfter(used))}px`;
      h = card.offsetHeight;
      const spot = put(rule.at(w, h, used));
      // In a room too narrow to hold the card beside its chips, it takes the free stretch between them (scrolling if need be).
      if (rule.across && chips.some((c) => hits(spot, c, 6))) {
        const gap = freeStretch(chips, rule.bodyTop + GAP, rule.bodyBottom - GAP, h, spot.top);
        card.style.maxHeight = `${Math.max(0, gap.size)}px`;
        h = card.offsetHeight;
        put({ left: spot.left, top: gap.start });
      }
    } else {
      placeChips(bodyRect, view, rule, [put(rule.at(w, h))]);
    }
  }

  /** Put each role chip near its line, with an arrow to the line's middle. `taken`: rects to keep clear of. Returns the chips' rects. */
  function placeChips(bodyRect, view, rule, taken) {
    const chips = [...roles.querySelectorAll('.flow-role')];
    const leaders = roles.querySelector('svg g');
    leaders.replaceChildren();
    const placed = [];
    if (!chips.length) return placed;
    const room = {
      boxes: [...chart.querySelectorAll('.flow-node')].map((n) => n.getBoundingClientRect()),
      points: linePoints(chart),
      taken: [...taken],
      bounds: bounds(bodyRect, view),
      candidates: rule.chipAt ?? nearLine,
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
      placed.push(spot);
      chip.style.left = `${spot.left - bodyRect.left}px`;
      chip.style.top = `${spot.top - bodyRect.top}px`;
      // The arrow runs from the chip's nearest edge to the middle of its line.
      const from = { x: Math.min(Math.max(mid.x, spot.left), spot.right), y: Math.min(Math.max(mid.y, spot.top), spot.bottom) };
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('class', chip.className.replace('flow-role', 'flow-role-leader'));
      for (const [k, v] of Object.entries({ x1: from.x - bodyRect.left, y1: from.y - bodyRect.top, x2: mid.x - bodyRect.left, y2: mid.y - bodyRect.top })) line.setAttribute(k, v);
      line.setAttribute('marker-end', 'url(#role-arrow)');
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('class', line.getAttribute('class'));
      for (const [k, v] of Object.entries({ cx: mid.x - bodyRect.left, cy: mid.y - bodyRect.top, r: 3.5 })) dot.setAttribute(k, v);
      leaders.append(line, dot);
    }
    return placed;
  }

  const hide = () => show(null);
  const toggle = (id) => (cardPinned && id === cardId ? hide() : show(id, true));

  // The card follows the pointer or the keyboard focus, unless a click pinned one.
  chart.addEventListener('pointerover', (e) => {
    const box = nodeOf(e.target);
    if (box && !cardPinned && box.dataset.id !== cardId) show(box.dataset.id);
  });
  chart.addEventListener('pointerout', (e) => {
    if (!cardPinned && nodeOf(e.target) && nodeOf(e.target) !== nodeOf(e.relatedTarget)) hide();
  });
  chart.addEventListener('focusin', (e) => {
    const box = nodeOf(e.target);
    if (box && !cardPinned) show(box.dataset.id);
  });
  chart.addEventListener('focusout', () => { if (!cardPinned) hide(); });
  chart.addEventListener('click', (e) => {
    const box = nodeOf(e.target);
    if (!box) return hide();
    toggle(box.dataset.id);
  });
  chart.addEventListener('keydown', (e) => {
    const box = nodeOf(e.target);
    if (!box || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    toggle(box.dataset.id);
  });
  chart.addEventListener('scroll', place);
  // A click anywhere else in the body lets go of a pinned card.
  body.addEventListener('click', (e) => { if (!chart.contains(e.target) && !card.contains(e.target)) hide(); });

  return { show, hide, place, pinned: () => cardPinned, refresh: () => show(cardId, cardPinned) };
}
