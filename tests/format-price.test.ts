import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice, formatMoney } from '../client/src/lib/format';

test('unit prices over $999 get a thousands separator', () => {
  assert.equal(formatPrice(9878.7), '$9,878.70');
  assert.equal(formatPrice(1000), '$1,000.00');
  assert.equal(formatPrice(999.99), '$999.99');
  assert.equal(formatPrice(38.94), '$38.94');
  assert.equal(formatPrice(1234567.5), '$1,234,567.50');
});

test('formatMoney (totals) is unchanged', () => {
  assert.equal(formatMoney(4_100_000), '$4.1M');
  assert.equal(formatMoney(2500), '$2.5K');
});
