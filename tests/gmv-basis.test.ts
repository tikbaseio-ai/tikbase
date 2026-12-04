import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shapeGmv } from '../api/_lib/gmv-view';
import { gmvTag } from '../client/src/lib/source-label';

test('shapeGmv: averaged row keeps N, real delta overrides to measured', () => {
  assert.deepEqual(shapeGmv({ estRevenue: '1200.5', hasRealDelta: false, estimateBasis: 'averaged', averagedOverDays: 12 }),
    { estRevenue: 1200.5, hasRealDelta: false, days: 30, estimateBasis: 'averaged', averagedOverDays: 12 });
  const m = shapeGmv({ estRevenue: 5, hasRealDelta: true, estimateBasis: 'averaged', averagedOverDays: 9 });
  assert.equal(m.estimateBasis, 'measured');
  assert.equal(m.averagedOverDays, null);
});

test('shapeGmv: old rows (no basis) stay unknown; junk days never claim "averaged"', () => {
  const old = shapeGmv({ estRevenue: 10, hasRealDelta: false });
  assert.equal(old.estimateBasis, null);
  assert.equal(old.averagedOverDays, null);
  const junk = shapeGmv({ estRevenue: 10, hasRealDelta: false, estimateBasis: 'averaged', averagedOverDays: 0 });
  assert.equal(junk.estimateBasis, 'heuristic');
  assert.equal(shapeGmv({ estRevenue: 10, estimateBasis: 'bogus' }).estimateBasis, null);
});

test('gmvTag: Averaged over N days only with a positive N and no real delta', () => {
  assert.equal(gmvTag({ hasRealDelta: true }).kind, 'measured');
  const a = gmvTag({ hasRealDelta: false, estimateBasis: 'averaged', averagedOverDays: 12 });
  assert.equal(a.label, 'Averaged over 12 days');
  assert.equal(gmvTag({ estimateBasis: 'averaged', averagedOverDays: 1 }).label, 'Averaged over 1 day');
  assert.deepEqual(gmvTag({ estimateBasis: 'heuristic' }), { kind: 'modeled' });
  assert.deepEqual(gmvTag({ estimateBasis: 'averaged', averagedOverDays: null }), { kind: 'modeled' });
  assert.deepEqual(gmvTag({}), { kind: 'modeled' });
});

test('migration adds both columns and the refresh fills them', () => {
  const sql = readFileSync(new URL('../migrations/manual/2026-12-04-revenue-estimate-basis.sql', import.meta.url), 'utf8');
  assert.match(sql, /add column if not exists estimate_basis text/);
  assert.match(sql, /add column if not exists averaged_over_days integer/);
  assert.match(sql, /insert into product_revenue_30d \(product_id, est_revenue, has_real_delta, estimate_basis, averaged_over_days\)/);
  assert.match(sql, /'estimateBasis', r\.estimate_basis/);
});
