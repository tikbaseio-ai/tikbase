import test from "node:test";
import assert from "node:assert/strict";
import {
  extractVideoId, toCount, dedupeCandidates, planVideoWrites, loadExistingVideos, applyVideoUpdates,
} from "./video-freshness.js";

const cand = (over = {}) => ({
  product_id: "p1",
  video_id: "7000000000000000001",
  video_url: "https://www.tiktok.com/@handle/video/7000000000000000001",
  view_count: 1000,
  like_count: 10,
  ...over,
});
const stored = (over = {}) => ({
  id: 1, product_id: "p1", video_id: "7000000000000000001",
  video_url: "https://www.tiktok.com/@handle/video/7000000000000000001",
  view_count: 500, like_count: 5, ...over,
});

test("extractVideoId and toCount", () => {
  assert.equal(extractVideoId("https://www.tiktok.com/@a/video/123456"), "123456");
  assert.equal(extractVideoId("https://www.tiktok.com/@a"), null);
  assert.equal(toCount("1,234"), 1234);
  assert.equal(toCount(0), null);
  assert.equal(toCount(null), null);
  assert.equal(toCount("abc"), null);
});

test("THE BUG: a video seen again with more views raises the stored count", () => {
  const plan = planVideoWrites([cand({ view_count: 90_000, like_count: 4000 })], [stored({ view_count: 5000, like_count: 100 })]);
  assert.equal(plan.inserts.length, 0);
  assert.deepEqual(plan.updates, [{ id: 1, fields: { view_count: 90_000, like_count: 4000 } }]);
});

test("counts never go down and a missing reading changes nothing", () => {
  const plan = planVideoWrites([cand({ view_count: 100, like_count: null })], [stored({ view_count: 5000, like_count: 100 })]);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.unchanged, 1);
});

test("equal counts are unchanged, not rewritten", () => {
  const plan = planVideoWrites([cand({ view_count: 500, like_count: 5 })], [stored()]);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.unchanged, 1);
});

test("only the field that rose is updated", () => {
  const plan = planVideoWrites([cand({ view_count: 400, like_count: 50 })], [stored()]);
  assert.deepEqual(plan.updates[0].fields, { like_count: 50 });
});

test("a new video is an insert", () => {
  const plan = planVideoWrites([cand({ video_id: "7000000000000000009", video_url: "https://www.tiktok.com/@x/video/7000000000000000009" })], [stored()]);
  assert.equal(plan.inserts.length, 1);
  assert.equal(plan.updates.length, 0);
});

test("a stored legacy row with no video_id is matched by its URL (updated, not duplicated)", () => {
  const legacy = stored({ video_id: null, video_url: "https://www.tiktok.com/@other_form/video/7000000000000000001" });
  const plan = planVideoWrites([cand({ view_count: 9999 })], [legacy]);
  assert.equal(plan.inserts.length, 0);
  assert.equal(plan.updates.length, 1);
});

test("same video id on a different product is a separate video", () => {
  const plan = planVideoWrites([cand({ product_id: "p2" })], [stored()]);
  assert.equal(plan.inserts.length, 1);
});

test("duplicates inside one run keep the higher counts", () => {
  const out = dedupeCandidates([cand({ view_count: 10, like_count: 9 }), cand({ view_count: 20, like_count: 1 })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].view_count, 20);
  assert.equal(out[0].like_count, 9);
});

test("a candidate with no video id is dropped, not inserted un-dedupable", () => {
  const out = dedupeCandidates([cand({ video_id: null, video_url: "https://www.tiktok.com/@a" })]);
  assert.equal(out.length, 0);
});

test("loadExistingVideos pages past 1000 rows and throws on a failed page", async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, product_id: "p1" }));
  const calls = [];
  const client = (failAt) => ({
    from() {
      const q = {
        select() { return q; }, in() { return q; }, order() { return q; },
        range(from, to) {
          calls.push([from, to]);
          if (failAt === from) return Promise.resolve({ data: null, error: { message: "boom" } });
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
        },
      };
      return q;
    },
  });
  const got = await loadExistingVideos(client(null), ["p1"]);
  assert.equal(got.length, 1500);
  assert.deepEqual(calls, [[0, 999], [1000, 1999]]);
  await assert.rejects(() => loadExistingVideos(client(1000), ["p1"]), /boom/);
});

test("applyVideoUpdates counts applied and failed, and makes no other call", async () => {
  const seen = [];
  const client = {
    from(table) {
      assert.equal(table, "product_videos");
      return { update(fields) { return { eq(col, id) { seen.push([fields, col, id]); return Promise.resolve({ error: id === 2 ? { message: "x" } : null }); } }; } };
    },
  };
  const r = await applyVideoUpdates(client, [{ id: 1, fields: { view_count: 5 } }, { id: 2, fields: { view_count: 6 } }], 2);
  assert.deepEqual(r, { applied: 1, failed: 1 });
  assert.equal(seen.length, 2);
  assert.ok(seen.every(([, col]) => col === "id"));
});
