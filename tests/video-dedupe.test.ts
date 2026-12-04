import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-ignore pipeline JS
import { extractVideoId } from '../pipeline/video-freshness.js';

const sql = readFileSync(new URL('../migrations/manual/2026-12-04-dedupe-product-videos.sql', import.meta.url), 'utf8');

test('migration backs up before deleting, then adds the trigger and the full unique key', () => {
  const backup = sql.indexOf('insert into product_videos_backup_20261204');
  const del = sql.indexOf('delete from product_videos');
  const trg = sql.indexOf('create trigger trg_product_videos_fill_video_id');
  const idx = sql.indexOf('create unique index if not exists uq_product_videos_product_video_full');
  assert.ok(backup > 0 && del > backup, 'backup precedes delete');
  assert.ok(trg > del && idx > trg);
  assert.match(sql, /\(product_id, video_id\)/);
});

test('SQL and JS read the same video id from a URL', () => {
  const urls = [
    'https://www.tiktok.com/@a/video/7123456789012345678',
    'https://www.tiktok.com/@b/video/7123456789012345678?lang=en',
    'https://www.tiktok.com/@c',
  ];
  assert.equal(extractVideoId(urls[0]), '7123456789012345678');
  assert.equal(extractVideoId(urls[1]), '7123456789012345678');
  assert.equal(extractVideoId(urls[2]), null);
  assert.match(sql, /substring\(video_url from 'video\/\(\\d\+\)'\)/);
});
