import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck, provePlans } from './helpers.js';

// Split by limit so that the test runner checks the files in parallel.
test('solver agrees with naive value iteration (limit: 3)', () => crossCheck('3'));

test('the plan wins within the promised number of moves (limit: 3)', () => assert.ok(provePlans('3') > 0));
