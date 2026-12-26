import assert from 'node:assert/strict';
import {
  REARRANGE_KEYS, applyMove, initialLeft, initialPosition, keyOf, legalMoves, solve,
} from '../js/engine.js';
import { buildPlan, verdict } from '../js/plan.js';

export const BASE = {
  overflow: 'out', split: false, revive: false, merge: false, swapLive: false, swapDead: false, selfHit: false, limit: 'none',
};
export const at = (me, op, meLeft = 0, opLeft = 0) => ({ me, op, meLeft, opLeft });

export function* rulesWithLimit(limit) {
  for (const overflow of ['out', 'wrap']) for (const selfHit of [false, true]) {
    for (let mask = 0; mask < 32; mask++) {
      if (!mask && limit !== 'none') continue;
      const rules = { overflow, selfHit, limit };
      REARRANGE_KEYS.forEach((k, i) => { rules[k] = Boolean((mask >> i) & 1); });
      yield rules;
    }
  }
}

/** Compares the solver with a naive value iteration on unsorted hands. */
export function crossCheck(limit) {
  for (const rules of rulesWithLimit(limit)) {
    const top = initialLeft(rules);
    const states = [];
    for (let i = 0; i < 625; i++) for (let ml = 0; ml <= top; ml++) for (let ol = 0; ol <= top; ol++) {
      const d = [Math.floor(i / 125), Math.floor(i / 25) % 5, Math.floor(i / 5) % 5, i % 5];
      if (d[0] + d[1] === 0 && d[2] + d[3] === 0) continue;
      states.push(at([d[0], d[1]], [d[2], d[3]], ml, ol));
    }
    const id = (p) => [p.me, p.op, p.meLeft, p.opLeft].join();
    const value = new Map();
    for (const p of states) {
      if (p.me[0] + p.me[1] === 0) value.set(id(p), -1);
      else if (p.op[0] + p.op[1] === 0) value.set(id(p), 1);
    }
    const kids = new Map(states.map((p) => [id(p), legalMoves(rules, p).map((m) => id(applyMove(rules, p, m)))]));
    for (let changed = true; changed;) {
      changed = false;
      for (const [k, children] of kids) {
        if (value.has(k)) continue;
        if (children.some((c) => value.get(c) === -1)) value.set(k, 1);
        else if (children.every((c) => value.get(c) === 1)) value.set(k, -1);
        else continue;
        changed = true;
      }
    }
    const solution = solve(rules);
    const name = { 1: 'win', '-1': 'lose', undefined: 'draw' };
    for (const p of states) assert.equal(solution.lookup(p).result, name[value.get(id(p))], JSON.stringify([rules, p]));
  }
}

/** Plays the plan against every possible defence and returns how many rule sets were decided. */
export function provePlans(limit) {
  let decided = 0;
  for (const rules of rulesWithLimit(limit)) {
    const solution = solve(rules);
    const { winner, dist } = verdict(solution);
    if (!winner) continue;
    decided++;
    const plan = buildPlan(solution, winner);
    const longest = new Map();
    const mine = (pos) => {
      const key = keyOf(pos);
      if (longest.has(key)) return longest.get(key);
      const best = plan.answer(pos);
      const replies = legalMoves(rules, best.next);
      const n = 1 + (replies.length ? 1 + Math.max(...replies.map((m) => mine(applyMove(rules, best.next, m)))) : 0);
      longest.set(key, n);
      return n;
    };
    const start = initialPosition(rules);
    const total = winner === 'first'
      ? mine(start)
      : 1 + Math.max(...legalMoves(rules, start).map((m) => mine(applyMove(rules, start, m))));
    assert.equal(total, dist, JSON.stringify(rules));
  }
  return decided;
}
