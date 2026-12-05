/**
 * Tiered, velocity-ranked fetch scheduling (spec sections 3.2 to 3.5, 3.9, 3.10).
 *
 * WHY THIS FILE EXISTS
 * Phase 3 used to read the 1,500 products with the most lifetime units every
 * night, plus a cursor rotation over everything else. Lifetime units rank
 * yesterday's winners, and the rotation spacing drifts, so most pairs fell
 * outside the span band the estimator accepts. This file decides, from stored
 * readings only and with no API call, which products to read today so that
 * every product's readings land on a fixed cadence (1, 3, 7 or 21 days).
 *
 * Pure: no network, no database, no clock (callers pass `today`). The reads
 * and writes live in fetch-io.js. Tested in fetch-scheduler.test.js.
 */
import {
  TIERS,
  TIER_ORDER,
  SCORE_WEIGHTS,
  SERVED_TOP_N,
  STALE_PAIR_DAYS,
  STALE_DECAY_DAYS,
  NEW_PRODUCT_DAYS,
  NEW_MIN_SOLD,
  NEW_GROWTH,
  UNCERTAINTY_WINDOW_DAYS,
  UNCERTAINTY_MIN_READINGS,
  PRICE_OUTLIER_X_NICHE_MEDIAN,
  PRICE_ABS_CAP,
  DEMOTE_FACTOR,
  DEMOTE_CONSECUTIVE_RUNS,
  MIN_DAYS_BETWEEN_DEMOTIONS,
  MAX_CADENCE_30D,
  T4_MAX_CADENCE,
  CATCHUP_STALE_DAYS,
  RETRY_RESERVE,
  KALODATA_FORCE_T1,
} from "./fetch-config.js";

// ---------------------------------------------------------------------------
// Dates and hashing
// ---------------------------------------------------------------------------

/** Whole days since the epoch for a YYYY-MM-DD (UTC) string. */
export function dayNumber(dateStr) {
  const t = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor(t / 86400000) : NaN;
}

export function daysBetween(a, b) {
  return dayNumber(b) - dayNumber(a);
}

export function addDays(dateStr, n) {
  return new Date((dayNumber(dateStr) + n) * 86400000).toISOString().slice(0, 10);
}

/**
 * FNV-1a, 32 bit, over the product id text. Stable across runs and machines
 * (unlike anything seeded from Math.random or insertion order), which is what
 * pins a product to a read day. Product ids are 19-digit strings, too long for
 * a safe integer, so the id is hashed as text and never parsed.
 */
export function stableHash(id) {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Phase of a product inside a cadence: it is read when dayNumber % cadence === phase. */
export function phaseOf(id, cadence) {
  return stableHash(id) % cadence;
}

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function quantile(values, q) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.floor(q * v.length))];
}

// ---------------------------------------------------------------------------
// Score (spec 3.2)
// ---------------------------------------------------------------------------

const positive = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * The price used to turn units into money: the lower of the stored sale price
 * and the last snapshot price (a stale list price overstates GMV), and a value
 * above 10x the niche median or above $2,000 is replaced by the niche median
 * (a unit-price typo would otherwise put a $90k "product" in the daily tier).
 * Null only when there is no price and no niche median either.
 */
export function cleanPrice({ salePrice, lastSnapshotPrice, nicheMedian }) {
  const candidates = [positive(salePrice), positive(lastSnapshotPrice)].filter((x) => x != null);
  const raw = candidates.length ? Math.min(...candidates) : null;
  const median = positive(nicheMedian);
  if (raw == null) return median;
  if (raw > PRICE_ABS_CAP) return median;
  if (median != null && raw > PRICE_OUTLIER_X_NICHE_MEDIAN * median) return median;
  return raw;
}

/** Readings with a positive count, oldest first, one per date (the last wins). */
function usableReadings(readings) {
  const byDate = new Map();
  for (const r of readings || []) {
    const sold = positive(r.sold);
    if (sold == null || !r.date) continue;
    byDate.set(String(r.date).slice(0, 10), { date: String(r.date).slice(0, 10), sold, price: positive(r.price) });
  }
  return [...byDate.values()].sort((a, b) => dayNumber(a.date) - dayNumber(b.date));
}

