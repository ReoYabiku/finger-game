// Drawing of hands. Fingers are long capsules that slide in and out from behind the palm,
// so raising a finger is a plain CSS transform.

const FINGERS = [
  { x: 68, tip: 34, tilt: -7 }, // index
  { x: 95, tip: 20, tilt: -2 }, // middle
  { x: 122, tip: 32, tilt: 3 }, // ring
  { x: 147, tip: 58, tilt: 9 }, // little
];
const PALM = 'M54 150 Q54 128 76 128 H140 Q161 128 161 150 V196 Q161 236 130 240 H84 Q54 236 54 200 Z';

const capsule = (x, y1, y2, cls) => `<path class="${cls}" d="M${x} ${y1}V${y2}"/>`;

/** Right hand seen from the back, fingers up. CSS mirrors or rotates it as needed. */
export function handSvg() {
  const fingers = FINGERS.map(({ x, tip, tilt }, i) => `
    <g transform="rotate(${tilt} ${x} 170)"><g class="finger" data-finger="${i}" style="--fold:${128 - tip}px">
      ${capsule(x, tip, 168, 'ink')}${capsule(x, tip, 168, 'skin')}
    </g></g>`).join('');
  return `<svg class="hand-svg" viewBox="0 0 210 420" aria-hidden="true" focusable="false">
    <path class="sleeve" d="M66 236H148L160 440H54Z"/>
    <path class="stripe" d="M61 292H153M59 312H155"/>
    <path class="palm-ink" d="${PALM}"/>
    ${fingers}
    <path class="palm" d="${PALM}"/>
    <path class="ink thumb" d="M54 206L70 172"/><path class="skin thumb" d="M54 206L70 172"/>
    <path class="cuff" d="M60 234H154V258H60Z"/>
  </svg>`;
}

/** Tiny tally hand for the pattern cards. */
export function miniHand(x, y, n, flip, cls = '') {
  const bars = [0, 1, 2, 3].map((i) => {
    const up = i < n;
    const bx = -7.5 + i * 5;
    return up ? `<path class="mini-finger" d="M${bx} -4V-15"/>` : '';
  }).join('');
  return `<g class="mini ${n ? '' : 'mini-out'} ${cls}" transform="translate(${x} ${y})${flip ? ' rotate(180)' : ''}">
    ${bars}<rect x="-13" y="-5" width="26" height="18" rx="6"/>
    <text transform="translate(0 4)${flip ? ' rotate(180)' : ''}" dy="4.6">${n}</text></g>`;
}
