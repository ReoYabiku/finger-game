// Turns a solved rule set into something a person can learn by playing:
// a small set of "patterns" to remember, and an opponent that leads you through them.

import { applyMove, initialPosition, keyOf, rateMoves } from './engine.js';

/**
 * How strong the opponent plays:
 *  - weak: any legal move, wins included only by luck
 *  - normal: leads you to new patterns, and sometimes overlooks a win it has to work for
 *  - strong: never gives anything away, and picks the replies that are easiest to get wrong
 */
export const LEVELS = ['weak', 'normal', 'strong'];
const OVERLOOK = 0.3;

/** Which seat to take: the winning one, or either when the game is a draw. */
export function verdict(solution) {
  const { result, dist } = solution.lookup(initialPosition(solution.rules));
  if (result === 'win') return { winner: 'first', dist };
  if (result === 'lose') return { winner: 'second', dist };
  return { winner: null, dist };
}

/**
 * Patterns are positions where the learner is to move and the answer matters:
 *  - decided games: every position the winning strategy can run into
 *  - drawn games: every position where the opponent has just thrown the draw away
 * Positions won on the spot are left out, there is nothing to remember there.
 */
export function buildPlan(solution, seat) {
  const { rules, lookup } = solution;
  const start = initialPosition(rules);
  const { winner } = verdict(solution);
  const choice = new Map(); // position key -> key of the chosen next position

  // Moves that only differ by left/right lead to the same key; keep one of each.
  const cache = new Map();
  const distinct = (pos) => {
    const key = keyOf(pos);
    if (!cache.has(key)) {
      const seen = new Set();
      cache.set(key, rateMoves(solution, pos).filter((m) => !seen.has(m.key) && seen.add(m.key)));
    }
    return cache.get(key);
  };

  // How likely a careless opponent is to go wrong after this move.
  const trapRate = (m) => {
    const replies = distinct(m.next);
    return replies.length ? replies.filter((r) => r.result === 'lose').length / replies.length : 0;
  };

  const equallyGood = (pos) => {
    const moves = distinct(pos);
    if (!moves.length) return [];
    const top = moves.filter((m) => m.result === moves[0].result && m.dist === moves[0].dist);
    if (moves[0].result !== 'draw') return top;
    return top.map((m) => [trapRate(m), m]).sort((a, b) => b[0] - a[0]).map(([, m]) => m);
  };

  const chosenKey = (pos) => {
    const key = keyOf(pos);
    return choice.get(key) ?? equallyGood(pos)[0]?.key;
  };

  /** Recommended move for the exact (unsorted) hands on the table. */
  const answer = (pos) => {
    const key = chosenKey(pos);
    return rateMoves(solution, pos).find((m) => m.key === key) ?? null;
  };

  // Same choice as answer(), served from the cache; enough while only keys matter.
  const chosen = (pos) => {
    const key = chosenKey(pos);
    return distinct(pos).find((m) => m.key === key) ?? null;
  };

  const roots = seat === 'first' ? [start] : distinct(start).map((m) => m.next);

  const walk = () => {
    const mine = new Map();
    const stack = [...roots];
    while (stack.length) {
      const pos = stack.pop();
      const key = keyOf(pos);
      if (mine.has(key)) continue;
      const best = chosen(pos);
      if (!best) continue;
      mine.set(key, pos);
      const wonAlready = !winner && best.result === 'win';
      if (wonAlready) continue;
      for (const reply of distinct(best.next)) stack.push(reply.next);
    }
    return mine;
  };

  let mine = walk();
  if (winner === seat) {
    // Several moves are often equally fast. Prefer the ones that keep the set small.
    for (let improved = true; improved;) {
      improved = false;
      for (const [key, pos] of [...mine]) {
        let keep = choice.get(key);
        for (const option of equallyGood(pos)) {
          choice.set(key, option.key);
          const attempt = walk();
          if (attempt.size < mine.size) {
            mine = attempt;
            keep = option.key;
            improved = true;
          }
        }
        if (keep === undefined) choice.delete(key);
        else choice.set(key, keep);
      }
    }
  }

  const patterns = [...mine]
    .map(([key, pos]) => ({ key, pos, ...lookup(pos) }))
    .filter((p) => p.result === 'win' && p.dist > 1)
    .sort((a, b) => b.dist - a.dist || a.key - b.key);
  const patternKeys = new Set(patterns.map((p) => p.key));

  /** Rounds until an unlearned pattern shows up if the learner keeps answering well. */
  const roundsToNew = (from, done) => {
    let layer = [from];
    const seen = new Set();
    for (let depth = 0; layer.length; depth++) {
      const next = [];
      for (const pos of layer) {
        const key = keyOf(pos);
        if (seen.has(key)) continue;
        seen.add(key);
        if (patternKeys.has(key) && !done.has(key)) return depth;
        const best = chosen(pos);
        if (!best) continue;
        for (const reply of distinct(best.next)) next.push(reply.next);
      }
      layer = next;
    }
    return Infinity;
  };

  /** How many of the learner's answers to this move would waste what they have. */
  const pitfalls = (m) => {
    const replies = distinct(m.next);
    return replies.length ? replies.filter((r) => r.result !== replies[0].result).length / replies.length : 0;
  };

  /** The opponent's move. `done` holds the patterns that are already learned. */
  const reply = (pos, done, { level = 'normal', random = Math.random } = {}) => {
    const moves = rateMoves(solution, pos);
    const pick = (list) => list[Math.floor(random() * list.length)];
    if (level === 'weak') return pick(moves);
    if (level === 'strong') {
      const best = moves.filter((m) => m.result === moves[0].result && m.dist === moves[0].dist);
      const most = Math.max(...best.map(pitfalls));
      return pick(best.filter((m) => pitfalls(m) === most));
    }
    if (moves[0].result === 'win') return moves[0].dist > 0 && random() < OVERLOOK ? pick(moves) : moves[0];
    const scored = moves.map((m) => [roundsToNew(m.next, done), m]);
    const nearest = Math.min(...scored.map(([d]) => d));
    if (nearest < Infinity) return pick(scored.filter(([d]) => d === nearest))[1];
    if (moves[0].result === 'draw' && random() > 0.35) return pick(moves.filter((m) => m.result === 'draw'));
    return pick(moves);
  };

  return { seat, winner, patterns, patternKeys, answer, trapRate, reply, next: (pos, move) => applyMove(rules, pos, move) };
}
