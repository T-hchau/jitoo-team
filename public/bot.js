// The crew: each session is drawn as Jitoo, a deadpan head with two floating mitten hands and a
// plant growing on top. The pose shows what it's doing (its lane); the plant grows with the context
// used, from a sprout to a big tree, and the tree means "time to wrap up".
// botMarkup is a pure string builder (constant shapes only, no user text), so it is safe
// to use as innerHTML and easy to test. Animations live in style.css (.bot-<lane>).

/** Stable hue (0–359) for a project path, so each project keeps its own bot colour. */
export function hueFor(text) {
  let h = 0;
  for (const ch of String(text ?? '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

/** Context used (%) at which the plant is a big tree and the bot should wrap up. */
export const WRAP_UP_PCT = 60;

/** Plant size by context used, biggest first. Add a stage here and draw it in PLANTS. */
const STAGES = [
  { id: 'tree', min: WRAP_UP_PCT },
  { id: 'bush', min: 45 },
  { id: 'leafy', min: 30 },
  { id: 'sprout', min: 0 },
];

/** The plant stage id for a context percentage; anything unknown is a sprout. */
export function plantStage(contextPct) {
  const pct = Number(contextPct);
  if (!Number.isFinite(pct)) return 'sprout';
  return STAGES.find((s) => pct >= s.min)?.id ?? 'sprout';
}

const FACES = {
  flat: '<path class="feat" d="M47 58 h9 M64 58 h9"/><path class="feat mouth" d="M55 67 h10"/>',
  alarm: '<path class="feat" d="M47 58 h9"/><circle class="feat-dot" cx="68.5" cy="57.5" r="4.6"/><circle class="feat-dot" cx="60" cy="67" r="2.4"/>',
  brow: '<path class="feat" d="M47 58 h9 M64 58 h9"/><path class="feat thin" d="M63 51 l10 -3"/><path class="feat mouth" d="M55 67 q2.5 -2.5 5 0 q2.5 2.5 5 0"/>',
  // -_-' with the sunglasses pushed up on the forehead
  shades: '<path class="feat" d="M47 59 h9 M64 59 h9"/><path class="feat mouth" d="M55 67 h10"/>'
    + '<g class="shades-up"><path class="shades" d="M43 39 h14 v4 a4 4 0 0 1 -4 4 h-6 a4 4 0 0 1 -4 -4z M63 39 h14 v4 a4 4 0 0 1 -4 4 h-6 a4 4 0 0 1 -4 -4z"/><path class="shades-bridge" d="M57 41 h6"/></g>',
  sleepy: '<path class="feat" d="M47 60 h9 M64 60 h9"/><path class="feat mouth" d="M55 67 h10"/>',
};

const hand = (x, y, cls = '') => `<circle class="hand${cls}" cx="${x}" cy="${y}" r="7"/>`;
const HANDS = {
  typing: hand(42, 88, ' tap') + hand(78, 88, ' tap late'),
  flail: hand(22, 44, ' flail') + hand(98, 52, ' flail late'),
  chin: hand(90, 44) + hand(28, 82),
  thumb: hand(28, 82) + '<g class="wave"><circle class="hand" cx="94" cy="76" r="7"/><rect class="hand" x="91" y="62" width="6" height="10" rx="3"/></g>',
  rest: hand(40, 98) + hand(80, 98),
};

const bubble = (cls, mark) => `<g class="bubble${cls}"><rect x="88" y="18" width="26" height="20" rx="8"/><path d="M92 37 l-5 7 l11 -7z"/><text x="101" y="33">${mark}</text></g>`;
const PROPS = {
  keyboard: '<g class="keyboard"><rect class="keys" x="30" y="89" width="60" height="13" rx="4"/><path class="keys-row" d="M35 93.5 h50 M38 98 h44"/></g>',
  drop: '<path class="drop" d="M90 40 q4 6 0 8 q-4 -2 0 -8z"/>',
  bubble: bubble('', '!'),
  ask: bubble(' bubble-ask', '?'),
  sparkle: '<path class="sparkle" d="M98 28 l2 -6 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2z"/>',
  zzz: '<g class="zzz"><text class="z1" x="88" y="40">z</text><text class="z2" x="96" y="31">z</text><text class="z3" x="105" y="22">z</text></g>',
};

// ── The plant ──
// A leaf points right from its stem point; `angle` turns it (negative is up), a left leaf is mirrored.
const LEAF = 'M0 0 q6 -6 13 -1 q-6 6 -13 1z';
const leaf = (x, y, side, angle, size) => {
  const mirror = side === 'l' ? ' scale(-1 1)' : '';
  return `<path class="leaf" transform="translate(${x} ${y})${mirror} rotate(${angle}) scale(${size})" d="${LEAF}"/>`;
};
const pair = (x, y, angle, size) => leaf(x, y, 'l', angle, size) + leaf(x, y, 'r', angle, size);
const blob = (circles) => `<g class="canopy">${circles.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>`;
const flower = (x, y, size = 1) => `<g class="flower" transform="translate(${x} ${y}) scale(${size})">`
  + [[0, -3], [2.9, -0.9], [1.8, 2.4], [-1.8, 2.4], [-2.9, -0.9]].map(([px, py]) => `<circle class="petal" cx="${px}" cy="${py}" r="2.6"/>`).join('')
  + '<circle class="pistil" cx="0" cy="0" r="2"/></g>';

/**
 * Each stage draws its stem/trunk and leaves (tilted by mood) and says where flowers and the
 * "?" curl go: `tops` are flower spots, `curl` is where the curl starts.
 */
const PLANTS = {
  sprout: (tilt) => ({
    body: '<path class="stem" d="M60 42 V31"/>' + pair(60, 32, -35 + tilt, 0.75),
    tops: [[60, 29, 1]], curl: [60, 31],
  }),
  leafy: (tilt) => ({
    body: '<path class="stem" d="M60 42 q-3 -10 0 -20"/>' + pair(59.5, 35, -30 + tilt, 0.85) + pair(60, 25, -40 + tilt, 1),
    tops: [[60, 19, 1.1]], curl: [60, 22],
  }),
  bush: () => ({
    body: '<path class="stem" d="M60 42 V28"/>' + blob([[50, 26, 9], [70, 26, 9], [60, 17, 11], [60, 28, 8]]),
    tops: [[52, 20, 0.9], [68, 19, 0.9], [60, 10, 1]], curl: [68, 12],
  }),
  tree: () => ({
    body: '<path class="trunk" d="M55 42 q3 -8 3 -16 h4 q0 8 3 16z"/><path class="branch" d="M59 32 l-9 -6 M61 30 l9 -7"/>'
      + blob([[40, 22, 11], [80, 22, 11], [48, 11, 10], [72, 11, 10], [60, 14, 13], [50, 26, 9], [70, 26, 9]]),
    tops: [[42, 18, 1], [78, 18, 1], [52, 6, 0.9], [68, 7, 0.9], [60, 16, 1.1]], curl: [84, 14],
  }),
};

// The bot hovers over a ring of light in its lane's colour, with a soft beam up to it.
const GLOW = '<g class="glow"><path class="glow-beam" d="M38 106 L47 84 H73 L82 106z"/>'
  + '<ellipse class="glow-halo" cx="60" cy="106" rx="36" ry="8"/><ellipse class="glow-halo" cx="60" cy="106" rx="27" ry="6"/>'
  + '<ellipse class="glow-ring" cx="60" cy="106" rx="22" ry="4.5"/><ellipse class="glow-core" cx="60" cy="106" rx="12" ry="2.2"/></g>';

/** Pose per lane id (see LANES in overview.js). Add a lane's pose here. */
export const POSES = {
  needs: { face: 'alarm', hands: 'flail', props: ['bubble'], plant: { tilt: -30 } },
  questions: { face: 'brow', hands: 'chin', props: ['ask'], plant: { tilt: 0, curl: true } },
  done: { face: 'shades', hands: 'thumb', props: ['drop', 'sparkle'], plant: { tilt: -10, flower: true } },
  working: { face: 'flat', hands: 'typing', props: ['drop', 'keyboard'], plant: { tilt: 0 } },
  stopped: { face: 'sleepy', hands: 'rest', props: ['zzz'], plant: { tilt: 60 } },
};

function plantMarkup(stage, mood) {
  const plant = PLANTS[stage](mood.tilt);
  const flowers = mood.flower ? plant.tops.map(([x, y, s]) => flower(x, y, s)).join('') : '';
  const [cx, cy] = plant.curl;
  const curl = mood.curl ? `<path class="curl" d="M${cx} ${cy} q7 -1 7 -7 q0 -6 -6 -6 q-5 0 -5 5"/>` : '';
  return `<g class="plant plant-${stage}">${plant.body}${curl}${flowers}</g>`;
}

/**
 * SVG markup for a bot in the given lane, tinted with `hue`, its plant sized by `contextPct`.
 * Unknown lanes get the working pose.
 */
export function botMarkup(laneId, hue = 200, contextPct = 0) {
  const lane = POSES[laneId] ? laneId : 'working';
  const pose = POSES[lane];
  const h = Math.round(Number(hue) || 0) % 360;
  const stage = plantStage(contextPct);
  const props = pose.props.map((p) => PROPS[p]).join('');
  return `<svg class="bot bot-${lane} stage-${stage}" viewBox="0 0 120 120" style="--hue:${h}" aria-hidden="true">`
    + GLOW
    + '<g class="bot-rig"><g class="bot-pose">'
    + plantMarkup(stage, pose.plant)
    + '<rect class="head" x="34" y="40" width="52" height="40" rx="16"/>'
    + '<ellipse class="soil" cx="60" cy="40.5" rx="8" ry="2.6"/>'
    + '<rect class="face" x="41" y="47" width="38" height="26" rx="10"/>'
    + FACES[pose.face]
    + props + HANDS[pose.hands]
    + '</g></g></svg>';
}