/** Units per day between two readings, floored at 0. */
function rateBetween(a, b) {
  const days = dayNumber(b.date) - dayNumber(a.date);
  if (!(days > 0)) return null;
  return Math.max(0, (b.sold - a.sold) / days);
}

/**
 * Latest pair, and the pair before it for the volatility term.
 * @returns {{ rate:number, age:number, last:object, prev:object, prevRate:number|null }|null}
 */
export function latestPair(readings, today) {
  const u = usableReadings(readings);
  if (u.length < 2) return null;
  const last = u[u.length - 1];
  const prev = u[u.length - 2];
  const rate = rateBetween(prev, last);
  if (rate == null) return null;
  const before = u.length >= 3 ? u[u.length - 3] : null;
  return {
    rate,
    age: Math.max(0, daysBetween(last.date, today)),
    last,
    prev,
    prevRate: before ? rateBetween(before, prev) : null,
  };
}

/** Weight of a pair by how old its newest reading is: 1 up to 30 days, then decays. */
export function staleWeight(ageDays) {
  if (ageDays <= STALE_PAIR_DAYS) return 1;
  return Math.exp(-(ageDays - STALE_PAIR_DAYS) / STALE_DECAY_DAYS);
}

/** New: created within 21 days AND (200+ units, or +50% between the last two readings). */
export function isNewProduct({ createdAt, soldCount, pair }, today) {
  if (!createdAt) return false;
  const age = daysBetween(String(createdAt).slice(0, 10), today);
  if (!(age >= 0 && age <= NEW_PRODUCT_DAYS)) return false;
  const sold = Math.max(Number(soldCount) || 0, pair?.last?.sold || 0);
  if (sold >= NEW_MIN_SOLD) return true;
  if (pair && pair.prev.sold > 0 && pair.last.sold >= pair.prev.sold * (1 + NEW_GROWTH)) return true;
  return false;
}

function lastSnapshotPrice(readings) {
  const u = usableReadings(readings);
  for (let i = u.length - 1; i >= 0; i--) if (u[i].price != null) return u[i].price;
  return null;
}

/**
 * Score every candidate. Two passes: the first measures each product with a
 * pair and builds niche medians from them; the second fills in the products
 * that have no pair from a prior (optimism under uncertainty, so an unmeasured
 * product is not parked at the bottom for ever).
 *
 * @param {object[]} cands { id, createdAt, niche, salePrice, soldCount,
 *   readings:[{date,sold,price}], served?:{any,top50,estPerDay},
 *   kalodataListed?:boolean }
 * @param {string} today YYYY-MM-DD
 * @returns scored copies with: score, gmvRate, rate, hasPair, isNew, readings35,
 *   lastReadingDate (usable readings only)
 */
