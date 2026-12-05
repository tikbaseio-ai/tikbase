import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeCreator, handleFromKey } from '../api/_lib/creator-fallback';

test('a key with videos but no creators row gets an identity from its videos', () => {
  const c = synthesizeCreator('mayahome02', [{ author_name: null }, { author_name: 'Maya Home' }], 3, 2);
  assert.ok(c);
  assert.equal(c.display_name, 'Maya Home');
  assert.equal(c.handle, 'mayahome02');
  assert.equal(c.videos_count, 3);
  assert.equal(c.products_count, 2);
  assert.equal(c.first_seen, null);
});

test('without an author_name the display name falls back to the key', () => {
  const c = synthesizeCreator('thedonofdeals', [{ author_name: '  ' }], 1, 1);
  assert.equal(c?.display_name, 'thedonofdeals');
});

test('numeric id keys never get a fabricated handle', () => {
  assert.equal(handleFromKey('id:123456789'), null);
  const c = synthesizeCreator('id:123456789', [], 4, 1);
  assert.equal(c?.handle, null);
  assert.equal(c?.display_name, 'id:123456789');
});

test('a key with no videos is still unknown', () => {
  assert.equal(synthesizeCreator('nobody', [], 0, 0), null);
});
