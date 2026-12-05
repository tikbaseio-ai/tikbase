/**
 * Credits a day under Option A, computed from the real config constants and the
 * real scheduler. Run it: `node pipeline/fetch-credit-math.js`.
 *
 * Two views:
 *  - Steady state: members / cadence for each tier, plus the fixed lines. This is
 *    the number the plan is sized to (about 6,600).
 *  - Bootstrap: the scheduler run for real over a synthetic universe on days
 *    0 to 4 after the Dec 3 state (most products last read in August), then to
 *    day 69 for the settled average (the cap-driven first pass leaves cohorts
 *    that take about two T4 cadences, 42 days, to spread onto their hash
 *    days). Shows the catch-up sweep re-reading the
 *    served products inside the same daily cap.
 *
 * Assumptions (change them in `DEFAULT_INPUTS`):
 *  - 54,860 eligible products, 16,496 served from rankings_cache.
 *  - About 1,500 of the served are not already inside the top 15,000 by score
 *    (T1 + T2 + the 12,000 of T3), so T3 grows by that many. (14,996 inside.)
 *  - On day 0, 14,960 served products and every non-served product were last
 *    read long ago (spec: 14,960 served past 10.5 days; 44,804 eligible last
 *    read in August). The other served products, and the products read on
 *    Dec 3, have a reading from yesterday.
 *  - Free shop-search readings (about 3,000 a day) are NOT credited. They skip a
 *    non-T1 read when one lands on a due day, so the real spend is a little lower.
 *  - The retry reserve is counted at its full 200 though about 2% of calls
 *    (about 110) need a retry.
 */
import { pathToFileURL } from "node:url";
import {
  TIERS,
  TIER_CALL_CAP,
  PHASE1_QUERY_LIMIT,
  PHASE1_QUERIES_TOTAL,
  PHASE2_TERMS_TOTAL,
  NULL_SOLD_LIMIT,
  PHASE4_MAX_LOOKUPS,
  VIDEO_RECENCY_PRODUCTS,
  VIDEO_RECENCY_QUERIES_PER_PRODUCT,
  RETRY_RESERVE,
  BOOTSTRAP_DAYS,
  CATCHUP_STALE_DAYS,
} from "./fetch-config.js";
import { assignTiers, buildDailyList, expectedTierCalls, addDays } from "./fetch-scheduler.js";

export const DEFAULT_INPUTS = {
  eligible: 54860,
  served: 16496,
  servedOutsideTop15k: 1500,
  staleServedDay0: 14960,
  today: "2026-12-05",
};

/** The lines that do not depend on the tiers. */
export function fixedLines() {
  const phase1 = PHASE1_QUERY_LIMIT > 0 ? Math.min(PHASE1_QUERY_LIMIT, PHASE1_QUERIES_TOTAL) : PHASE1_QUERIES_TOTAL;
  return {
    phase1,
    phase2: PHASE2_TERMS_TOTAL,
    nullSold: NULL_SOLD_LIMIT,
    phase4: PHASE4_MAX_LOOKUPS,
    videoRecency: VIDEO_RECENCY_PRODUCTS * VIDEO_RECENCY_QUERIES_PER_PRODUCT,
    retryReserve: RETRY_RESERVE,
  };
}

/**
 * A synthetic universe: scores fall off as a power law (so the top 1,000 carry
 * about 80% of the money), the top ranks are served, plus `servedOutsideTop15k`
 * served products spread through the tail.
 */
