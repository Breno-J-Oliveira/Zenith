import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reservedMinutesForDay, type CapacityEvent } from '../../../../packages/shared/src/day-capacity';

const date = '2026-12-14';
function interval(start: string, end: string, extra: Partial<CapacityEvent> = {}): CapacityEvent {
  return { type: 'routine', start, end, ...extra };
}

test('daily capacity clips both midnight boundaries and ignores intervals outside the day', () => {
  assert.equal(reservedMinutesForDay(date, [interval('2026-12-14T23:30:00', '2026-12-15T01:30:00')]), 30);
  assert.equal(reservedMinutesForDay(date, [interval('2026-12-13T23:30:00', '2026-12-14T01:30:00')]), 90);
  assert.equal(reservedMinutesForDay(date, [
    interval('2026-12-13T23:30:00', '2026-12-14T00:00:00'),
    interval('2026-12-15T00:00:00', '2026-12-15T01:30:00'),
  ]), 0);
  assert.equal(reservedMinutesForDay(date, [interval('2026-12-13T23:30:00', '2026-12-15T01:30:00')]), 1440);
});

test('daily capacity unions overlapping and nested routines and appointments only once', () => {
  assert.equal(reservedMinutesForDay(date, [
    interval(date + 'T10:00:00', date + 'T11:00:00'),
    interval(date + 'T09:00:00', date + 'T10:30:00', { type: 'appointment' }),
    interval(date + 'T09:15:00', date + 'T09:45:00'),
    interval(date + 'T11:00:00', date + 'T11:30:00'),
    interval(date + 'T13:00:00', date + 'T13:30:00'),
  ]), 180);
});

test('daily capacity ignores completed, task, unknown, reversed and malformed intervals', () => {
  assert.equal(reservedMinutesForDay(date, [
    interval(date + 'T09:00:00', date + 'T10:00:00', { done: true }),
    interval(date + 'T09:00:00', date + 'T10:00:00', { type: 'task' }),
    interval(date + 'T09:00:00', date + 'T10:00:00', { type: 'unknown' }),
    interval(date + 'T10:00:00', date + 'T09:00:00'),
    interval(date + 'T09:00:00', date + 'T09:00:00'),
    interval('invalid', date + 'T10:00:00'),
    interval(date + 'T09:00:00\n', date + 'T10:00:00'),
    interval(date + 'T09:00:00', 'invalid'),
    interval(date + 'T24:00:00', '2026-12-15T01:00:00'),
    interval('2026-02-30T09:00:00', date + 'T10:00:00'),
    { type: 'routine' },
  ]), 0);
  assert.equal(reservedMinutesForDay('2026-02-30', []), 0);
});

test('daily capacity uses civil fields independently of explicit grid offset and host timezone', () => {
  assert.equal(reservedMinutesForDay(date, [interval(date + 'T23:30:00-03:00', '2026-12-15T00:30:00-03:00')]), 30);
});
