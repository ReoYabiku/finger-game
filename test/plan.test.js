import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPosition, keyOf, legalMoves, rateMoves, solve } from '../js/engine.js';
import { LEVELS, buildPlan, verdict } from '../js/plan.js';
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
        } else pos = plan.reply(pos, done, { random }).next;
        myTurn = !myTurn;
      }
    }
    console.log(`${plan.patterns.length} patterns in ${games} games`, JSON.stringify(rules));
  }
});

test('the strong opponent never gives anything away, and each level is harder than the last', () => {
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const samples = [BASE, { ...BASE, split: true }, { ...BASE, overflow: 'wrap' }, { ...BASE, split: true, revive: true, limit: '1' }];
  for (const rules of samples) {
    const solution = solve(rules);
    for (const seat of ['first', 'second']) {
      const plan = buildPlan(solution, seat);
      // A beginner: finishes when it can, otherwise moves at random.
      const beginner = (pos) => {
        const moves = rateMoves(solution, pos);
        return moves[0].result === 'win' && moves[0].dist === 0 ? moves[0] : moves[Math.floor(random() * moves.length)];
      };
      const score = LEVELS.map((level) => {
        let points = 0; // for the opponent: 1 for a win, 1/2 for an unfinished game
        for (let game = 0; game < 600; game++) {
          let pos = initialPosition(rules);
          let myTurn = seat === 'first';
          let ply = 0;
          for (; ply < 60 && legalMoves(rules, pos).length; ply++) {
            if (myTurn) pos = beginner(pos).next;
            else {
              const move = plan.reply(pos, new Set(), { level, random });
              if (level === 'strong') {
                const [best] = rateMoves(solution, pos);
                assert.deepEqual([move.result, move.dist], [best.result, best.dist]);
              }
              pos = move.next;
            }
            myTurn = !myTurn;
          }
          points += legalMoves(rules, pos).length ? 0.5 : myTurn ? 1 : 0;
        }
        return points / 600;
      });
      console.log(seat, score.map((s) => s.toFixed(2)).join(' < '), JSON.stringify(rules));
      assert.ok(score[0] < score[1] && score[1] < score[2], `levels out of order: ${score}`);
    }
  }
});
