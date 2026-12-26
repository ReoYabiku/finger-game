// Rules, move generation and exhaustive solver for the finger game ("chopsticks").
// A position is always written from the point of view of the player to move:
//   { me: [l, r], op: [l, r], meLeft, opLeft }
// meLeft / opLeft count how many rearrangements a player may still make.

export const OUT = 5;

export const DEFAULT_RULES = Object.freeze({
  overflow: 'out', // 'out': 5 or more is out / 'wrap': only exactly 5 is out, the excess stays
  split: false, // (1,3) -> (2,2): both hands stay up
  revive: false, // (0,2) -> (1,1): bring a lowered hand back
  merge: false, // (1,2) -> (0,3): gather everything on one hand
  swapLive: false, // (2,3) -> (3,2): effectively a pass
  swapDead: false, // (1,0) -> (0,1): effectively a pass
  selfHit: false, // hit your own other hand
  limit: 'none', // 'none' | 'noconsec' | '1' | '2' | '3'
});

export const REARRANGE_KEYS = ['split', 'revive', 'merge', 'swapLive', 'swapDead'];
export const LIMITS = ['none', 'noconsec', '1', '2', '3'];

export const canRearrange = (rules) => REARRANGE_KEYS.some((k) => rules[k]);

/** Rearrangements available at the start of a game (0 when they are not counted). */
export function initialLeft(rules) {
  if (!canRearrange(rules) || rules.limit === 'none') return 0;
  return rules.limit === 'noconsec' ? 1 : Number(rules.limit);
}

export function initialPosition(rules) {
  const left = initialLeft(rules);
  return { me: [1, 1], op: [1, 1], meLeft: left, opLeft: left };
}

