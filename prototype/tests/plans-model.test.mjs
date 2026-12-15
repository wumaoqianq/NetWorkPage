import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPlanBucket,
  computeLocalNextDueIso,
  computeOverdueFingerprint,
  computePlanSummary,
  formatRelativeDue,
  planDockStorageKey,
  planOverdueAckStorageKey,
} from '../src/plans-model.js';

test('classifyPlanBucket distinguishes overdue, today, upcoming, later, nodue, and done', () => {
  const now = new Date('2026-12-15T10:00:00').getTime();
  assert.equal(classifyPlanBucket({ status: 'todo', dueAt: new Date('2026-12-15T09:00:00').toISOString() }, now), 'overdue');
  assert.equal(classifyPlanBucket({ status: 'todo', dueAt: new Date('2026-12-15T20:00:00').toISOString() }, now), 'today');
  assert.equal(classifyPlanBucket({ status: 'todo', dueAt: new Date('2026-12-18T12:00:00').toISOString() }, now), 'upcoming');
  assert.equal(classifyPlanBucket({ status: 'todo', dueAt: new Date('2027-01-10T12:00:00').toISOString() }, now), 'later');
  assert.equal(classifyPlanBucket({ status: 'todo', dueAt: null }, now), 'nodue');
  assert.equal(classifyPlanBucket({ status: 'done', dueAt: new Date('2026-12-10T09:00:00').toISOString() }, now), 'done');
});

test('formatRelativeDue highlights overdue durations accurately', () => {
  const now = new Date('2026-12-15T12:00:00').getTime();
  const overdueHours = formatRelativeDue(new Date('2026-12-15T09:00:00').toISOString(), now, false);
  assert.equal(overdueHours.overdue, true);
  assert.equal(overdueHours.tone, 'danger');
  assert.match(overdueHours.label, /已逾期 3 小时/);

  const overdueDays = formatRelativeDue(new Date('2026-12-13T10:00:00').toISOString(), now, false);
  assert.match(overdueDays.label, /已逾期 2 天/);
});

test('computeLocalNextDueIso advances multi-day overdue daily tasks into the future', () => {
  const now = new Date('2026-12-15T12:00:00').getTime();
  const oldDue = new Date('2026-12-10T18:00:00').toISOString();
  const nextIso = computeLocalNextDueIso(oldDue, 'daily', now);
  assert.ok(new Date(nextIso).getTime() > now);
});

test('storage keys and overdue fingerprints isolate accounts strictly', () => {
  const dockA = planDockStorageKey('https://example.com', 101, false);
  const dockB = planDockStorageKey('https://example.com', 202, false);
  const dockDemo = planDockStorageKey('https://example.com', 101, true);
  assert.notEqual(dockA, dockB);
  assert.notEqual(dockA, dockDemo);

  const ackA = planOverdueAckStorageKey('https://example.com', 101, false);
  const ackB = planOverdueAckStorageKey('https://example.com', 202, false);
  assert.notEqual(ackA, ackB);

  const fp1 = computeOverdueFingerprint([{ id: 'b', dueAt: '2' }, { id: 'a', dueAt: '1' }]);
  const fp2 = computeOverdueFingerprint([{ id: 'a', dueAt: '1' }, { id: 'b', dueAt: '2' }]);
  assert.equal(fp1, fp2);
});

test('computePlanSummary counts active, overdue, today, doing, and done correctly', () => {
  const now = new Date('2026-12-15T10:00:00').getTime();
  const summary = computePlanSummary([
    { id: '1', status: 'todo', dueAt: new Date('2026-12-14T10:00:00').toISOString() },
    { id: '2', status: 'doing', dueAt: new Date('2026-12-15T18:00:00').toISOString() },
    { id: '3', status: 'done', dueAt: new Date('2026-12-14T10:00:00').toISOString() },
  ], now);
  assert.deepEqual(summary, { total: 3, active: 2, overdue: 1, today: 1, doing: 1, upcoming: 0, done: 1 });
});
