import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldResetScroll, WIDE_QUERY } from '../client/src/lib/scroll-reset';

test('a new location resets the scroll, a repeat render does not', () => {
  assert.equal(shouldResetScroll(null, '/dashboard/products'), true);
  assert.equal(shouldResetScroll('/dashboard/products', '/dashboard/creators'), true);
  assert.equal(shouldResetScroll('/dashboard/products', '/dashboard/products'), false);
});

test('the More sheet closes at the same breakpoint the tab bar disappears (md = 768px)', () => {
  assert.equal(WIDE_QUERY, '(min-width: 768px)');
});