export function syntheticUniverse({ eligible, served, servedOutsideTop15k }) {
  const topSize = TIERS.T1.size + TIERS.T2.size + TIERS.T3.size;
  const servedInside = served - servedOutsideTop15k;
  const cands = [];
  for (let i = 0; i < eligible; i++) {
    const gmv = 2.0e6 / Math.pow(i + 1, 1.15);
    let isServed = i < servedInside;
    if (!isServed && i >= topSize) {
      // spread the outside-top-15k served evenly over the remaining ranks
      const span = eligible - topSize;
      const step = Math.max(1, Math.floor(span / servedOutsideTop15k));
      isServed = (i - topSize) % step === 0 && (i - topSize) / step < servedOutsideTop15k;
    }
    cands.push({
      id: `17${String(i * 7919 + 13).padStart(17, "0")}`,
      niche: "x",
      score: Math.log(1 + gmv),
      gmvRate: gmv,
      readings35: 2,
      isNew: false,
      served: isServed ? { any: true, top50: i < 50, estPerDay: 0 } : undefined,
      lastReadingDate: null,
      lastDetailDate: null,
    });
  }
  return cands;
}

export function steadyState(inputs = DEFAULT_INPUTS) {
  const cands = syntheticUniverse(inputs);
  const { counts } = assignTiers(cands, inputs.today, { hysteresis: false });
  // assignTiers applied the served floor, so T3 already holds the servers that
  // ranked below 15,000.
  const calls = {
    T1: counts.T1 / TIERS.T1.cadenceDays,
    T2: counts.T2 / TIERS.T2.cadenceDays,
    T3: counts.T3 / TIERS.T3.cadenceDays,
    T4: counts.T4 / TIERS.T4.cadenceDays,
  };
  const tierTotal = expectedTierCalls({
    n1: counts.T1, n2: counts.T2, n3: counts.T3, n4: counts.T4,
    c2: TIERS.T2.cadenceDays, c3: TIERS.T3.cadenceDays, c4: TIERS.T4.cadenceDays,
  });
  const fixed = fixedLines();
  const total = tierTotal + Object.values(fixed).reduce((a, b) => a + b, 0);
  return { counts, calls, tierTotal, fixed, total, cands };
}

/**
 * Run the real scheduler day by day. Every product starts with a stale last
 * reading except the recently read ones (day 0 state), and each listed product
 * is "read" (its date moves to the day). No API, no free search readings.
 */
export function simulate(inputs = DEFAULT_INPUTS, days = 70, cap = TIER_CALL_CAP) {
  const u = steadyState(inputs);
  const cands = u.cands;
  const today0 = inputs.today;
  const old = "2026-08-20";
  const recent = addDays(today0, -1);
  // Day 0: every served product beyond the `staleServedDay0` count was read
  // yesterday (the highest-ranked ones, as the hot tier read them on Dec 3);
  // the stale ones and all non-served products have an old reading.
  let freshServed = inputs.served - inputs.staleServedDay0;
  for (const c of cands) {
    c.lastReadingDate = old;
    c.lastDetailDate = old;
    if (c.served && freshServed > 0) {
      freshServed--;
      c.lastReadingDate = recent;
      c.lastDetailDate = recent;
    }
  }
  const byId = new Map(cands.map((c) => [c.id, c]));
  const out = [];
  for (let d = 0; d < days; d++) {
    const today = addDays(today0, d);
    const list = buildDailyList({ assigned: cands, today, cap });
    for (const id of list.ids) {
      const c = byId.get(id);
      c.lastReadingDate = today;
      c.lastDetailDate = today;
    }
    const staleServed = cands.filter(
      (c) => c.served && (!c.lastReadingDate || (Date.parse(today) - Date.parse(c.lastReadingDate)) / 86400000 > CATCHUP_STALE_DAYS),
    ).length;
    out.push({
      day: d,
      T1: list.byGroup.T1,
      T2: list.byGroup.T2,
      catchup: list.byGroup.CATCHUP,
      T3: list.byGroup.T3,
      T4: list.byGroup.T4,
      pull: list.byGroup.PULL,
      explore: list.byGroup.EXPLORE,
      tierCalls: list.ids.length,
      due: list.dueCount,
      staleServedAfter: staleServed,
    });
  }
  return out;
}

const n = (v) => Math.round(v).toLocaleString("en-US").padStart(7);

