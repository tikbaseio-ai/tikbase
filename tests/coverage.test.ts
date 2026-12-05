import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageText } from '../client/src/lib/coverage';

test('a capped list says it is the top N of the ranked total', () => {
  assert.equal(coverageText(400, 1848, 'creators'), 'Top 400 of 1,848 creators ranked');
  assert.equal(coverageText(400, 56046, 'products'), 'Top 400 of 56,046 products ranked');
});

test('a complete list, or an unknown total, is just the served count', () => {
  assert.equal(coverageText(37, 37, 'products'), '37 products');
  assert.equal(coverageText(400, null, 'products'), '400 products');
  assert.equal(coverageText(400, undefined, 'products'), '400 products');
  assert.equal(coverageText(0, 0, 'creators'), '0 creators');
});
