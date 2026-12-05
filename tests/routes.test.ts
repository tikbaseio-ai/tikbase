import test from 'node:test';
import assert from 'node:assert/strict';
import { isNavActive } from '../client/src/lib/nav-active';
import { APP_ALIASES } from '../client/src/lib/route-aliases';

test('Videos is lit on the dashboard root and on /dashboard/videos, and nowhere else', () => {
  assert.equal(isNavActive('/dashboard', '/dashboard/videos'), true);
  assert.equal(isNavActive('/dashboard/videos', '/dashboard/videos'), true);
  assert.equal(isNavActive('/dashboard/products', '/dashboard/videos'), false);
  assert.equal(isNavActive('/dashboard/product/123', '/dashboard/videos'), false);
});

test('detail pages still light their parent destination', () => {
  assert.equal(isNavActive('/dashboard/product/1', '/dashboard/products'), true);
  assert.equal(isNavActive('/dashboard/creator/x', '/dashboard/creators'), true);
});

test('/videos aliases to the real videos route', () => {
  assert.equal(APP_ALIASES['/videos'], '/dashboard/videos');
});