export function formatCreditMath(inputs = DEFAULT_INPUTS) {
  const s = steadyState(inputs);
  const f = s.fixed;
  const lines = [];
  lines.push(`Inputs: ${inputs.eligible.toLocaleString("en-US")} eligible, ${inputs.served.toLocaleString("en-US")} served ` +
    `(${inputs.servedOutsideTop15k.toLocaleString("en-US")} of them outside the top 15,000 by score; they sit in T3).`);
  lines.push("");
  lines.push("Steady state, credits per day (members / cadence):");
  for (const t of ["T1", "T2", "T3", "T4"]) {
    lines.push(`  ${t}  ${String(s.counts[t].toLocaleString("en-US")).padStart(7)} members / ${String(TIERS[t].cadenceDays).padStart(2)} d = ${n(s.calls[t])}`);
  }
  lines.push(`  tier reads                                  ${n(s.tierTotal)}`);
  lines.push(`  phase 1 keyword searches (${f.phase1} of ${PHASE1_QUERIES_TOTAL})       ${n(f.phase1)}`);
  lines.push(`  phase 2 shop searches                       ${n(f.phase2)}`);
  lines.push(`  no-count products                           ${n(f.nullSold)}`);
  lines.push(`  phase 4 price lookups                       ${n(f.phase4)}`);
  lines.push(`  video recency (${VIDEO_RECENCY_PRODUCTS} x ${VIDEO_RECENCY_QUERIES_PER_PRODUCT})                  ${n(f.videoRecency)}`);
  lines.push(`  retry reserve (a ceiling, ~110 used)        ${n(f.retryReserve)}`);
  lines.push(`  TOTAL                                       ${n(s.total)}   (${Math.round(s.total * 30 / 1000).toLocaleString("en-US")}k a month)`);
  lines.push("");
  const sim = simulate(inputs);
  const fixedTotal = Object.values(f).reduce((a, b) => a + b, 0);
  lines.push(`Bootstrap, the real scheduler on the synthetic universe (cap ${TIER_CALL_CAP.toLocaleString("en-US")} tier reads a day):`);
  lines.push("  day     T1     T2 catch-up     T3     T4  pull+explore  tier reads  all-in  stale served left");
  for (const r of sim.slice(0, 5)) {
    lines.push(
      `  ${String(r.day).padStart(3)} ${n(r.T1)}${n(r.T2)}${n(r.catchup)}${n(r.T3)}${n(r.T4)}${n(r.pull + r.explore).padStart(11)}` +
        `${n(r.tierCalls).padStart(12)}${n(r.tierCalls + fixedTotal).padStart(8)}${n(r.staleServedAfter).padStart(14)}`,
    );
  }
  const settled = sim.slice(56);
  const avg = settled.reduce((a, r) => a + r.tierCalls, 0) / settled.length;
  const max = Math.max(...settled.map((r) => r.tierCalls));
  const min = Math.min(...settled.map((r) => r.tierCalls));
  const dueAvg = settled.reduce((a, r) => a + r.due, 0) / settled.length;
  lines.push(`  days 56 to 69: due products average ${Math.round(dueAvg).toLocaleString("en-US")} a day (min ${Math.min(...settled.map((r) => r.due)).toLocaleString("en-US")}, max ${Math.max(...settled.map((r) => r.due)).toLocaleString("en-US")}); ` +
    `the spare room up to the cap is filled by pulling tomorrow's reads forward`);
  lines.push(`  days 56 to 69: tier reads average ${Math.round(avg).toLocaleString("en-US")} (min ${min.toLocaleString("en-US")}, max ${max.toLocaleString("en-US")}); all-in average ${Math.round(avg + fixedTotal).toLocaleString("en-US")}`);
  const cleared = sim.findIndex((r) => r.staleServedAfter === 0);
  lines.push(`  stale served products cleared after day ${cleared >= 0 ? cleared : "more than 69"} (planning figure: ${BOOTSTRAP_DAYS} days)`);
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(formatCreditMath());
}
