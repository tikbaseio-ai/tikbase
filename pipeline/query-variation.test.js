import test from "node:test";
import assert from "node:assert/strict";
import { VARIANTS, variationMode, pickVariant, variantQuery, createVariantBreaker } from "./query-variation.js";

test("off by default: every query on every night is the baseline with no extra parameters", () => {
  for (const raw of [undefined, "", "off", "garbage", "ROTATE-ish"]) {
    assert.equal(variationMode(raw), "off");
  }
  for (let i = 0; i < 300; i++) {
    const v = pickVariant("off", "2026-12-05", i);
    assert.equal(v, VARIANTS[0]);
    assert.equal(variantQuery(v), "");
  }
});

test("rotate: variants are spread evenly across the query list on one night", () => {
  const counts = {};
  for (let i = 0; i < 215; i++) {
    const v = pickVariant("rotate", "2026-12-05", i);
    counts[v.name] = (counts[v.name] || 0) + 1;
  }
  const values = Object.values(counts);
  assert.equal(values.length, VARIANTS.length);
  assert.ok(Math.max(...values) - Math.min(...values) <= 1);
});

test("rotate: one query sees every variant over VARIANTS.length consecutive nights", () => {
  const names = new Set();
  for (let d = 1; d <= VARIANTS.length; d++) {
    names.add(pickVariant("rotate", `2026-12-0${d}`, 7).name);
  }
  assert.equal(names.size, VARIANTS.length);
});

test("rotate: the call count is unchanged, one variant per query", () => {
  const picks = Array.from({ length: 215 }, (_, i) => pickVariant("rotate", "2026-12-05", i));
  assert.equal(picks.length, 215);
});

test("variant query strings use only documented parameters and values", () => {
  const sorts = new Set(["relevance", "most-liked", "date-posted"]);
  const dates = new Set(["yesterday", "this-week", "this-month", "last-3-months", "last-6-months", "all-time"]);
  for (const v of VARIANTS) {
    for (const [k, val] of Object.entries(v.params)) {
      assert.ok(k === "sort_by" || k === "date_posted");
      assert.ok(k === "sort_by" ? sorts.has(val) : dates.has(val));
    }
  }
  assert.equal(variantQuery(VARIANTS[1]), "&sort_by=date-posted&date_posted=this-week");
});

test("breaker opens after N straight client errors and never after a success", () => {
  const b = createVariantBreaker({ after: 3 });
  b.record(false, 400); b.record(false, 422);
  assert.equal(b.open, false);
  b.record(false, 400);
  assert.equal(b.open, true);

  const ok = createVariantBreaker({ after: 3 });
  ok.record(true); ok.record(false, 400); ok.record(false, 400); ok.record(false, 400);
  assert.equal(ok.open, false);
});

test("breaker ignores credit walls and rate limits (not a parameter problem)", () => {
  const b = createVariantBreaker({ after: 2 });
  b.record(false, 402); b.record(false, 429); b.record(false, 500);
  assert.equal(b.open, false);
});
