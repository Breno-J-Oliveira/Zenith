import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFocus, remainingFocus, toggleFocus } from '../../../../packages/shared/src/focus-clock';

test('focus restores from the clock and ignores elapsed time while paused', () => {
  const start = { taskId: 'example', durationMs: 60000, remainingMs: 60000, until: 61000 };
  const paused = toggleFocus(start, 11000);
  assert.equal(remainingFocus(paused, 130000), 50000);
  const restored = parseFocus(JSON.stringify(toggleFocus(paused, 130000)));
  assert.ok(restored);
  assert.equal(remainingFocus(restored, 175000), 5000);
  assert.equal(remainingFocus(restored, 200000), 0);
  assert.equal(remainingFocus(restored, -10000), 60000);
  assert.equal(parseFocus('corrupt'), null);
  assert.equal(parseFocus(JSON.stringify({ ...start, remainingMs: -1 })), null);
});
