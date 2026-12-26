import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck, provePlans } from './helpers.js';

// Split by limit so that the test runner checks the files in parallel.
test('solver agrees with naive value iteration (limit: none)', () => crossCheck('none'));

test('the plan wins within the promised number of moves (limit: none)', () => assert.ok(provePlans('none') > 0));
