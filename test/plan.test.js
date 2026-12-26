import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPosition, keyOf, legalMoves, solve } from '../js/engine.js';
import { buildPlan, verdict } from '../js/plan.js';
import { BASE } from './helpers.js';

test('following the plan never loses a drawn game, and the opponent shows every pattern', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const samples = [
    BASE, { ...BASE, split: true }, { ...BASE, overflow: 'wrap' }, { ...BASE, swapLive: true }, { ...BASE, swapDead: true },
    { ...BASE, split: true, revive: true }, { ...BASE, split: true, revive: true, limit: '1' },
    { ...BASE, overflow: 'wrap', split: true, revive: true, merge: true, swapLive: true, swapDead: true, selfHit: true },
  ];
  for (const rules of samples) {
    const solution = solve(rules);
    const seat = verdict(solution).winner ?? 'second';
    const plan = buildPlan(solution, seat);
    const done = new Set();
    let games = 0;
    while (done.size < plan.patterns.length) {
      assert.ok(++games < 200, `patterns never completed: ${JSON.stringify(rules)}`);
      let pos = initialPosition(rules);
      let myTurn = seat === 'first';
      for (let ply = 0; ply < 200 && legalMoves(rules, pos).length; ply++) {
        if (myTurn) {
          assert.notEqual(solution.lookup(pos).result, 'lose');
          if (plan.patternKeys.has(keyOf(pos))) done.add(keyOf(pos));
          pos = plan.answer(pos).next;
        } else pos = plan.reply(pos, done, random).next;
        myTurn = !myTurn;
      }
    }
    console.log(`${plan.patterns.length} patterns in ${games} games`, JSON.stringify(rules));
  }
});
