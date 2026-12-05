import test from 'node:test';
import assert from 'node:assert/strict';
import { salesLabel, windowPhrase, pickWindow } from '../client/src/lib/window-label';

test('the label follows the timeframe', () => {
  assert.equal(salesLabel(7), 'Sales this week');
  assert.equal(salesLabel(14), 'Sales, last 2 weeks');
  assert.equal(salesLabel(30), 'Sales, last 30 days');
  assert.equal(salesLabel(90), 'Sales, last 3 months');
  assert.equal(salesLabel(180), 'Sales, last 6 months');
  assert.equal(salesLabel(365), 'Sales, last year');
  assert.equal(salesLabel(45), 'Sales, last 45 days');
  assert.equal(windowPhrase(7), 'this week');
});

test('the shown figure is the ranking window, not a hardcoded 7d', () => {
  const windows = { '14': { revenue: 4_100_000 }, '7': null, '30': null };
  assert.equal(pickWindow(windows, 14)?.revenue, 4_100_000);
  assert.equal(pickWindow(windows, 7), null);
  assert.equal(pickWindow(undefined, 14), undefined);
});
