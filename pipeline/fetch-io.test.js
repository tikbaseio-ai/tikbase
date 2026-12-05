/**
 * The database layer, against a recording fake. Nothing here talks to a real
 * database. What matters: a missing migration is detected once and the run
 * carries on, and the best-effort writers never throw.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  caps, isMissingSchema, probeSchema, postedAtMs, recordViewSnapshots, persistTierState,
  loadProducts, attachReadings, loadKalodataIds,
} from "./fetch-io.js";

const reset = (over = {}) => Object.assign(caps, { probed: false, tierState: false, snapshotSource: false, viewSnapshots: false }, over);

// A fake client whose tables answer from a script: { table: { select: error|null, upsert: error|null } }
function fake(script = {}) {
  const calls = [];
  const client = {
    calls,
    from(table) {
      const t = script[table] || {};
      const chain = {
        select(cols) { calls.push({ table, op: "select", cols }); return { limit: async () => ({ data: [], error: t.select ?? null }) }; },
        upsert(rows, opts) { calls.push({ table, op: "upsert", rows, opts }); return Promise.resolve({ error: t.upsert ?? null }); },
        update(fields) { calls.push({ table, op: "update", fields }); return { in: async (col, ids) => { calls.push({ table, op: "in", ids }); return { error: t.update ?? null }; } }; },
      };
      return chain;
    },
  };
  return client;
}
const missingCol = { code: "42703", message: 'column products.fetch_tier does not exist' };
const missingTable = { code: "PGRST205", message: "Could not find the table 'public.video_view_snapshots' in the schema cache" };

test("isMissingSchema recognises a missing column or table and nothing else", () => {
  assert.equal(isMissingSchema(missingCol), true);
  assert.equal(isMissingSchema(missingTable), true);
  assert.equal(isMissingSchema({ code: "PGRST204", message: "Could not find the 'source' column of 'product_snapshots' in the schema cache" }), true);
  assert.equal(isMissingSchema({ code: "57014", message: "canceling statement due to statement timeout" }), false);
  assert.equal(isMissingSchema(null), false);
});

test("probeSchema detects each missing piece once and logs it", async () => {
  reset();
  const logs = [];
  const client = fake({ products: { select: missingCol }, video_view_snapshots: { select: missingTable } });
  await probeSchema(client, (m) => logs.push(m));
  assert.equal(caps.tierState, false);
  assert.equal(caps.snapshotSource, true);
  assert.equal(caps.viewSnapshots, false);
  assert.equal(client.calls.length, 3, "one probe per piece, no more");
  assert.match(logs.join("\n"), /not fully applied/);
  assert.match(logs.join("\n"), /tier columns/);
  assert.match(logs.join("\n"), /view history/);
});

test("probeSchema with the migration applied turns everything on", async () => {
  reset();
  await probeSchema(fake(), () => {});
  assert.deepEqual([caps.tierState, caps.snapshotSource, caps.viewSnapshots], [true, true, true]);
});

test("a probe that fails for another reason leaves the feature off", async () => {
  reset();
  const logs = [];
  await probeSchema(fake({ products: { select: { code: "08006", message: "connection failure" } } }), (m) => logs.push(m));
  assert.equal(caps.tierState, false);
  assert.match(logs.join("\n"), /schema probe on products failed/);
});

test("persistTierState writes nothing and does not throw without the columns", async () => {
  reset({ tierState: false });
  const client = fake();
  const out = await persistTierState(client, [{ id: "1", stateChanged: true, next: { tier: "T1" } }], () => {});
  assert.equal(out.written, 0);
  assert.equal(client.calls.length, 0);
});

test("persistTierState groups identical state into one update and turns itself off if the column vanishes", async () => {
  reset({ tierState: true });
  const mk = (id, tier) => ({ id, stateChanged: true, next: { tier, tierSince: "2026-12-05", belowRuns: 0, lastDemotedAt: null, checkedOn: "2026-12-05" } });
  const client = fake();
  const out = await persistTierState(client, [mk("1", "T1"), mk("2", "T1"), mk("3", "T2"), { id: "4", stateChanged: false, next: {} }], () => {});
  assert.equal(out.written, 3);
  assert.equal(client.calls.filter((c) => c.op === "update").length, 2, "two distinct states, two updates");
  reset({ tierState: true });
  const logs = [];
  await persistTierState(fake({ products: { update: missingCol } }), [mk("1", "T1")], (m) => logs.push(m));
  assert.equal(caps.tierState, false);
  assert.match(logs.join(""), /went missing/);
});

test("postedAtMs reads posted_at, else the unix seconds in the video id", () => {
  assert.equal(postedAtMs({ posted_at: "2026-12-01T00:00:00Z" }), Date.UTC(2026, 11, 1));
  const secs = Date.UTC(2026, 10, 20) / 1000;
  const id = String((BigInt(secs) << 32n) + 12345n);
  assert.equal(postedAtMs({ video_id: id }, Date.UTC(2026, 11, 5)), secs * 1000);
  assert.ok(Number.isNaN(postedAtMs({ video_id: "123" })));
  assert.ok(Number.isNaN(postedAtMs({})));
});

test("recordViewSnapshots writes one row per video (the larger count), skips junk, and is a no-op when the table is absent", async () => {
  reset({ viewSnapshots: true });
  const client = fake();
  const n = await recordViewSnapshots(client, [
    { video_id: "7000000000000000001", view_count: 100 },
    { video_id: "7000000000000000001", view_count: 250 },
    { video_id: "7000000000000000002", view_count: 0 },
    { video_id: null, view_count: 5 },
  ], "2026-12-05");
  assert.equal(n, 1);
  const up = client.calls.find((c) => c.op === "upsert");
  assert.deepEqual(up.rows, [{ video_id: "7000000000000000001", snapshot_date: "2026-12-05", view_count: 250 }]);
  assert.equal(up.opts.onConflict, "video_id,snapshot_date");
  reset({ viewSnapshots: false });
  const idle = fake();
  assert.equal(await recordViewSnapshots(idle, [{ video_id: "1", view_count: 5 }], "2026-12-05"), 0);
  assert.equal(idle.calls.length, 0);
});

test("recordViewSnapshots drops old videos when a max age is set, and degrades if the table goes missing", async () => {
  reset({ viewSnapshots: true });
  const now = Date.parse("2026-12-05T12:00:00Z");
  const oldId = String((BigInt(Math.floor((now - 200 * 86400000) / 1000)) << 32n));
  const newId = String((BigInt(Math.floor((now - 3 * 86400000) / 1000)) << 32n));
  const client = fake();
  await recordViewSnapshots(client, [{ video_id: oldId, view_count: 9 }, { video_id: newId, view_count: 9 }], "2026-12-05", { maxAgeDays: 90 });
  assert.deepEqual(client.calls.find((c) => c.op === "upsert").rows.map((r) => r.video_id), [newId]);
  reset({ viewSnapshots: true });
  const logs = [];
  const n = await recordViewSnapshots(fake({ video_view_snapshots: { upsert: missingTable } }), [{ video_id: newId, view_count: 9 }], "2026-12-05", { log: (m) => logs.push(m) });
  assert.equal(n, 0);
  assert.equal(caps.viewSnapshots, false);
  assert.match(logs.join(""), /not written/);
});

// A query builder that returns scripted pages in order and ignores the filters:
// it checks that the loaders walk every page, stop on a short page, and fold the
// rows correctly. (The filters themselves are PostgREST's to apply.)
function paged(pages, seen = []) {
  let i = 0;
  const q = {
    select(cols) { seen.push({ cols }); return q; },
    gt() { return q; }, gte() { return q; }, eq() { return q; }, or(f) { seen.push({ or: f }); return q; },
    not() { return q; }, order() { return q; },
    limit: async () => ({ data: pages[i++] ?? [], error: null }),
  };
  return { from: () => q };
}
const full = (n, f) => Array.from({ length: n }, (_, k) => f(k));

test("loadProducts reads every page (a full page means there may be more)", async () => {
  reset({ tierState: true });
  const rows = (a, n) => full(n, (k) => ({
    product_id: String(a + k), created_at: "2026-11-01", niche_slug: "n", sale_price: 5, sold_count: 9,
    last_snapshot_date: "2026-12-04", fetch_tier: k === 0 ? "T2" : null, tier_since: "2026-11-02", tier_below_runs: 1,
  }));
  const m = await loadProducts(paged([rows(1000, 1000), rows(5000, 3)]));
  assert.equal(m.size, 1003);
  assert.equal(m.get("1000").state.tier, "T2");
  assert.equal(m.get("1000").state.belowRuns, 1);
  assert.deepEqual(m.get("1001").state, {}, "no stored tier means no state");
});

test("attachReadings keeps the newest four readings per product and derives the last detail date", async () => {
  reset({ snapshotSource: true });
  const cands = new Map([["1", { id: "1", readings: [], lastDetailDate: null }], ["2", { id: "2", readings: [], lastDetailDate: null }]]);
  const day = (n) => `2026-11-${String(n).padStart(2, "0")}`;
  const page = [
    ...[1, 2, 3, 4, 5, 6].map((n) => ({ product_id: "1", snapshot_date: day(n), sold_count: n * 10, sale_price: 5, source: "detail" })),
    { product_id: "2", snapshot_date: day(3), sold_count: 5, sale_price: 5, source: "detail" },
    { product_id: "2", snapshot_date: day(9), sold_count: 9, sale_price: 5, source: "search" },
    { product_id: "999", snapshot_date: day(9), sold_count: 9, sale_price: 5, source: "detail" }, // not a candidate
  ];
  const n = await attachReadings(paged([page]), cands, "2026-12-05");
  assert.equal(n, 9);
  assert.deepEqual(cands.get("1").readings.map((r) => r.date), [day(3), day(4), day(5), day(6)]);
  assert.equal(cands.get("1").lastDetailDate, day(6));
  assert.equal(cands.get("2").lastDetailDate, day(3), "a search reading is not a detail reading");
});

test("without the source column the stored cursor stands in for the last detail date", async () => {
  reset({ snapshotSource: false });
  const cands = new Map([["1", { id: "1", readings: [], lastDetailDate: null, lastSnapshotDate: "2026-12-02" }]]);
  await attachReadings(paged([[{ product_id: "1", snapshot_date: "2026-11-30", sold_count: 5, sale_price: 5 }]]), cands, "2026-12-05");
  assert.equal(cands.get("1").lastDetailDate, "2026-12-02");
});

test("a failed page throws instead of returning a partial read", async () => {
  reset({ snapshotSource: false });
  const bad = { from: () => { const q = { select: () => q, gt: () => q, gte: () => q, or: () => q, order: () => q, limit: async () => ({ data: null, error: { message: "timeout" } }) }; return q; } };
  await assert.rejects(attachReadings(bad, new Map(), "2026-12-05"), /recent snapshots failed/);
});

test("Kalodata ids: a missing table turns the score term off instead of failing the run", async () => {
  const bad = { from: () => { const q = { select: () => q, eq: () => q, gte: () => q, not: () => q, order: () => q, limit: async () => ({ data: null, error: missingTable }) }; return q; } };
  const logs = [];
  const ids = await loadKalodataIds(bad, "2026-12-05", (m) => logs.push(m));
  assert.equal(ids.size, 0);
  assert.match(logs.join(""), /Kalodata-listed ids unavailable/);
});