export function scoreAll(cands, today) {
  // Niche price medians from the raw prices, before any outlier replacement.
  const priceByNiche = new Map();
  const allPrices = [];
  for (const c of cands) {
    const p = positive(c.salePrice);
    if (p == null || p > PRICE_ABS_CAP) continue;
    allPrices.push(p);
    const k = c.niche ?? "";
    if (!priceByNiche.has(k)) priceByNiche.set(k, []);
    priceByNiche.get(k).push(p);
  }
  const globalPrice = median(allPrices);
  const nicheMedian = (niche) => {
    const arr = priceByNiche.get(niche ?? "");
    return (arr && arr.length >= 5 ? median(arr) : null) ?? globalPrice;
  };

  const pass1 = cands.map((c) => {
    const pair = latestPair(c.readings, today);
    const price = cleanPrice({
      salePrice: c.salePrice,
      lastSnapshotPrice: lastSnapshotPrice(c.readings),
      nicheMedian: nicheMedian(c.niche),
    });
    const wAge = pair ? staleWeight(pair.age) : 0;
    const gmvRate = pair && price != null ? pair.rate * price * wAge : null;
    return { c, pair, price, gmvRate };
  });

  // Niche level of measured GMV per day, for the no-pair prior.
  const gmvByNiche = new Map();
  const allGmv = [];
  for (const p of pass1) {
    if (p.gmvRate == null) continue;
    allGmv.push(p.gmvRate);
    const k = p.c.niche ?? "";
    if (!gmvByNiche.has(k)) gmvByNiche.set(k, []);
    gmvByNiche.get(k).push(p.gmvRate);
  }
  const globalMedianGmv = median(allGmv) ?? 0;
  const globalP75Gmv = quantile(allGmv, 0.75) ?? 0;
  const nicheGmv = (niche, q) => {
    const arr = gmvByNiche.get(niche ?? "");
    if (arr && arr.length >= 5) return q === "p75" ? quantile(arr, 0.75) : median(arr);
    return q === "p75" ? globalP75Gmv : globalMedianGmv;
  };

  return pass1.map(({ c, pair, price, gmvRate }) => {
    const isNew = isNewProduct({ createdAt: c.createdAt, soldCount: c.soldCount, pair }, today);
    let gmv = gmvRate;
    if (gmv == null) {
      const youngAndSelling =
        isNew && (Number(c.soldCount) || 0) >= NEW_MIN_SOLD ? nicheGmv(c.niche, "p75") : 0;
      gmv = Math.max(c.served?.estPerDay || 0, youngAndSelling || 0, nicheGmv(c.niche, "median") || 0);
    }
    const u = usableReadings(c.readings);
    const readings35 = u.filter((r) => daysBetween(r.date, today) <= UNCERTAINTY_WINDOW_DAYS).length;
    let volatility = 0;
    if (pair && pair.prevRate != null) {
      volatility = Math.min(1, Math.abs(Math.log((pair.rate + 1) / (pair.prevRate + 1))));
    }
    const w = SCORE_WEIGHTS;
    const score =
      Math.log(1 + Math.max(0, gmv)) +
      (c.kalodataListed ? w.kalodata : 0) +
      (c.served?.top50 ? w.servedTop50 : 0) +
      (c.served?.any ? w.served : 0) +
      w.volatility * volatility +
      (isNew ? w.isNew : 0) +
      (readings35 < UNCERTAINTY_MIN_READINGS ? w.uncertainty : 0);
    return {
      ...c,
      score,
      gmvRate: gmv,
      rate: pair ? pair.rate : null,
      hasPair: Boolean(pair),
      isNew,
      readings35,
      price,
      // The newer of the window's newest usable reading and the stored cursor
      // (products.last_snapshot_date), which also covers readings older than
      // the window the caller loaded.
      lastReadingDate: [u.length ? u[u.length - 1].date : null, c.lastSnapshotDate ?? null]
        .filter(Boolean).sort().pop() ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Tiers with hysteresis (spec 3.3)
// ---------------------------------------------------------------------------

const tierIndex = (t) => TIER_ORDER.indexOf(t);

/**
 * The best tier a product is guaranteed, whatever its rank: new products are
 * at least T2 for their first 21 days, every served product at least T3.
 * Kalodata-listed products are NOT forced into T1 (not approved); the flag is
 * a constant so the day it is approved the behaviour is one edit.
 */
export function floorTierIndex(c) {
  let idx = tierIndex("T4");
  if (c.served?.any) idx = Math.min(idx, tierIndex("T3"));
  if (c.isNew) idx = Math.min(idx, tierIndex("T2"));
  if (KALODATA_FORCE_T1 && c.kalodataListed) idx = Math.min(idx, tierIndex("T1"));
  return idx;
}

/**
 * Cutoff scores and rank-based target tiers.
 * @returns {{ ranked: object[], cutoffs: Record<string, number> }}
 *   cutoffs[T] is the score of the last product in the first N ranks of T
 *   (the entry threshold). T4 has none.
 */
export function rankCandidates(scored, tiers = TIERS) {
  const ranked = [...scored].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bounds = [];
  let cum = 0;
  for (const t of ["T1", "T2", "T3"]) {
    cum += tiers[t].size;
    bounds.push([t, cum]);
  }
  const cutoffs = {};
  for (const [t, end] of bounds) {
    const at = ranked[Math.min(end, ranked.length) - 1];
    cutoffs[t] = at ? at.score : 0;
  }
  ranked.forEach((c, i) => {
    c.rankIdx = i;
    c.rankTier = i < bounds[0][1] ? "T1" : i < bounds[1][1] ? "T2" : i < bounds[2][1] ? "T3" : "T4";
  });
  return { ranked, cutoffs };
}

/**
 * Assign every product a tier. Promotion is immediate. A demotion needs the
 * product to sit below 0.8 x its current tier's cutoff on 2 consecutive runs,
 * moves one tier, and is allowed at most once every 7 days, so a product that
 * wobbles around a cutoff does not break its own pair spacing.
 *
 * @param {object[]} scored output of scoreAll, each with optional
 *   state { tier, tierSince, belowRuns, lastDemotedAt, checkedOn }
 * @param {string} today
 * @param {{hysteresis?: boolean, tiers?: object}} [opts] hysteresis=false when
 *   the state columns are not available: tier follows rank alone. `tiers`
 *   overrides the configured sizes (tests).
 * @returns {{ assigned: object[], cutoffs: object, counts: object }} each
 *   assigned product carries `tier` and `next` ({tier, tierSince, belowRuns,
 *   lastDemotedAt, checkedOn}) for persisting, and `stateChanged`.
 */
export function assignTiers(scored, today, opts = {}) {
  const hysteresis = opts.hysteresis !== false;
  const tiers = opts.tiers || TIERS;
  const { ranked, cutoffs } = rankCandidates(scored, tiers);
  const counts = { T1: 0, T2: 0, T3: 0, T4: 0 };

  for (const c of ranked) {
    const floor = floorTierIndex(c);
    const target = Math.min(tierIndex(c.rankTier), floor);
    const st = c.state || {};
    const cur = hysteresis && st.tier && tierIndex(st.tier) >= 0 ? tierIndex(st.tier) : null;
    let idx = target;
    let belowRuns = 0;
    let tierSince = st.tierSince ?? today;
    let lastDemotedAt = st.lastDemotedAt ?? null;

    if (cur != null) {
      if (target < cur) {
        idx = target; // promote at once
        tierSince = today;
      } else if (target === cur) {
        idx = cur;
      } else {
        // The rank says lower. Hold unless the score is clearly below the
        // cutoff of the tier it is in, twice running, and the last demotion
        // was a week or more ago.
        const cutoff = cutoffs[TIER_ORDER[cur]] ?? 0;
        const below = c.score < DEMOTE_FACTOR * cutoff;
        // A second run on the same day must not count as another run.
        const already = st.checkedOn === today;
        belowRuns = below ? (already ? st.belowRuns || 0 : (st.belowRuns || 0) + 1) : 0;
        const sinceDemotion = lastDemotedAt ? daysBetween(lastDemotedAt, today) : Infinity;
        if (belowRuns >= DEMOTE_CONSECUTIVE_RUNS && sinceDemotion >= MIN_DAYS_BETWEEN_DEMOTIONS) {
          idx = cur + 1;
          tierSince = today;
          lastDemotedAt = today;
          belowRuns = 0;
        } else {
          idx = cur;
        }
      }
      idx = Math.min(idx, floor); // a floor beats a held tier
    }

    c.tier = TIER_ORDER[idx];
    counts[c.tier]++;
    c.next = { tier: c.tier, tierSince, belowRuns, lastDemotedAt, checkedOn: today };
    c.stateChanged =
      !st.tier ||
      st.tier !== c.tier ||
      (st.belowRuns || 0) !== belowRuns ||
      (st.lastDemotedAt ?? null) !== lastDemotedAt ||
      (st.tierSince ?? null) !== tierSince ||
      (st.checkedOn ?? null) !== today;
  }
  return { assigned: ranked, cutoffs, counts };
}

// ---------------------------------------------------------------------------
// Budget shrink (spec 3.5)
// ---------------------------------------------------------------------------

/** Expected detail calls a day for a tier shape. */
export function expectedTierCalls({ n1, n2, n3, n4, c2 = 3, c3 = 7, c4 = 21 }) {
  return n1 + n2 / c2 + n3 / c3 + n4 / c4;
}

/**
 * Fit the steady-state calls to `cap`, cutting in the order the spec fixes:
 *   1. the pull-forward and exploration fills (they only use spare room, so
 *      they vanish on their own once the due list fills the cap)
 *   2. stretch T4 from 21 to 22 days (still a valid 30-day span)
 *   3. lengthen T4 beyond that (the tail's 30-day figure becomes modelled)
 *   4. trim T3 to served products only (the rest read on the T4 cadence)
 *   5. trim T2 (its lowest scores fall to the T4 cadence)
 *   6. never T1
 *
 * @param {object[]} assigned products with `tier`, `served`, `score`
 * @param {number} cap detail calls a day available to tiers
 * @returns {{ t4Cadence:number, t3ServedOnly:boolean, t2KeepIds:Set|null,
 *   steps:string[], expected:number, fits:boolean }}
 */
export function planShrink(assigned, cap, tiers = TIERS) {
  const t1 = assigned.filter((c) => c.tier === "T1");
  const t2 = assigned.filter((c) => c.tier === "T2").sort((a, b) => b.score - a.score);
  const t3 = assigned.filter((c) => c.tier === "T3");
  const t4 = assigned.filter((c) => c.tier === "T4");
  const c2 = tiers.T2.cadenceDays, c3 = tiers.T3.cadenceDays;
  const base = tiers.T4.cadenceDays;
  const t3Served = t3.filter((c) => c.served?.any).length;
  const t3Other = t3.length - t3Served;

  const calc = (s) =>
    expectedTierCalls({
      n1: t1.length,
      n2: s.n2,
      n3: s.n3,
      n4: s.n4,
      c2, c3, c4: s.c4,
    });
  const state = { n2: t2.length, n3: t3.length, n4: t4.length, c4: base };
  const out = { t4Cadence: base, t3ServedOnly: false, t2KeepIds: null, steps: [] };
  const done = () => ({ ...out, expected: calc(state), fits: calc(state) <= cap });

  if (calc(state) <= cap) return done();

  state.c4 = Math.max(base, MAX_CADENCE_30D);
  out.t4Cadence = state.c4;
  out.steps.push(`T4 cadence ${base} to ${state.c4} days`);
  if (calc(state) <= cap) return done();

  // Lengthen T4 just enough, up to the ceiling.
  const others = t1.length + state.n2 / c2 + state.n3 / c3;
  const room = cap - others;
  const needed = room > 0 && state.n4 > 0 ? Math.ceil(state.n4 / room) : T4_MAX_CADENCE;
  state.c4 = Math.min(T4_MAX_CADENCE, Math.max(state.c4, needed));
  out.t4Cadence = state.c4;
  out.steps.push(`T4 cadence lengthened to ${state.c4} days`);
  if (calc(state) <= cap) return done();

  // T3 to served-only: the others join the T4 population.
  out.t3ServedOnly = true;
  state.n3 = t3Served;
  state.n4 += t3Other;
  out.steps.push(`T3 trimmed to served products (${t3Other} moved to the T4 cadence)`);
  {
    const rest = t1.length + state.n2 / c2 + state.n3 / c3;
    const r = cap - rest;
    state.c4 = Math.min(T4_MAX_CADENCE, r > 0 ? Math.max(state.c4, Math.ceil(state.n4 / r)) : T4_MAX_CADENCE);
    out.t4Cadence = state.c4;
  }
  if (calc(state) <= cap) return done();

  // T2: keep the highest scores, the rest read on the T4 cadence. Binary search
  // on how many to keep.
  let lo = 0, hi = t2.length;
  const tryKeep = (k) => {
    const s = { ...state, n2: k, n4: state.n4 + (t2.length - k) };
    const rest = t1.length + k / c2 + s.n3 / c3;
    const r = cap - rest;
    s.c4 = Math.min(T4_MAX_CADENCE, r > 0 ? Math.max(base, Math.ceil(s.n4 / r)) : T4_MAX_CADENCE);
    return { s, ok: calc(s) <= cap };
  };
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (tryKeep(mid).ok) lo = mid; else hi = mid - 1;
  }
  const kept = tryKeep(lo);
  Object.assign(state, kept.s);
  out.t4Cadence = state.c4;
  out.t2KeepIds = new Set(t2.slice(0, lo).map((c) => c.id));
  out.steps.push(`T2 trimmed to ${lo} of ${t2.length}`);
  return done();
}

/** The tier a product reads on today, after any shrink step. */
export function effectiveTier(c, shrink) {
  if (c.tier === "T2" && shrink?.t2KeepIds && !shrink.t2KeepIds.has(c.id)) return "T4";
  if (c.tier === "T3" && shrink?.t3ServedOnly && !c.served?.any) return "T4";
  return c.tier;
}

export function cadenceFor(tier, shrink, tiers = TIERS) {
  if (tier === "T4") return shrink?.t4Cadence ?? tiers.T4.cadenceDays;
  return tiers[tier].cadenceDays;
}

// ---------------------------------------------------------------------------
// Daily list (spec 3.5, 3.9)
// ---------------------------------------------------------------------------

const NEVER = Number.MAX_SAFE_INTEGER;

function isStaleServed(c, today) {
  if (!c.served?.any) return false;
  const last = c.lastReadingDate ?? null;
  if (!last) return true;
  return daysBetween(last, today) > CATCHUP_STALE_DAYS;
}

/**
 * Which products are due today, in the order they will be read.
 *
 * Due: on its phase day (and read at least two thirds of a cadence ago), a cadence plus a day since its
 * last reading, or never read. T1 is due every day. A non-T1 product that already has a
 * reading today (a free shop-search reading) is skipped; T1 is skipped only if
 * it already has a DETAIL reading today (it needs stock and related videos).
 *
 * Order: T1, T2, the catch-up group (served products whose newest reading is
 * past the 7-day span ceiling, served-top-50 first), T3, T4. Inside a group:
 * overdue first, then score. This puts the re-baseline sweep ahead of ordinary
 * T3/T4 work and behind the daily head.
 */
export function selectDue({ assigned, today, shrink, readToday = new Set(), detailToday = new Set() }) {
  const dn = dayNumber(today);
  const due = [];
  for (const c of assigned) {
    const tier = effectiveTier(c, shrink);
    const cadence = cadenceFor(tier, shrink);
    if (tier === "T1") {
      if (detailToday.has(c.id)) continue;
    } else if (readToday.has(c.id) || detailToday.has(c.id)) {
      continue;
    }
    const last = tier === "T1" ? (c.lastDetailDate ?? c.lastReadingDate) : c.lastReadingDate;
    const since = last ? daysBetween(last, today) : null;
    const overdue = since == null ? NEVER : since / cadence;
    const catchup = tier !== "T1" && tier !== "T2" && isStaleServed(c, today);
    const onPhase = cadence === 1 || dn % cadence === phaseOf(c.id, cadence);
    // Rested: two thirds of a cadence since the last reading. A product read off
    // its phase (pulled forward, read for free by a shop search, or caught up
    // after a gap) is not read again on its next phase day if that is soon,
    // which would spend an extra credit and shorten its spacing for nothing.
    const rested = since == null || cadence === 1 || since >= Math.ceil((2 * cadence) / 3);
    // Late: a full cadence plus one day. That day of grace is what keeps the
    // read days fixed: a late product is not pulled onto a new phase while its
    // own phase day is one day away. Cadence 21 + 1 = 22, the longest 30-day-valid gap.
    const late = since != null && since >= cadence + 1;
    if (!((onPhase && rested) || late || since == null || catchup)) continue;
    const group = catchup ? "CATCHUP" : tier;
    due.push({ c, tier, group, overdue, cadence });
  }
  const groupRank = { T1: 0, T2: 1, CATCHUP: 2, T3: 3, T4: 4 };
  due.sort((a, b) => {
    if (groupRank[a.group] !== groupRank[b.group]) return groupRank[a.group] - groupRank[b.group];
    if (a.group === "CATCHUP") {
      const t = Number(Boolean(b.c.served?.top50)) - Number(Boolean(a.c.served?.top50));
      if (t) return t;
    }
    if (a.overdue !== b.overdue) return b.overdue - a.overdue;
    if (a.c.score !== b.c.score) return b.c.score - a.c.score;
    return a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0;
  });
  return due;
}

/**
 * Today's read list: due products, deduplicated, cut to `cap`, then filled with
 * spare room: tomorrow's due products pulled forward (T2, T3, T4 in that
 * order, by score), then exploration (products with fewer than two readings in
 * 35 days, by score).
 *
 * @returns {{ ids: string[], tierById: Map, dueCount: number, pulled: number,
 *   explored: number, catchup: number, catchupLeft: number, cut: number,
 *   byGroup: object }}
 */
export function buildDailyList({
  assigned, today, cap, shrink = null,
  readToday = new Set(), detailToday = new Set(),
}) {
  const due = selectDue({ assigned, today, shrink, readToday, detailToday });
  const seen = new Set();
  const ids = [];
  const tierById = new Map();
  const byGroup = { T1: 0, T2: 0, CATCHUP: 0, T3: 0, T4: 0, PULL: 0, EXPLORE: 0 };
  let cut = 0;
  for (const d of due) {
    if (seen.has(d.c.id)) continue;
    seen.add(d.c.id);
    if (ids.length >= cap) { cut++; continue; }
    ids.push(d.c.id);
    tierById.set(d.c.id, d.tier);
    byGroup[d.group]++;
  }
  const dueCount = ids.length;

  let pulled = 0, explored = 0;
  if (ids.length < cap) {
    const tomorrow = dayNumber(today) + 1;
    const pull = [];
    for (const c of assigned) {
      if (seen.has(c.id) || readToday.has(c.id) || detailToday.has(c.id)) continue;
      const tier = effectiveTier(c, shrink);
      if (tier === "T1") continue;
      const cadence = cadenceFor(tier, shrink);
      if (tomorrow % cadence !== phaseOf(c.id, cadence)) continue;
      pull.push({ c, tier });
    }
    pull.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) || b.c.score - a.c.score);
    for (const p of pull) {
      if (ids.length >= cap) break;
      seen.add(p.c.id); ids.push(p.c.id); tierById.set(p.c.id, p.tier); pulled++;
    }
  }
  if (ids.length < cap) {
    const explore = assigned
      .filter((c) => !seen.has(c.id) && !readToday.has(c.id) && !detailToday.has(c.id) && c.readings35 < UNCERTAINTY_MIN_READINGS)
      .sort((a, b) => b.score - a.score);
    for (const c of explore) {
      if (ids.length >= cap) break;
      seen.add(c.id); ids.push(c.id); tierById.set(c.id, effectiveTier(c, shrink)); explored++;
    }
  }
  const inList = new Set(ids);
  byGroup.PULL = pulled;
  byGroup.EXPLORE = explored;
  return {
    ids, tierById, dueCount, pulled, explored, cut, byGroup,
    catchup: byGroup.CATCHUP,
    catchupLeft: assigned.filter((c) => isStaleServed(c, today) && !inList.has(c.id)).length,
  };
}

// ---------------------------------------------------------------------------
// Retry (spec 3.10)
// ---------------------------------------------------------------------------

/** HTTP statuses worth one more try: network failure (0), rate limit, 5xx. */
export function isTransientStatus(status) {
  return status === 0 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * Ids to read again after the main pass. Not 404 (the product is gone, and the
 * strike logic owns that), not 402 (out of credits), not an answer that came
 * back unreadable (a retry would pay again for the same empty body). Capped at
 * the reserve so a bad night cannot double the bill.
 *
 * @param {{id:string,status:number}[]} results
 */
export function selectRetries(results, reserve = RETRY_RESERVE) {
  const seen = new Set();
  const out = [];
  for (const r of results) {
    if (!isTransientStatus(r.status) || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r.id);
    if (out.length >= reserve) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Smaller selections
// ---------------------------------------------------------------------------

/**
 * Which phase 1 queries run today when a limit is set. The queries are put in
 * a fixed order by the hash of their text and a window of `limit` of them
 * slides one window per day, so every query still runs on most nights
 * (limit / total of them) and a niche is not dropped as a block.
 * @returns {Set<number>} indices into `queries`
 */
export function pickQuerySubset(queries, limit, dateStr) {
  const n = queries.length;
  if (!limit || limit >= n) return new Set(queries.map((_, i) => i));
  const order = queries
    .map((q, i) => ({ i, h: stableHash(q) }))
    .sort((a, b) => a.h - b.h || a.i - b.i)
    .map((x) => x.i);
  const start = (dayNumber(dateStr) * limit) % n;
  const out = new Set();
  for (let k = 0; k < limit; k++) out.add(order[(start + k) % n]);
  return out;
}

/**
 * Null-sold (no count yet) products ranked by the summed views of their videos
 * posted in the last 14 days; products with no recent video follow, oldest
 * cursor first, so a slot is never left empty while candidates exist.
 *
 * @param {{product_id:string,last_snapshot_date?:string|null}[]} products
 * @param {Map<string,number>} recentViews product_id -> summed views
 */
export function orderNullSold(products, recentViews, limit) {
  const rows = products.map((p) => ({
    p,
    views: recentViews.get(String(p.product_id)) || 0,
  }));
  rows.sort((a, b) => {
    if (a.views !== b.views) return b.views - a.views;
    const ad = a.p.last_snapshot_date || "", bd = b.p.last_snapshot_date || "";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return String(a.p.product_id) < String(b.p.product_id) ? -1 : 1;
  });
  return rows.slice(0, limit).map((r) => r.p);
}

/**
 * Phase 4 (price fill) selection: served products first, then fewest recorded
 * 404 strikes, then the longest-untouched. Ids already in today's read list or
 * with a detail snapshot today are dropped (one fetch per id per run).
 *
 * @param {{product_id:string, updated_at?:string|null, price_404_strikes?:number}[]} rows
 * @param {{servedIds:Set<string>, skipIds:Set<string>, max:number}} o
 */
export function orderPhase4(rows, { servedIds, skipIds, max }) {
  const seen = new Set();
  const keep = [];
  for (const r of rows) {
    const id = String(r.product_id);
    if (skipIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    keep.push(r);
  }
  keep.sort((a, b) => {
    const sa = servedIds.has(String(a.product_id)) ? 0 : 1;
    const sb = servedIds.has(String(b.product_id)) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ka = a.price_404_strikes || 0, kb = b.price_404_strikes || 0;
    if (ka !== kb) return ka - kb;
    const ua = a.updated_at || "", ub = b.updated_at || "";
    if (ua !== ub) return ua < ub ? -1 : 1;
    return String(a.product_id) < String(b.product_id) ? -1 : 1;
  });
  return keep.slice(0, max);
}

/**
 * Which video each product's head pick is: the T1/T2 products with the fewest
 * videos posted in the last 7 days, weighted by GMV rate (a product that sells
 * a lot and has no fresh video comes first).
 *   priority = gmvRate / (1 + recentVideos)
 * @param {{id:string, tier:string, gmvRate:number}[]} assigned
 * @param {Map<string,number>} recentCount product_id -> videos in the last 7 days
 */
export function pickRecencyProducts(assigned, recentCount, limit) {
  return assigned
    .filter((c) => c.tier === "T1" || c.tier === "T2")
    .map((c) => ({ c, pri: (c.gmvRate || 0) / (1 + (recentCount.get(c.id) || 0)) }))
    .sort((a, b) => b.pri - a.pri || (a.c.id < b.c.id ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.c);
}