const isOut = (hands) => hands[0] === 0 && hands[1] === 0;
const sameHands = (a, b) =>
  (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

export function addFingers(rules, target, attacker) {
  const sum = target + attacker;
  if (sum < OUT) return sum;
  return rules.overflow === 'wrap' ? sum % OUT : 0;
}

/** Which rule a rearrangement from -> to falls under, or null when nothing changes. */
export function rearrangeKind(from, to) {
  if (from[0] === to[0] && from[1] === to[1]) return null;
  const hadZero = from.includes(0);
  if (sameHands(from, to)) return hadZero ? 'swapDead' : 'swapLive';
  if (hadZero) return 'revive';
  return to.includes(0) ? 'merge' : 'split';
}

/** All legal moves, one per distinct left/right-independent result for rearrangements. */
export function legalMoves(rules, pos) {
  const moves = [];
  if (isOut(pos.me) || isOut(pos.op)) return moves;

  for (const from of [0, 1]) {
    if (!pos.me[from]) continue;
    for (const to of [0, 1]) {
      if (pos.op[to]) moves.push({ type: 'hit', from, to });
    }
  }
  if (rules.selfHit && pos.me[0] && pos.me[1]) {
    moves.push({ type: 'self', from: 0, to: 1 }, { type: 'self', from: 1, to: 0 });
  }

  const counted = rules.limit !== 'none';
  if (canRearrange(rules) && (!counted || pos.meLeft > 0)) {
    const total = pos.me[0] + pos.me[1];
    const seen = new Map();
    for (let l = 0; l < OUT; l++) {
      const r = total - l;
      if (r < 0 || r >= OUT) continue;
      const hands = [l, r];
      const kind = rearrangeKind(pos.me, hands);
      if (!kind || !rules[kind]) continue;
      // (1,3) and (3,1) are the same position: keep the one that moves fewer fingers.
      const key = Math.min(l, r);
      const cost = Math.abs(l - pos.me[0]);
      if (!seen.has(key) || seen.get(key).cost > cost) seen.set(key, { hands, kind, cost });
    }
    for (const { hands, kind } of seen.values()) moves.push({ type: 'rearrange', hands, kind });
  }
  return moves;
}

/** Position after a move, seen by the opponent (who is now to move). */
export function applyMove(rules, pos, move) {
  const me = [...pos.me];
  const op = [...pos.op];
  let { meLeft } = pos;
  if (move.type === 'hit') op[move.to] = addFingers(rules, op[move.to], me[move.from]);
  else if (move.type === 'self') me[move.to] = addFingers(rules, me[move.to], me[move.from]);
  else [me[0], me[1]] = move.hands;

  if (canRearrange(rules) && rules.limit !== 'none') {
    if (move.type === 'rearrange') meLeft -= 1;
    else if (rules.limit === 'noconsec') meLeft = 1;
  }
  return { me: op, op: me, meLeft: pos.opLeft, opLeft: meLeft };
}

/** Left and right never matter for the outcome, so positions are keyed by sorted hands. */
export function keyOf(pos) {
  const h = (p) => Math.min(p[0], p[1]) * OUT + Math.max(p[0], p[1]);
  return ((h(pos.me) * 25 + h(pos.op)) * 4 + pos.meLeft) * 4 + pos.opLeft;
}

/**
 * Retrograde analysis over every position of a rule set.
 * lookup(pos) -> { result: 'win' | 'lose' | 'draw', dist } for the player to move.
 * dist is the number of moves until the game ends with best play (Infinity for draws).
 */
export function solve(rules) {
  const top = initialLeft(rules);
  const pairs = [];
  for (let a = 0; a < OUT; a++) for (let b = a; b < OUT; b++) pairs.push([a, b]);

  const nodes = new Map();
  for (const me of pairs) for (const op of pairs) {
    if (isOut(me) && isOut(op)) continue;
    for (let meLeft = 0; meLeft <= top; meLeft++) for (let opLeft = 0; opLeft <= top; opLeft++) {
      const pos = { me, op, meLeft, opLeft };
      nodes.set(keyOf(pos), { pos, parents: [], open: 0, result: 'draw', dist: Infinity });
    }
  }

  let frontier = [];
  for (const [key, node] of nodes) {
    if (isOut(node.pos.me)) Object.assign(node, { result: 'lose', dist: 0 });
    else if (isOut(node.pos.op)) Object.assign(node, { result: 'win', dist: 0 });
    if (node.dist === 0) { frontier.push(key); continue; }
    const children = new Set(legalMoves(rules, node.pos).map((m) => keyOf(applyMove(rules, node.pos, m))));
    node.open = children.size;
    for (const child of children) nodes.get(child).parents.push(key);
  }

  // Breadth-first by distance: the first proof found for a position is the shortest win
  // or, for a lost position, the longest defence.
  for (let dist = 1; frontier.length; dist++) {
    const next = [];
    for (const key of frontier) {
      const child = nodes.get(key);
      for (const parentKey of child.parents) {
        const parent = nodes.get(parentKey);
        if (parent.result !== 'draw') continue;
        if (child.result === 'lose') Object.assign(parent, { result: 'win', dist });
        else if (--parent.open === 0) Object.assign(parent, { result: 'lose', dist });
        else continue;
        next.push(parentKey);
      }
    }
    frontier = next;
  }

  const lookup = (pos) => {
    const { result, dist } = nodes.get(keyOf(pos));
    return { result, dist };
  };
  return { rules, lookup, size: nodes.size };
}

const FLIP = { win: 'lose', lose: 'win', draw: 'draw' };
const RANK = { win: 0, draw: 1, lose: 2 };

/** Legal moves with their outcome for the mover, best first. */
export function rateMoves(solution, pos) {
  return legalMoves(solution.rules, pos)
    .map((move) => {
      const next = applyMove(solution.rules, pos, move);
      const after = solution.lookup(next);
      return { move, next, key: keyOf(next), result: FLIP[after.result], dist: after.dist };
    })
    .sort((a, b) =>
      RANK[a.result] - RANK[b.result] ||
      (a.result === 'win' ? a.dist - b.dist : a.result === 'lose' ? b.dist - a.dist : 0));
}
