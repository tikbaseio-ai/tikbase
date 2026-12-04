import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latestSnapshotDate } from '../api/_lib/last-measured';
import { lastMeasuredText, lastMeasuredIsStale } from '../client/src/lib/last-measured';

const now = new Date('2026-12-04T10:00:00Z');

test('latestSnapshotDate picks the newest valid date, ignores junk', () => {
  assert.equal(latestSnapshotDate([{ snapshot_date: '2026-11-30' }, { snapshot_date: '2026-12-03' }, { snapshot_date: '2026-12-01' }]), '2026-12-03');
  assert.equal(latestSnapshotDate([{ snapshot_date: 'nope' }, { snapshot_date: null }]), null);
  assert.equal(latestSnapshotDate([]), null);
  assert.equal(latestSnapshotDate(null), null);
  assert.equal(latestSnapshotDate([{ snapshot_date: '2026-12-03T00:00:00Z' }]), '2026-12-03');
});

test('lastMeasuredText: today, yesterday, days ago, then a date', () => {
  assert.equal(lastMeasuredText('2026-12-04', now), 'Measured today');
  assert.equal(lastMeasuredText('2026-12-03', now), 'Measured yesterday');
  assert.equal(lastMeasuredText('2026-11-29', now), 'Measured 5d ago');
  assert.equal(lastMeasuredText('2026-11-20', now), 'Measured Nov 20');
  assert.equal(lastMeasuredText('2026-08-07', now), 'Measured Aug 7');
});

test('lastMeasuredText: missing, junk and future dates draw nothing', () => {
  assert.equal(lastMeasuredText(null, now), null);
  assert.equal(lastMeasuredText('', now), null);
  assert.equal(lastMeasuredText('soon', now), null);
  assert.equal(lastMeasuredText('2027-01-01', now), null);
});

test('stale after 7 days', () => {
  assert.equal(lastMeasuredIsStale('2026-11-27', now), false);
  assert.equal(lastMeasuredIsStale('2026-11-26', now), true);
  assert.equal(lastMeasuredIsStale(null, now), false);
});

test('migration adds last_measured to product_detail and keeps revenue basis keys', () => {
  const sql = readFileSync(new URL('../migrations/manual/2026-12-04-product-detail-last-measured.sql', import.meta.url), 'utf8');
  assert.match(sql, /'last_measured', coalesce\(p\.last_snapshot_date/);
  assert.match(sql, /'estimateBasis', r\.estimate_basis/);
});
