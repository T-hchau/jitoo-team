// The crew: each session is drawn as a little robot whose pose shows what it's doing.
// botMarkup is a pure string builder (constant shapes only, no user text), so it is safe
// to use as innerHTML and easy to test. Animations live in style.css (.bot-<lane>).

/** Stable hue (0–359) for a project path, so each project keeps its own bot colour. */
export function hueFor(text) {
  let h = 0;
  for (const ch of String(text ?? '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

const EYES = {
  open: '<g class="eyes"><circle cx="52" cy="43" r="3.8"/><circle cx="68" cy="43" r="3.8"/></g>',
  happy: '<g class="eyes eyes-line"><path d="M48 45 q4 -6 8 0"/><path d="M64 45 q4 -6 8 0"/></g>',
  shut: '<g class="eyes eyes-line"><path d="M48 43 q4 3 8 0"/><path d="M64 43 q4 3 8 0"/></g>',
  wide: '<g class="eyes"><circle cx="52" cy="42" r="4.6"/><circle cx="68" cy="42" r="4.6"/></g>',
};
const MOUTHS = {
  smile: '<path class="mouth" d="M55 50 q5 4 10 0"/>',
  grin: '<path class="mouth" d="M53 49 q7 7 14 0"/>',
  flat: '<path class="mouth" d="M56 51 h8"/>',
  oh: '<circle class="mouth mouth-o" cx="60" cy="51" r="2.6"/>',
};
const ARMS = {
  typing: '<path class="arm arm-l" d="M44 70 L36 84"/><path class="arm arm-r" d="M76 70 L84 84"/>',
  wave: '<path class="arm arm-l" d="M44 70 L33 82"/><path class="arm arm-r arm-wave" d="M76 70 L90 54"/>',
  up: '<path class="arm arm-l arm-up" d="M44 70 L30 56"/><path class="arm arm-r arm-up" d="M76 70 L90 56"/>',
  rest: '<path class="arm arm-l" d="M44 70 L38 86"/><path class="arm arm-r" d="M76 70 L82 86"/>',
};
const PROPS = {
  laptop: '<g class="laptop"><path class="laptop-lid" d="M38 74 h44 v14 h-44z"/><path class="laptop-base" d="M32 88 h56 l-4 5 h-48z"/><path class="laptop-glow" d="M41 77 h38 v8 h-38z"/></g>',
  bubble: '<g class="bubble"><rect x="82" y="2" width="34" height="24" rx="10"/><path d="M88 25 l-6 8 l13 -8z"/><text x="99" y="20">!</text></g>',
  ask: '<g class="bubble bubble-ask"><rect x="82" y="2" width="34" height="24" rx="10"/><path d="M88 25 l-6 8 l13 -8z"/><text x="99" y="20">?</text></g>',
  zzz:'<g class="zzz"><text class="z1" x="86" y="26">z</text><text class="z2" x="95" y="16">z</text><text class="z3" x="104" y="8">z</text></g>',
  sparkle: '<g class="sparkle"><path d="M98 18 l2 -6 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2z"/></g>',
};

/** Pose per lane id (see LANES in overview.js). Add a lane's pose here. */
export const POSES = {
  needs: { eyes: 'wide', mouth: 'oh', arms: 'up', props: ['bubble'] },
  questions: { eyes: 'open', mouth: 'smile', arms: 'wave', props: ['ask'] },
  done: { eyes: 'happy', mouth: 'grin', arms: 'wave', props: ['sparkle'] },
  working: { eyes: 'open', mouth: 'flat', arms: 'typing', props: ['laptop'] },
  stopped: { eyes: 'shut', mouth: 'flat', arms: 'rest', props: ['zzz'] },
};

/** SVG markup for a bot in the given lane, tinted with `hue`. Unknown lanes get the working pose. */
export function botMarkup(laneId, hue = 200) {
  const lane = POSES[laneId] ? laneId : 'working';
  const pose = POSES[lane];
  const h = Math.round(Number(hue) || 0) % 360;
  const behind = pose.props.filter((p) => p !== 'laptop').map((p) => PROPS[p]).join('');
  const front = pose.props.includes('laptop') ? PROPS.laptop : '';
  return `<svg class="bot bot-${lane}" viewBox="0 0 120 100" style="--hue:${h}" aria-hidden="true">`
    + '<ellipse class="bot-shadow" cx="60" cy="95" rx="28" ry="4"/>'
    + behind
    + '<g class="bot-rig">'
    + '<line class="antenna" x1="60" y1="13" x2="60" y2="24"/><circle class="antenna-tip" cx="60" cy="10" r="4.5"/>'
    + '<rect class="ear" x="29" y="36" width="7" height="14" rx="3"/><rect class="ear" x="84" y="36" width="7" height="14" rx="3"/>'
    + '<rect class="head" x="34" y="23" width="52" height="38" rx="15"/>'
    + '<rect class="face" x="41" y="30" width="38" height="25" rx="10"/>'
    + EYES[pose.eyes] + MOUTHS[pose.mouth]
    + '<rect class="torso" x="43" y="63" width="34" height="25" rx="9"/><circle class="chest" cx="60" cy="75" r="4"/>'
    + ARMS[pose.arms]
    + '</g>'
    + front
    + '</svg>';
}
