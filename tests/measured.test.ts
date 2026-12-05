import test from 'node:test';
import assert from 'node:assert/strict';
import { affiliateText, measuredText } from '../client/src/lib/measured';

test('zero or absent affiliate share is N/A (null), never 0%', () => {
  assert.equal(affiliateText(0), null);
  assert.equal(affiliateText(null), null);
  assert.equal(affiliateText(undefined), null);
  assert.equal(affiliateText(NaN), null);
  assert.equal(affiliateText(0.426), '43%');
  assert.equal(affiliateText(1), '100%');
});

test('nothing measured is N/A (null), never "0% measured"', () => {
  assert.equal(measuredText(0), null);
  assert.equal(measuredText(null), null);
  assert.equal(measuredText(0.634), '63% measured');
  assert.equal(measuredText(1), '100% measured');
});
