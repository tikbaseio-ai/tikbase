/**
 * The tiered fetch scheduler, as pure functions. No network, no database.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  stableHash, phaseOf, dayNumber, daysBetween, addDays,
  cleanPrice, latestPair, staleWeight, isNewProduct, scoreAll,
  assignTiers, planShrink, effectiveTier, selectDue, buildDailyList,
  selectRetries, pickQuerySubset, orderNullSold, orderPhase4, pickRecencyProducts,
  expectedTierCalls,
} from "./fetch-scheduler.js";
import { TIERS, SCORE_WEIGHTS, RETRY_RESERVE } from "./fetch-config.js";

const TODAY = "2026-12-05";
const SMALL = { T1: { size: 2, cadenceDays: 1 }, T2: { size: 3, cadenceDays: 3 }, T3: { size: 4, cadenceDays: 7 }, T4: { size: null, cadenceDays: 21 } };

// A candidate with two readings 7 days apart, ending `ageDays` ago.
function cand(id, over = {}) {
  const ageDays = over.ageDays ?? 1;
  const d1 = addDays(TODAY, -ageDays);
  const d0 = addDays(d1, -7);
  const units = over.units ?? 70; // units over the 7 days -> rate 10/day
  return {
    id: String(id),
    niche: "n",
    salePrice: over.price ?? 20,
    soldCount: 1000,
    createdAt: "2026-01-01T00:00:00Z",
    readings: over.readings ?? [
      { date: d0, sold: 1000, price: over.price ?? 20 },
      { date: d1, sold: 1000 + units, price: over.price ?? 20 },
    ],
    served: over.served,
    kalodataListed: over.kalodataListed,
    state: over.state || {},
    lastSnapshotDate: over.lastSnapshotDate,
    ...("createdAt" in over ? { createdAt: over.createdAt } : {}),
  };
}
const score1 = (c) => scoreAll([c], TODAY)[0];

// ---- hash / phase ----------------------------------------------------------

test("stableHash is deterministic and reads the id as text", () => {
  assert.equal(stableHash("1729384756102938475"), stableHash("1729384756102938475"));
  assert.notEqual(stableHash("1729384756102938475"), stableHash("1729384756102938476"));
  // A 19-digit id is not a safe integer; two ids that collide as Numbers must still differ.
  assert.equal(Number("1729384756102938475"), Number("1729384756102938476"));
});

test("phaseOf stays inside the cadence and spreads ids evenly", () => {
  for (const c of [3, 7, 21]) {
    const buckets = new Array(c).fill(0);
    for (let i = 0; i < 21000; i++) {
      const p = phaseOf(`17293847561029${String(i).padStart(5, "0")}`, c);
      assert.ok(p >= 0 && p < c);
      buckets[p]++;
    }
    const expect = 21000 / c;
    for (const b of buckets) assert.ok(Math.abs(b - expect) / expect < 0.15, `bucket ${b} vs ${expect} (c=${c})`);
  }
});

test("a phase on cadence 21 refines the phase on cadence 3 and 7 (a demotion keeps the spacing)", () => {
  for (let i = 0; i < 500; i++) {
    const id = `18${i * 7919}`;
    assert.equal(phaseOf(id, 21) % 3, phaseOf(id, 3));
    assert.equal(phaseOf(id, 21) % 7, phaseOf(id, 7));
  }
});

test("date helpers", () => {
  assert.equal(daysBetween("2026-12-01", "2026-12-05"), 4);
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(dayNumber("1970-01-02"), 1);
});

// ---- clean_price -----------------------------------------------------------

test("cleanPrice takes the lower of sale price and last snapshot price", () => {
  assert.equal(cleanPrice({ salePrice: 30, lastSnapshotPrice: 25, nicheMedian: 20 }), 25);
  assert.equal(cleanPrice({ salePrice: 18, lastSnapshotPrice: 25, nicheMedian: 20 }), 18);
  assert.equal(cleanPrice({ salePrice: 18, lastSnapshotPrice: null, nicheMedian: 20 }), 18);
});

test("cleanPrice replaces a price over 10x the niche median or over $2,000 with the median", () => {
  assert.equal(cleanPrice({ salePrice: 250, lastSnapshotPrice: 300, nicheMedian: 20 }), 250 > 200 ? 20 : 250);
  assert.equal(cleanPrice({ salePrice: 200, lastSnapshotPrice: null, nicheMedian: 20 }), 200); // exactly 10x stays
  assert.equal(cleanPrice({ salePrice: 2500, lastSnapshotPrice: null, nicheMedian: 1000 }), 1000); // over the $2,000 cap
  assert.equal(cleanPrice({ salePrice: 2500, lastSnapshotPrice: 2600, nicheMedian: null }), null);
});

test("cleanPrice falls back to the niche median with no price, and is null with neither", () => {
  assert.equal(cleanPrice({ salePrice: null, lastSnapshotPrice: 0, nicheMedian: 22 }), 22);
  assert.equal(cleanPrice({ salePrice: null, lastSnapshotPrice: null, nicheMedian: null }), null);
});

// ---- pair, staleness, score ------------------------------------------------

test("latestPair uses the newest two usable readings and floors a falling counter at 0", () => {
  const p = latestPair(
    [
      { date: "2026-11-20", sold: 100 },
      { date: "2026-11-27", sold: 170 },
      { date: "2026-12-04", sold: 160 },
      { date: "2026-12-04", sold: null },
    ],
    TODAY,
  );
  assert.equal(p.rate, 0);
  assert.equal(p.prevRate, 10);
  assert.equal(p.age, 1);
  assert.equal(latestPair([{ date: "2026-12-04", sold: 5 }], TODAY), null);
  assert.equal(latestPair([{ date: "2026-12-04", sold: 5 }, { date: "2026-12-04", sold: 9 }], TODAY), null);
});

test("staleWeight is 1 to 30 days, then decays by e per 30 days", () => {
  assert.equal(staleWeight(0), 1);
  assert.equal(staleWeight(30), 1);
  assert.ok(Math.abs(staleWeight(60) - Math.exp(-1)) < 1e-12);
  assert.ok(staleWeight(100) < staleWeight(45));
});

test("score is ln(1 + gmv rate) with the price term kept", () => {
  const cheap = score1(cand("a", { price: 10 }));
  const dear = score1(cand("b", { price: 40 }));
  // rate 10/day: gmv 100 vs 400 (readings35 = 2, so no uncertainty bonus)
  assert.ok(Math.abs(cheap.score - Math.log(1 + 100)) < 1e-9);
  assert.ok(Math.abs(dear.score - Math.log(1 + 400)) < 1e-9);
});

test("a stale pair decays the score", () => {
  const fresh = score1(cand("a", { ageDays: 1 }));
  const stale = score1(cand("a", { ageDays: 61 })); // 61 days old: weight exp(-31/30)
  assert.ok(stale.gmvRate < fresh.gmvRate * 0.4);
});

test("score terms use the weights from the spec", () => {
  const w = SCORE_WEIGHTS;
  const base = score1(cand("a")).score;
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  close(score1(cand("a", { kalodataListed: true })).score - base, w.kalodata);
  close(score1(cand("a", { served: { any: true, top50: false, estPerDay: 0 } })).score - base, w.served);
  close(score1(cand("a", { served: { any: true, top50: true, estPerDay: 0 } })).score - base, w.served + w.servedTop50);
  // Uncertainty: only one reading in the last 35 days.
  const one = score1(cand("a", { readings: [{ date: addDays(TODAY, -60), sold: 900 }, { date: addDays(TODAY, -2), sold: 970 }] }));
  assert.equal(one.readings35, 1);
  assert.ok(one.score > 0);
  const two = score1(cand("a"));
  assert.equal(two.readings35, 2);
  // Same rate and age-weight would need identical pairs; compare the bonus directly.
  const noBonusEquivalent = Math.log(1 + one.gmvRate);
  close(one.score - noBonusEquivalent, w.uncertainty);
});

test("rank volatility adds up to 0.5 when the last two pair rates differ a lot", () => {
  const steady = score1(cand("a", {
    readings: [
      { date: addDays(TODAY, -15), sold: 100, price: 20 },
      { date: addDays(TODAY, -8), sold: 170, price: 20 },
      { date: addDays(TODAY, -1), sold: 240, price: 20 },
    ],
  }));
  const spike = score1(cand("a", {
    readings: [
      { date: addDays(TODAY, -15), sold: 100, price: 20 },
      { date: addDays(TODAY, -8), sold: 107, price: 20 },
      { date: addDays(TODAY, -1), sold: 1107, price: 20 },
    ],
  }));
  const base = (x) => Math.log(1 + x.gmvRate);
  assert.ok(Math.abs(steady.score - base(steady)) < 1e-9);
  assert.ok(Math.abs(spike.score - base(spike) - SCORE_WEIGHTS.volatility) < 1e-9);
});

test("is_new: created within 21 days AND (200 units or +50% growth)", () => {
  const recent = (d) => addDays(TODAY, -d) + "T00:00:00Z";
  assert.equal(isNewProduct({ createdAt: recent(5), soldCount: 300, pair: null }, TODAY), true);
  assert.equal(isNewProduct({ createdAt: recent(5), soldCount: 50, pair: null }, TODAY), false);
  assert.equal(isNewProduct({ createdAt: recent(30), soldCount: 900, pair: null }, TODAY), false);
  const grow = { last: { sold: 160 }, prev: { sold: 100 } };
  assert.equal(isNewProduct({ createdAt: recent(5), soldCount: 100, pair: grow }, TODAY), true);
  const s = score1(cand("n", { createdAt: recent(3) }));
  assert.equal(s.isNew, true);
});

test("a product with no pair scores from its prior: served revenue, else the niche median", () => {
  const peers = Array.from({ length: 6 }, (_, i) => cand(`p${i}`, { units: 70 })); // gmv 200/day each
  const noPair = cand("np", { readings: [], served: { any: true, top50: false, estPerDay: 5000 } });
  const plain = cand("pl", { readings: [] });
  const out = scoreAll([...peers, noPair, plain], TODAY);
  const np = out.find((c) => c.id === "np");
  const pl = out.find((c) => c.id === "pl");
  assert.equal(np.hasPair, false);
  assert.equal(np.gmvRate, 5000);
  assert.ok(Math.abs(pl.gmvRate - 200) < 1e-9, `niche median prior, got ${pl.gmvRate}`);
  assert.ok(np.score > pl.score);
});

// ---- tiers and hysteresis --------------------------------------------------

function ranked(n, over = (i) => ({})) {
  // scores fall with i; ids are zero padded so order is stable
  return Array.from({ length: n }, (_, i) =>
    cand(`1000${String(i).padStart(4, "0")}`, { units: Math.max(7, 7 * (n - i)), ...over(i) }));
}

test("tiers follow rank with the configured sizes", () => {
  const scored = scoreAll(ranked(20), TODAY);
  const { assigned, counts } = assignTiers(scored, TODAY, { tiers: SMALL });
  assert.deepEqual(counts, { T1: 2, T2: 3, T3: 4, T4: 11 });
  assert.equal(assigned[0].tier, "T1");
  assert.equal(assigned[2].tier, "T2");
  assert.equal(assigned[5].tier, "T3");
  assert.equal(assigned[9].tier, "T4");
});

test("floors: served is at least T3, a new product at least T2, for any rank", () => {
  const list = ranked(20, (i) => i === 19 ? { served: { any: true, top50: false, estPerDay: 0 } } : i === 18 ? { createdAt: addDays(TODAY, -2) + "T00:00:00Z" } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL });
  const by = (id) => assigned.find((c) => c.id === id);
  assert.equal(by("10000019").tier, "T3");
  assert.equal(by("10000018").tier, "T2");
});

test("Kalodata-listed products are NOT forced into T1", () => {
  const list = ranked(20, (i) => i === 19 ? { kalodataListed: true } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL });
  assert.equal(assigned.find((c) => c.id === "10000019").tier, "T4");
});

test("promotion is immediate", () => {
  const list = ranked(20, (i) => i === 0 ? { state: { tier: "T4", tierSince: "2026-11-01", belowRuns: 1 } } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL });
  const top = assigned.find((c) => c.id === "10000000");
  assert.equal(top.tier, "T1");
  assert.equal(top.next.belowRuns, 0);
  assert.equal(top.next.tierSince, TODAY);
});

test("demotion needs two runs below 0.8 x the cutoff", () => {
  // Rank 15 sits far below the T2 cutoff, but it is held in T2 by its state.
  const make = (state) => ranked(20, (i) => i === 15 ? { state } : {});
  const run1 = assignTiers(scoreAll(make({ tier: "T2", tierSince: "2026-11-01", belowRuns: 0 }), TODAY), TODAY, { tiers: SMALL });
  const p1 = run1.assigned.find((c) => c.id === "10000015");
  assert.equal(p1.tier, "T2", "first run below the line: held");
  assert.equal(p1.next.belowRuns, 1);
  const next = addDays(TODAY, 1);
  const run2 = assignTiers(scoreAll(make({ tier: "T2", tierSince: "2026-11-01", belowRuns: 1, checkedOn: TODAY }), next), next, { tiers: SMALL });
  const p2 = run2.assigned.find((c) => c.id === "10000015");
  assert.equal(p2.tier, "T3", "second consecutive run: one tier down");
  assert.equal(p2.next.lastDemotedAt, next);
  assert.equal(p2.next.belowRuns, 0);
});

test("a score between 0.8 x cutoff and the cutoff holds the tier and clears the count", () => {
  // Make the cutoff of T2 = score of rank 5 (index 4). Rank 5 itself sits at the cutoff; a product just under it is above 0.8x.
  const list = ranked(20, (i) => i === 5 ? { state: { tier: "T2", tierSince: "2026-11-01", belowRuns: 1 } } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL });
  const p = assigned.find((c) => c.id === "10000005");
  assert.equal(p.tier, "T2");
  assert.equal(p.next.belowRuns, 0);
});

test("at most one demotion in 7 days", () => {
  const state = { tier: "T2", tierSince: "2026-12-01", belowRuns: 1, lastDemotedAt: addDays(TODAY, -3), checkedOn: addDays(TODAY, -1) };
  const { assigned } = assignTiers(scoreAll(ranked(20, (i) => i === 15 ? { state } : {}), TODAY), TODAY, { tiers: SMALL });
  const p = assigned.find((c) => c.id === "10000015");
  assert.equal(p.tier, "T2", "blocked by the 7-day limit");
  assert.equal(p.next.belowRuns, 2, "the count keeps running");
  const later = addDays(TODAY, 4); // 7 days after the demotion
  const out = assignTiers(scoreAll(ranked(20, (i) => i === 15 ? { state: { ...state, belowRuns: 2, checkedOn: addDays(later, -1) } } : {}), later), later, { tiers: SMALL });
  assert.equal(out.assigned.find((c) => c.id === "10000015").tier, "T3");
});

test("running twice on the same day does not count as a second run", () => {
  const state = { tier: "T2", tierSince: "2026-11-01", belowRuns: 1, checkedOn: TODAY };
  const { assigned } = assignTiers(scoreAll(ranked(20, (i) => i === 15 ? { state } : {}), TODAY), TODAY, { tiers: SMALL });
  const p = assigned.find((c) => c.id === "10000015");
  assert.equal(p.tier, "T2");
  assert.equal(p.next.belowRuns, 1);
});

test("a demotion never goes below a floor", () => {
  const state = { tier: "T3", tierSince: "2026-11-01", belowRuns: 1, checkedOn: "2026-12-04" };
  const list = ranked(20, (i) => i === 15 ? { state, served: { any: true, top50: false, estPerDay: 0 } } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL });
  assert.equal(assigned.find((c) => c.id === "10000015").tier, "T3");
});

test("without state columns the tier follows rank alone", () => {
  const list = ranked(20, (i) => i === 15 ? { state: { tier: "T1" } } : {});
  const { assigned } = assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL, hysteresis: false });
  assert.equal(assigned.find((c) => c.id === "10000015").tier, "T4");
});

// ---- due selection and ordering -------------------------------------------

function assignedFrom(list, opts = {}) {
  return assignTiers(scoreAll(list, TODAY), TODAY, { tiers: SMALL, ...opts }).assigned;
}
function withLast(c, date) { c.lastReadingDate = date; c.lastDetailDate = date; return c; }

test("T1 is due every day; T2 on its phase day", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -1));
  const due = selectDue({ assigned: a, today: TODAY });
  const ids = new Set(due.map((d) => d.c.id));
  assert.ok(ids.has("10000000") && ids.has("10000001"), "T1 both due");
  const t2 = a.filter((c) => c.tier === "T2");
  for (const c of t2) {
    const dueToday = ids.has(c.id);
    // read yesterday: two thirds of 3 days has not passed, so a T2 product is not due today
    assert.equal(dueToday, false);
  }
});

test("T2 read three days ago is due on its phase day", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -3));
  const dn = dayNumber(TODAY);
  const due = new Set(selectDue({ assigned: a, today: TODAY }).map((d) => d.c.id));
  for (const c of a.filter((x) => x.tier === "T2")) {
    assert.equal(due.has(c.id), dn % 3 === phaseOf(c.id, 3));
  }
});

test("a product late by a full cadence plus a day is due off its phase", () => {
  const a = assignedFrom(ranked(20));
  const t3 = a.find((c) => c.tier === "T3");
  for (const c of a) withLast(c, addDays(TODAY, -1));
  withLast(t3, addDays(TODAY, -8)); // 7-day cadence, 8 days ago
  const ids = selectDue({ assigned: a, today: TODAY }).map((d) => d.c.id);
  assert.ok(ids.includes(t3.id));
});

test("a never-read product is due at once", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -1));
  const t4 = a.find((c) => c.tier === "T4");
  t4.lastReadingDate = null; t4.lastDetailDate = null;
  assert.ok(selectDue({ assigned: a, today: TODAY }).some((d) => d.c.id === t4.id));
});

test("a free search reading today skips non-T1 products, but not T1 (it needs a detail read)", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -30));
  const readToday = new Set(a.map((c) => c.id));
  const due = selectDue({ assigned: a, today: TODAY, readToday, detailToday: new Set() });
  assert.deepEqual(due.map((d) => d.tier), ["T1", "T1"]);
  // ...and a detail reading today removes T1 too.
  const detail = new Set(a.map((c) => c.id));
  assert.equal(selectDue({ assigned: a, today: TODAY, readToday, detailToday: detail }).length, 0);
});

// Make some products served after the tiers are fixed, as if the served floor had
// put them in T3 (serving also raises a score, which would shuffle the ranks).
function serve(a, picks) {
  for (const { c, top50 } of picks) {
    c.served = { any: true, top50: Boolean(top50), estPerDay: 0 };
    c.tier = "T3";
  }
}

test("order: T1, T2, catch-up, T3, T4; inside a group overdue first, then score", () => {
  const a = assignedFrom(ranked(30));
  const t4 = a.filter((c) => c.tier === "T4");
  serve(a, [{ c: t4[0] }, { c: t4[1], top50: true }]);
  for (const c of a) withLast(c, addDays(TODAY, -40));
  const due = selectDue({ assigned: a, today: TODAY });
  const groups = due.map((d) => d.group);
  const order = ["T1", "T2", "CATCHUP", "T3", "T4"];
  for (let i = 1; i < groups.length; i++) assert.ok(order.indexOf(groups[i]) >= order.indexOf(groups[i - 1]), groups.join());
  const catchup = due.filter((d) => d.group === "CATCHUP");
  assert.equal(catchup.length, 2);
  assert.equal(catchup[0].c.served.top50, true, "served top 50 first");
  // overdue desc inside T4
  const odd = a.filter((c) => c.tier === "T4")[5];
  withLast(odd, addDays(TODAY, -90));
  const again = selectDue({ assigned: a, today: TODAY }).filter((d) => d.group === "T4");
  assert.equal(again[0].c.id, odd.id);
  // and score desc between equally overdue products
  const rest = again.slice(1);
  for (let i = 1; i < rest.length; i++) assert.ok(rest[i - 1].c.score >= rest[i].c.score);
});

test("the list is deduplicated and cut to the cap in priority order", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -40));
  const out = buildDailyList({ assigned: a, today: TODAY, cap: 7 });
  assert.equal(out.ids.length, 7);
  assert.equal(new Set(out.ids).size, 7);
  assert.deepEqual(out.ids.slice(0, 2).sort(), ["10000000", "10000001"], "T1 first");
  assert.ok(out.cut > 0);
});

test("T1 is never cut: a cap below T1 still lists T1 products only", () => {
  const a = assignedFrom(ranked(20));
  for (const c of a) withLast(c, addDays(TODAY, -40));
  const out = buildDailyList({ assigned: a, today: TODAY, cap: 1 });
  assert.deepEqual(out.ids, ["10000000"]);
});

test("spare budget pulls tomorrow's reads forward, then explores the unread", () => {
  const a = assignedFrom(ranked(40));
  const dn = dayNumber(TODAY);
  for (const c of a) {
    c.readings35 = 2;
    withLast(c, addDays(TODAY, -1));
  }
  const out = buildDailyList({ assigned: a, today: TODAY, cap: 30 });
  assert.equal(out.dueCount, 2, "only T1 is due");
  const tomorrow = dn + 1;
  const expectedPulled = a.filter((c) => c.tier !== "T1" && tomorrow % (c.tier === "T2" ? 3 : c.tier === "T3" ? 7 : 21) === phaseOf(c.id, c.tier === "T2" ? 3 : c.tier === "T3" ? 7 : 21)).length;
  assert.equal(out.pulled, Math.min(expectedPulled, 28));
  // Exploration fills only products with fewer than two recent readings.
  const b = assignedFrom(ranked(40));
  for (const c of b) { withLast(c, addDays(TODAY, -1)); c.readings35 = 2; }
  b[30].readings35 = 1;
  const filled = buildDailyList({ assigned: b, today: TODAY, cap: 200 });
  assert.ok(filled.ids.includes(b[30].id));
});

test("a product pulled forward yesterday is not read again on its phase day", () => {
  const a = assignedFrom(ranked(40));
  for (const c of a) withLast(c, addDays(TODAY, -1));
  const dn = dayNumber(TODAY);
  const t3 = a.filter((c) => c.tier === "T3" || c.tier === "T4");
  for (const c of t3) {
    const cadence = c.tier === "T3" ? 7 : 21;
    if (dn % cadence === phaseOf(c.id, cadence)) {
      assert.ok(!selectDue({ assigned: [c], today: TODAY }).length, "read yesterday, on phase today, not due");
    }
  }
});

// ---- catch-up --------------------------------------------------------------

test("catch-up: stale served products go ahead of ordinary T3/T4 work, top 50 first, behind T1 and T2", () => {
  const a = assignedFrom(ranked(40));
  const t4 = a.filter((c) => c.tier === "T4");
  serve(a, [...t4.slice(10, 19).map((c) => ({ c })), { c: t4[25], top50: true }]); // ten served, one top 50
  for (const c of a) withLast(c, addDays(TODAY, -60));
  // Everything is overdue. The cap leaves room for T1 (2) + T2 (3) + 4 more.
  const out = buildDailyList({ assigned: a, today: TODAY, cap: 9 });
  assert.equal(out.ids.length, 9);
  const head = out.ids.slice(0, 5).map((id) => a.find((c) => c.id === id).tier).sort();
  assert.deepEqual(head, ["T1", "T1", "T2", "T2", "T2"]);
  const rest = out.ids.slice(5).map((id) => a.find((c) => c.id === id));
  assert.ok(rest.every((c) => c.served), "the spare capacity went to served products");
  assert.equal(rest[0].served.top50, true, "served top 50 first");
  assert.equal(out.catchup, 4);
  assert.equal(out.catchupLeft, 6, "the rest of the served backlog waits for tomorrow");
});

test("catch-up ends by itself once no served product is stale", () => {
  const a = assignedFrom(ranked(40));
  serve(a, a.filter((c) => c.tier === "T4").slice(0, 10).map((c) => ({ c })));
  for (const c of a) withLast(c, addDays(TODAY, -2));
  const out = buildDailyList({ assigned: a, today: TODAY, cap: 50 });
  assert.equal(out.byGroup.CATCHUP, 0);
  assert.equal(out.catchupLeft, 0);
});

// ---- budget shrink ---------------------------------------------------------

function bigAssigned() {
  // 1,000 / 2,000 / 12,000 / 20,000 with 1,500 served in T3
  const rows = [];
  const mk = (n, tier, servedN = 0) => {
    for (let i = 0; i < n; i++) rows.push({ id: `${tier}-${i}`, tier, score: 10 - rows.length * 1e-4, served: i < servedN ? { any: true } : undefined });
  };
  mk(1000, "T1"); mk(2000, "T2"); mk(12000, "T3", 12000); mk(20000, "T4");
  return rows;
}

test("planShrink leaves a plan that fits alone", () => {
  const p = planShrink(bigAssigned(), 6000);
  assert.deepEqual(p.steps, []);
  assert.equal(p.t4Cadence, 21);
  assert.ok(p.fits);
});

test("planShrink cuts in the spec's order and never cuts T1", () => {
  const a = bigAssigned();
  const base = expectedTierCalls({ n1: 1000, n2: 2000, n3: 12000, n4: 20000 });
  const steps = (cap) => planShrink(a, cap).steps.map((s) => s.split(" ")[0] + " " + s.split(" ")[1]);
  // just under the full plan: T4 to 22 days
  const p1 = planShrink(a, base - 5);
  assert.equal(p1.t4Cadence, 22);
  assert.equal(p1.steps.length >= 1, true);
  assert.equal(p1.t3ServedOnly, false);
  // lower: T4 lengthened beyond 22, still before touching T3
  const p2 = planShrink(a, base - 300);
  assert.ok(p2.t4Cadence > 22);
  assert.equal(p2.t3ServedOnly, false);
  assert.equal(p2.t2KeepIds, null);
  // much lower: T3 trimmed to served (all T3 here are served, so nothing moves) and then T2 trimmed
  const p3 = planShrink(a, 2500);
  assert.equal(p3.t3ServedOnly, true);
  assert.ok(p3.t2KeepIds && p3.t2KeepIds.size < 2000);
  assert.ok(p3.expected <= 2500 + 1e-6 || !p3.fits);
  const order = p3.steps.map((s) => (s.startsWith("T4 cadence ") ? "T4" : s.startsWith("T3") ? "T3" : "T2"));
  assert.deepEqual(order.filter((x, i) => order.indexOf(x) === i), ["T4", "T3", "T2"]);
  // never T1: even at cap 500 the plan reports T1 at 1,000 and does not fit
  const p4 = planShrink(a, 500);
  assert.equal(p4.fits, false);
  assert.ok(p4.expected >= 1000);
  assert.ok(steps(500).length > 0);
});

test("trimming T3 to served-only moves the unserved T3 products onto the T4 cadence", () => {
  const rows = [];
  for (let i = 0; i < 100; i++) rows.push({ id: `a${i}`, tier: "T1", score: 9 });
  for (let i = 0; i < 700; i++) rows.push({ id: `b${i}`, tier: "T3", score: 5, served: i < 100 ? { any: true } : undefined });
  for (let i = 0; i < 2100; i++) rows.push({ id: `c${i}`, tier: "T4", score: 1 });
  const plan = planShrink(rows, 160);
  assert.equal(plan.t3ServedOnly, true);
  assert.equal(effectiveTier(rows.find((r) => r.id === "b300"), plan), "T4");
  assert.equal(effectiveTier(rows.find((r) => r.id === "b5"), plan), "T3");
});

// ---- retry -----------------------------------------------------------------

test("retry selection: transient only, deduplicated, capped at the reserve", () => {
  const results = [
    { id: "1", status: 500 }, { id: "2", status: 404 }, { id: "3", status: 402 },
    { id: "4", status: 0 }, { id: "5", status: 429 }, { id: "1", status: 503 },
    { id: "6", status: 400 }, { id: "7", status: 200 },
  ];
  assert.deepEqual(selectRetries(results), ["1", "4", "5"]);
  const many = Array.from({ length: 500 }, (_, i) => ({ id: String(i), status: 503 }));
  assert.equal(selectRetries(many).length, RETRY_RESERVE);
  assert.equal(selectRetries(many, 10).length, 10);
});

// ---- smaller selections ----------------------------------------------------

test("null-sold products are ordered by recent video views, then oldest cursor", () => {
  const products = [
    { product_id: "a", last_snapshot_date: "2026-11-01" },
    { product_id: "b", last_snapshot_date: "2026-10-01" },
    { product_id: "c", last_snapshot_date: null },
    { product_id: "d", last_snapshot_date: "2026-09-01" },
  ];
  const views = new Map([["a", 500], ["c", 9000]]);
  assert.deepEqual(orderNullSold(products, views, 3).map((p) => p.product_id), ["c", "a", "d"]);
});

test("phase 4 order: served first, fewest strikes, oldest; skips today's ids; deduplicates", () => {
  const rows = [
    { product_id: "1", updated_at: "2026-11-01", price_404_strikes: 0 },
    { product_id: "2", updated_at: "2026-10-01", price_404_strikes: 1 },
    { product_id: "3", updated_at: "2026-12-01", price_404_strikes: 0 },
    { product_id: "4", updated_at: "2026-09-01", price_404_strikes: 0 },
    { product_id: "3", updated_at: "2026-12-01", price_404_strikes: 0 },
    { product_id: "5", updated_at: null, price_404_strikes: 0 },
  ];
  const out = orderPhase4(rows, { servedIds: new Set(["3", "2"]), skipIds: new Set(["4"]), max: 10 });
  assert.deepEqual(out.map((r) => r.product_id), ["3", "2", "5", "1"]);
  assert.equal(orderPhase4(rows, { servedIds: new Set(), skipIds: new Set(), max: 2 }).length, 2);
});

test("phase 1 query window: the configured size, every query reachable, stable per day", () => {
  const qs = Array.from({ length: 215 }, (_, i) => `query ${i}`);
  const d1 = pickQuerySubset(qs, 150, "2026-12-05");
  assert.equal(d1.size, 150);
  assert.deepEqual([...d1], [...pickQuerySubset(qs, 150, "2026-12-05")]);
  const hit = new Set();
  for (let d = 0; d < 10; d++) for (const i of pickQuerySubset(qs, 150, addDays("2026-12-05", d))) hit.add(i);
  assert.equal(hit.size, 215, "every query runs within ten days");
  assert.equal(pickQuerySubset(qs, 0, "2026-12-05").size, 215);
  assert.equal(pickQuerySubset(qs, 999, "2026-12-05").size, 215);
});

test("recent-video picks: T1/T2 only, GMV weighted by how few fresh videos they have", () => {
  const assigned = [
    { id: "a", tier: "T1", gmvRate: 1000 },
    { id: "b", tier: "T1", gmvRate: 1000 },
    { id: "c", tier: "T2", gmvRate: 500 },
    { id: "d", tier: "T3", gmvRate: 99999 },
  ];
  const recent = new Map([["a", 9], ["b", 0]]);
  assert.deepEqual(pickRecencyProducts(assigned, recent, 2).map((c) => c.id), ["b", "c"]);
});

test("tier constants are the Option A values", () => {
  assert.equal(TIERS.T1.size, 1000);
  assert.equal(TIERS.T2.size, 2000);
  assert.equal(TIERS.T3.size, 12000);
  assert.deepEqual([TIERS.T1, TIERS.T2, TIERS.T3, TIERS.T4].map((t) => t.cadenceDays), [1, 3, 7, 21]);
});
