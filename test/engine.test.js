import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFingers, applyMove, legalMoves, rateMoves, rearrangeKind, solve,
} from '../js/engine.js';
import { BASE, at } from './helpers.js';

test('hand arithmetic follows the overflow rule', () => {
  assert.equal(addFingers(BASE, 1, 3), 4);
  assert.equal(addFingers(BASE, 1, 4), 0);
  assert.equal(addFingers(BASE, 3, 4), 0);
  assert.equal(addFingers({ ...BASE, overflow: 'wrap' }, 1, 4), 0);
  assert.equal(addFingers({ ...BASE, overflow: 'wrap' }, 3, 4), 2);
});

test('rearrangements are classified by house rule', () => {
  assert.equal(rearrangeKind([1, 3], [2, 2]), 'split');
  assert.equal(rearrangeKind([0, 2], [1, 1]), 'revive');
  assert.equal(rearrangeKind([1, 2], [0, 3]), 'merge');
  assert.equal(rearrangeKind([2, 3], [3, 2]), 'swapLive');
  assert.equal(rearrangeKind([1, 0], [0, 1]), 'swapDead');
  assert.equal(rearrangeKind([2, 2], [2, 2]), null);
});

test('each pass rule enables exactly its own move', () => {
  const passes = (rules, me) => legalMoves(rules, at(me, [1, 1])).filter((m) => m.type === 'rearrange').map((m) => m.hands);
  assert.deepEqual(passes({ ...BASE, swapLive: true }, [2, 3]), [[3, 2]]);
  assert.deepEqual(passes({ ...BASE, swapLive: true }, [1, 0]), []);
  assert.deepEqual(passes({ ...BASE, swapLive: true }, [2, 2]), []);
  assert.deepEqual(passes({ ...BASE, swapDead: true }, [1, 0]), [[0, 1]]);
  assert.deepEqual(passes({ ...BASE, swapDead: true }, [2, 3]), []);
});

test('rearrangement limits are counted', () => {
  const rules = { ...BASE, split: true, limit: 'noconsec' };
  const start = at([1, 3], [1, 3], 1, 1);
  const split = legalMoves(rules, start).find((m) => m.type === 'rearrange');
  const afterSplit = applyMove(rules, start, split);
  assert.equal(afterSplit.opLeft, 0);
  const mine = applyMove(rules, afterSplit, { type: 'hit', from: 0, to: 0 });
  assert.equal(mine.meLeft, 0);
  assert.ok(legalMoves(rules, mine).every((m) => m.type !== 'rearrange'));
  assert.equal(applyMove(rules, mine, { type: 'hit', from: 1, to: 0 }).opLeft, 1);
});

test('moves are rated best first', () => {
  const rank = { win: 0, draw: 1, lose: 2 };
  const rated = rateMoves(solve(BASE), at([1, 2], [1, 1]));
  assert.equal(rated[0].result, 'win');
  assert.equal(rated[0].dist, 6); // moves left after this one
  for (let k = 1; k < rated.length; k++) assert.ok(rank[rated[k - 1].result] <= rank[rated[k].result]);
});
