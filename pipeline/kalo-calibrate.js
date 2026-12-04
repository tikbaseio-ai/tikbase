#!/usr/bin/env node
/**
 * Kalodata calibration report: how do Kalodata's numbers relate to ours?
 *
 *   node pipeline/kalo-calibrate.js                      # committed SYNTHETIC fixture, runs anywhere
 *   node pipeline/kalo-calibrate.js --fixture f.json     # both sides from one JSON file
 *   node pipeline/kalo-calibrate.js --ours ours.json [--kalodata-dir DIR]
 *                                                       # our side from a JSON file, Kalodata from the
 *                                                       # newest local CSV pair (default $KALODATA_DIR
 *                                                       # or /workspace/kalodata-daily)
 *   node pipeline/kalo-calibrate.js --db [--write-ours ours.json]
 *                                                       # SELECT-only read of the database, creds from env
 *   add --json for machine output (default is a markdown report)
 *
 * READ-ONLY. It never calls Kalodata or ScrapeCreators, spends no credits, and
 * with --db it only issues select queries (SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY from the environment; nothing is stored in the repo).
 * It changes no calibration setting: the proposal it prints is a number for a
 * human to look at, never an input to anything.
 *
 * The committed fixture holds invented numbers on purpose. The repo is public and
 * Kalodata's figures are theirs, so real Kalodata values are read from local files
 * or the private kalodata_cache table at run time and are never committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newestPair, parseProducts, parseCreators } from './kalodata-parse.js';

const DAY = 86400000;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const pos = (v) => (num(v) != null && num(v) > 0 ? num(v) : null);
const dayMs = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
const round = (n, p = 3) => (n == null ? null : Math.round(n * 10 ** p) / 10 ** p);

export function median(xs) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/**
 * How much weight n observations carry. A window mismatch (our reading does not
 * cover Kalodata's window) caps the label, because the ratio then measures
 * seasonality and definitions together, not Kalodata's bias.
 */
export function confidence(n, { windowMatched = true } = {}) {
  let level = n < 3 ? 0 : n < 6 ? 1 : n < 10 ? 2 : n < 30 ? 3 : 4;
  if (!windowMatched) level = Math.min(level, 1);
  return ['insufficient', 'very low', 'low', 'moderate', 'good'][level];
}

function stats(ratios) {
  const r = ratios.filter((x) => Number.isFinite(x));
  return {
    n: r.length,
    median: round(median(r)),
    min: r.length ? round(Math.min(...r)) : null,
    max: r.length ? round(Math.max(...r)) : null,
    within10pct: r.filter((x) => Math.abs(x - 1) <= 0.1).length,
  };
}

/** Kalodata's window as printed ("Last 30 Days (11/01 ~ 11/30)") against the file date: 30 whole days ending the day before the pull. */
export function kalodataWindow(sourceDate, windowKey = 'last_30d') {
  const m = /^last_(\d+)d$/.exec(windowKey);
  const days = m ? Number(m[1]) : 30;
  const end = dayMs(sourceDate) - DAY;
  return { days, start: new Date(end - (days - 1) * DAY).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10) };
}

/**
 * Our measured daily sales rate from stored snapshots: the newest reading against
 * the oldest one inside the 14 days before it (at least 2 days apart). Returns
 * null when there is no such pair or sold_count went backwards.
 */
export function snapshotRate(snapshots, { maxLookbackDays = 14, minSpanDays = 2 } = {}) {
  const s = (snapshots || [])
    .filter((x) => x && x.date && num(x.sold_count) != null)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (s.length < 2) return null;
  const latest = s[s.length - 1];
  const base = s.find((x) => {
    const span = (dayMs(latest.date) - dayMs(x.date)) / DAY;
    return span >= minSpanDays && span <= maxLookbackDays;
  });
  if (!base) return null;
  const span = (dayMs(latest.date) - dayMs(base.date)) / DAY;
  const delta = latest.sold_count - base.sold_count;
  if (delta < 0) return null;
  return { perDay: delta / span, spanDays: span, from: base.date, to: latest.date, latestPrice: pos(latest.sale_price) };
}

function ourPrice(o) {
  const direct = pos(o?.sale_price);
  if (direct) return { value: direct, from: 'products.sale_price' };
  const snaps = [...(o?.snapshots || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const last = [...snaps].reverse().find((x) => pos(x.sale_price));
  return last ? { value: pos(last.sale_price), from: 'latest snapshot' } : null;
}

/** Product-by-product comparison. `products` is [{ product_id, kalodata, ours|null }]. */
export function analyzeProducts(products, window) {
  const rows = products.map((p) => {
    const k = p.kalodata || {};
    const o = p.ours || null;
    const kUnits = pos(k.units_sold);
    const kRev = pos(k.revenue);
    const kLo = pos(k.price_min);
    const kHi = pos(k.price_max) ?? kLo;
    const kMid = kLo != null ? (kLo + kHi) / 2 : null;
    const isRange = kLo != null && kHi != null && kHi > kLo;
    const implied = kUnits && kRev ? kRev / kUnits : null;

    const price = o ? ourPrice(o) : null;
    const rate = o ? snapshotRate(o.snapshots) : null;
    const staleDays = rate ? Math.round((dayMs(window.end) - dayMs(rate.to)) / DAY) : null;
    // The reading covers Kalodata's window only if its newest snapshot sits inside it.
    const inWindow = rate ? dayMs(rate.to) >= dayMs(window.start) : false;
    const measured30 = rate ? rate.perDay * window.days : null;
    const modeled = o?.modeled30 && num(o.modeled30.estPeriodUnitsSold) != null ? o.modeled30 : null;

    return {
      product_id: p.product_id,
      inDb: !!o,
      price: {
        ours: price?.value ?? null,
        oursFrom: price?.from ?? null,
        kalodataLow: kLo, kalodataHigh: kHi, kalodataIsRange: isRange,
        ratio: price && kMid ? round(kMid / price.value) : null,
        oursInsideKalodataRange: price && kLo != null ? price.value >= kLo * 0.99 && price.value <= kHi * 1.01 : null,
      },
      impliedPrice: {
        kalodata: implied ? round(implied, 2) : null,
        vsListedMid: implied && kMid ? round(implied / kMid) : null,
        // A range is consistent when the implied price sits inside it, a single price when within 10%.
        consistent: implied && kLo != null ? (isRange ? implied >= kLo * 0.99 && implied <= kHi * 1.01 : Math.abs(implied / kLo - 1) <= 0.1) : null,
      },
      units: {
        kalodata30d: kUnits,
        measuredRunRate30d: measured30 != null ? Math.round(measured30) : null,
        measuredFrom: rate ? `${rate.from}..${rate.to}` : null,
        snapshotAgeDaysAtWindowEnd: staleDays,
        measuredCoversWindow: inWindow,
        kalodataOverMeasured: measured30 ? round(kUnits / measured30) : null,
        modeled30d: modeled ? modeled.estPeriodUnitsSold : null,
        kalodataOverModeled: modeled && modeled.estPeriodUnitsSold > 0 && kUnits ? round(kUnits / modeled.estPeriodUnitsSold, 1) : null,
      },
      revenue: {
        kalodata30d: kRev,
        modeled30d: modeled ? num(modeled.estRevenue) : null,
        kalodataOverModeled: modeled && num(modeled.estRevenue) > 0 && kRev ? round(kRev / num(modeled.estRevenue), 1) : null,
        // Revenue the way we would compute it from Kalodata's own units and OUR price.
        kalodataUnitsTimesOurPrice: kUnits && price ? Math.round(kUnits * price.value) : null,
      },
      commission: {
        kalodata: num(k.commission_rate),
        ours: num(o?.commission_rate),
        oursUsable: pos(o?.commission_rate) != null,
      },
    };
  });
  return rows;
}

export function summarizeProducts(rows, window) {
  const inDb = rows.filter((r) => r.inDb);
  const priceStats = stats(rows.map((r) => r.price.ratio));
  const implausible = rows.filter((r) => r.price.ratio != null && (r.price.ratio < 0.2 || r.price.ratio > 5)).length;
  const trimmed = stats(rows.map((r) => r.price.ratio).filter((x) => x != null && x >= 0.2 && x <= 5));
  const priceRangeRows = rows.filter((r) => r.price.kalodataIsRange && r.price.ours != null);
  const impliedAll = rows.map((r) => r.impliedPrice.vsListedMid).filter((x) => x != null);
  const impliedStats = stats(impliedAll);
  const impliedInconsistent = rows.filter((r) => r.impliedPrice.consistent === false).length;
  const measuredAll = rows.filter((r) => r.units.kalodataOverMeasured != null);
  const measuredIn = measuredAll.filter((r) => r.units.measuredCoversWindow);
  const modeledRows = rows.filter((r) => r.units.kalodataOverModeled != null);
  const revModeled = rows.filter((r) => r.revenue.kalodataOverModeled != null);
  const kaloCommission = rows.filter((r) => r.commission.kalodata != null).length;
  const oursCommission = inDb.filter((r) => r.commission.oursUsable).length;

  return [
    {
      metric: 'price',
      n: priceStats.n, of: rows.length,
      ratio: priceStats,
      confidence: confidence(priceStats.n),
      finding:
        `Kalodata price over our stored price: median ${priceStats.median}, ${priceStats.within10pct} of ${priceStats.n} within 10%. ` +
        `Kalodata price ranges among comparable rows: ${priceRangeRows.length}; ours is a single value, ` +
        `inside the range for ${priceRangeRows.filter((r) => r.price.oursInsideKalodataRange).length} of ${priceRangeRows.length}. ` +
        `${implausible} ratio(s) implausible (under 0.2 or over 5), which points at a wrong stored price on our side, not at Kalodata; ` +
        `without them the median is ${trimmed.median} over n=${trimmed.n}.`,
    },
    {
      metric: 'revenue_per_unit (Kalodata internal)',
      internal: true,
      n: impliedStats.n, of: rows.length,
      ratio: impliedStats,
      confidence: confidence(impliedStats.n),
      finding:
        `Kalodata revenue divided by Kalodata units, over its own listed price: median ${impliedStats.median}, range ${impliedStats.min} to ${impliedStats.max}; ` +
        `${impliedInconsistent} of ${impliedAll.length} are not consistent with the listed price (outside the range, or more than 10% off a single price). ` +
        (impliedAll.length && impliedInconsistent / impliedAll.length > 0.25
          ? 'So Kalodata revenue is NOT units times the listed price: it behaves like modeled GMV with its own realized price (discounts, bundles, variant mix). Our estRevenue is units times one price.'
          : 'Here Kalodata revenue is close to units times the listed price.'),
    },
    {
      metric: 'units_30d vs our measured snapshot run-rate',
      n: measuredAll.length, nCoveringWindow: measuredIn.length, of: rows.length,
      ratio: stats(measuredAll.map((r) => r.units.kalodataOverMeasured)),
      ratioWindowCovered: stats(measuredIn.map((r) => r.units.kalodataOverMeasured)),
      confidence: confidence(measuredIn.length, { windowMatched: measuredIn.length > 0 }),
      finding:
        `${measuredAll.length} products have a snapshot pair, but only ${measuredIn.length} has one inside Kalodata's window (${window.start} to ${window.end}). ` +
        'The rest are August readings, so their ratio mixes seasonality (Black Friday, Q4 gifting) with any Kalodata bias and cannot be used as a bias.',
    },
    {
      metric: 'units_30d vs our modeled estimate',
      n: modeledRows.length, of: rows.length,
      ratio: stats(modeledRows.map((r) => r.units.kalodataOverModeled)),
      confidence: confidence(modeledRows.length),
      finding:
        `Where we hold a cached modeled 30d figure (${modeledRows.length} of ${rows.length}; the cache keeps only the top 400 per key), Kalodata is higher by a factor of ` +
        `${stats(modeledRows.map((r) => r.units.kalodataOverModeled)).min ?? 'n/a'} to ${stats(modeledRows.map((r) => r.units.kalodataOverModeled)).max ?? 'n/a'}. ` +
        ((stats(modeledRows.map((r) => r.units.kalodataOverModeled)).min ?? 0) > 20
          ? 'A gap that large is a data fault (stale video views feeding the view model), not a rate that a ratio should absorb.'
          : 'With so few rows this is an observation, not a bias.'),
    },
    {
      metric: 'revenue_30d vs our modeled estRevenue',
      n: revModeled.length, of: rows.length,
      ratio: stats(revModeled.map((r) => r.revenue.kalodataOverModeled)),
      confidence: confidence(revModeled.length),
      finding: 'Same cause and same caveat as units: estRevenue is modeled units times a single price.',
    },
    {
      metric: 'commission_rate',
      n: Math.min(kaloCommission, oursCommission), of: rows.length,
      ratio: null,
      confidence: confidence(oursCommission),
      finding:
        `Kalodata has a rate for ${kaloCommission} of ${rows.length}; we have a usable one (above 0) for ${oursCommission} of ${inDb.length} products in our database. ` +
        'There is nothing to compare, so this is a pure gap fill, not a calibration.',
    },
  ];
}

export function analyzeCreators(creators) {
  return creators.map((c) => {
    const k = c.kalodata || {};
    const o = c.ours || null;
    const kRev = pos(k.revenue);
    const kUnits = pos(k.units_sold);
    const kFollowers = pos(k.followers);
    const oursGmv = pos(o?.attributedGmv);
    return {
      handle: c.handle,
      inDb: !!o,
      gmv: {
        kalodata30d: kRev,
        ours: oursGmv,
        kalodataOverOurs: oursGmv && kRev ? round(kRev / oursGmv, 1) : null,
      },
      followers: { kalodata: kFollowers, ours: pos(o?.followers) },
      unitsSold: kUnits,
      impliedPricePerUnit: kRev && kUnits ? round(kRev / kUnits, 2) : null,
      followerChange: num(k.follower_change),
      followerChangeSuspect: num(k.follower_change) === 0 && kFollowers != null && kFollowers > 10000,
    };
  });
}

export function summarizeCreators(rows) {
  const gmv = stats(rows.map((r) => r.gmv.kalodataOverOurs));
  const followersBoth = rows.filter((r) => r.followers.kalodata && r.followers.ours).length;
  const inDb = rows.filter((r) => r.inDb).length;
  const suspect = rows.filter((r) => r.followerChangeSuspect).map((r) => r.handle);
  const implied = rows.map((r) => r.impliedPricePerUnit).filter((x) => x != null);
  return [
    {
      metric: 'creator_gmv_30d',
      n: gmv.n, of: rows.length,
      ratio: gmv,
      confidence: confidence(gmv.n),
      finding:
        `${inDb} of ${rows.length} creators are in our database, but only ${gmv.n} has a nonzero modeled GMV in our creator ranking. ` +
        'Our figure is the sum over products we rank, from videos in the window; Kalodata attributes GMV from live sales. One point is not a ratio.',
    },
    {
      metric: 'creator_followers',
      n: followersBoth, of: rows.length,
      ratio: null,
      confidence: confidence(followersBoth),
      finding: 'We store no follower counts at all (creators has no followers column), so Kalodata is the only source; nothing to calibrate.',
    },
    {
      metric: 'creator_units_30d',
      n: 0, of: rows.length,
      ratio: null,
      confidence: 'insufficient',
      finding: `We hold no creator-level unit counts. Kalodata's implied revenue per unit ranges ${implied.length ? round(Math.min(...implied), 2) : 'n/a'} to ${implied.length ? round(Math.max(...implied), 2) : 'n/a'} across ${implied.length} creators.`,
    },
    {
      metric: 'creator_follower_change',
      n: rows.filter((r) => r.followerChange != null).length, of: rows.length,
      ratio: null,
      confidence: 'insufficient',
      finding: suspect.length
        ? `Suspect values: ${suspect.map((h) => '@' + h).join(', ')} show a 30 day follower change of exactly 0 with a large follower count, which looks like a missing value rather than a measurement.`
        : 'No suspect follower-change values.',
    },
  ];
}

const SPEC_NOTES = {
  window: (w) => `Kalodata "Last 30 Days" is 30 whole calendar days ending the day before the pull (${w.start} to ${w.end}). Ours is a trailing window ending at the snapshot or precompute time, normalised to 30 days.`,
  units: 'Kalodata units are modeled estimates of units sold in the window (not a lifetime counter). Ours are either a measured sold_count delta (lifetime counter differences) or a view-based model.',
  revenue: 'Kalodata revenue is modeled GMV with its own realized price. Ours is units times one stored price.',
  price: 'Kalodata price is a listed price or a min to max range across variants. Ours is one stored value.',
  rounding: 'All Kalodata values are rounded display strings (3 to 4 significant figures), so ratios carry about 0.1% rounding noise at best.',
};

/**
 * A ratio for a human to look at, never applied. It is only called recommended
 * when n is large, the window matched and the spread is tight; with a sample this
 * small it never is.
 */
export function proposeCalibration(summary) {
  const out = {};
  for (const s of summary) {
    if (s.internal || !s.ratio || s.ratio.median == null) continue;
    const spread = s.ratio.max != null && s.ratio.min != null && s.ratio.median ? (s.ratio.max - s.ratio.min) / s.ratio.median : null;
    out[s.metric] = {
      observedMedianRatio: s.ratio.median,
      n: s.n,
      confidence: s.confidence,
      relativeSpread: spread == null ? null : round(spread, 2),
      recommended: s.n >= 30 && s.confidence === 'good' && spread != null && spread <= 0.5,
    };
  }
  return out;
}

export function buildReport(input) {
  const sourceDate = input.sourceDate || input.meta?.sourceDate || null;
  const window = kalodataWindow(sourceDate || new Date().toISOString().slice(0, 10), input.windowKey || 'last_30d');
  const productRows = analyzeProducts(input.products || [], window);
  const creatorRows = analyzeCreators(input.creators || []);
  const productSummary = summarizeProducts(productRows, window);
  const creatorSummary = summarizeCreators(creatorRows);
  return {
    sourceDate, window,
    notes: { window: SPEC_NOTES.window(window), units: SPEC_NOTES.units, revenue: SPEC_NOTES.revenue, price: SPEC_NOTES.price, rounding: SPEC_NOTES.rounding },
    overlap: {
      products: { kalodata: (input.products || []).length, inDb: productRows.filter((r) => r.inDb).length },
      creators: { kalodata: (input.creators || []).length, inDb: creatorRows.filter((r) => r.inDb).length },
    },
    productSummary, creatorSummary, productRows, creatorRows,
    proposal: { note: 'For a human to read. Nothing here is applied; enabling any ratio is a separate decision.', ...proposeCalibration([...productSummary, ...creatorSummary]) },
  };
}

// ---- input loading -------------------------------------------------------

/** Join Kalodata rows (parsed CSV / kalodata_cache rows) with our side. */
export function joinSides(kalo, ours) {
  const byId = new Map((ours?.products || []).map((p) => [String(p.product_id), p]));
  const byHandle = new Map((ours?.creators || []).map((c) => [String(c.handle).toLowerCase(), c]));
  return {
    sourceDate: kalo.date,
    products: kalo.products.map((r) => ({
      product_id: r.product_id,
      kalodata: {
        units_sold: r.units_sold, revenue: r.revenue, price_min: r.price_min, price_max: r.price_max,
        commission_rate: r.commission_rate, growth: r.growth, rank: r.rank,
      },
      ours: byId.get(String(r.product_id)) || null,
    })),
    creators: kalo.creators.map((r) => ({
      handle: r.handle,
      kalodata: { revenue: r.revenue, units_sold: r.units_sold, followers: r.followers, follower_change: r.follower_change, rank: r.rank },
      ours: byHandle.get(String(r.handle).toLowerCase()) || null,
    })),
  };
}

export function loadKalodataCsv(dir) {
  const pair = newestPair(fs.readdirSync(dir));
  if (!pair) throw new Error(`no YYYY-MM-DD-products.csv + creators.csv pair in ${dir}`);
  return {
    date: pair.date,
    products: parseProducts(fs.readFileSync(path.join(dir, pair.products), 'utf8'), pair.date),
    creators: parseCreators(fs.readFileSync(path.join(dir, pair.creators), 'utf8'), pair.date),
  };
}

/**
 * SELECT-only read of both sides. `supabase` is a supabase-js client; this uses
 * select(), eq(), in() and order() and nothing that writes.
 */
export async function loadFromDb(supabase) {
  const must = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data || []; };
  const kp = must(await supabase.from('kalodata_cache').select('*').eq('entity_type', 'product').eq('window_key', 'last_30d').order('source_date', { ascending: false }).limit(200), 'kalodata_cache products');
  const kc = must(await supabase.from('kalodata_cache').select('*').eq('entity_type', 'creator').eq('window_key', 'last_30d').order('source_date', { ascending: false }).limit(200), 'kalodata_cache creators');
  const newest = (rows) => { const d = rows[0]?.source_date; return { date: d ? String(d) : null, rows: rows.filter((r) => String(r.source_date) === String(d)) }; };
  const P = newest(kp), C = newest(kc);
  const ids = P.rows.map((r) => r.product_id).filter(Boolean);
  const prod = ids.length ? must(await supabase.from('products').select('product_id,sale_price,sold_count,commission_rate,last_snapshot_date').in('product_id', ids), 'products') : [];
  const snaps = ids.length ? must(await supabase.from('product_snapshots').select('product_id,snapshot_date,sold_count,sale_price').in('product_id', ids).order('snapshot_date', { ascending: true }).limit(5000), 'product_snapshots') : [];
  const handles = C.rows.map((r) => r.handle).filter(Boolean);
  const cr = handles.length ? must(await supabase.from('creators').select('handle,videos_count,products_count,last_seen').in('handle', handles), 'creators') : [];
  const ours = {
    products: prod.map((p) => ({
      ...p,
      snapshots: snaps.filter((s) => s.product_id === p.product_id).map((s) => ({ date: String(s.snapshot_date), sold_count: s.sold_count, sale_price: s.sale_price })),
      modeled30: null, // the cached payload is large; add it to --ours by hand if wanted
    })),
    creators: cr.map((c) => ({ ...c, followers: null, attributedGmv: null })),
  };
  const toRow = (r) => ({ ...r, source_date: String(r.source_date) });
  return { kalo: { date: P.date || C.date, products: P.rows.map(toRow), creators: C.rows.map(toRow) }, ours };
}

// ---- output ---------------------------------------------------------------

export function renderMarkdown(rep) {
  const L = [];
  const fmt = (r) => (r ? `median ${r.median} (min ${r.min}, max ${r.max}), within 10%: ${r.within10pct}/${r.n}` : 'n/a');
  L.push(`Kalodata file ${rep.sourceDate}, window ${rep.window.start} to ${rep.window.end}.`);
  L.push(`Overlap: products ${rep.overlap.products.inDb} of ${rep.overlap.products.kalodata} in our database; creators ${rep.overlap.creators.inDb} of ${rep.overlap.creators.kalodata}.`, '');
  L.push('| metric | n | confidence | ratio (Kalodata / ours) | finding |', '|---|---|---|---|---|');
  for (const s of [...rep.productSummary, ...rep.creatorSummary]) {
    L.push(`| ${s.metric} | ${s.n}/${s.of} | ${s.confidence} | ${fmt(s.ratio)} | ${s.finding.replace(/\|/g, '/')} |`);
  }
  L.push('', 'Definitions:');
  for (const v of Object.values(rep.notes)) L.push(`- ${v}`);
  L.push('', 'Proposal (never applied):', '```json', JSON.stringify(rep.proposal, null, 2), '```');
  return L.join('\n');
}

function parseArgs(argv) {
  const a = { json: false, db: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--json') a.json = true;
    else if (x === '--db') a.db = true;
    else if (['--fixture', '--ours', '--kalodata-dir', '--write-ours'].includes(x)) a[x.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[++i];
    else throw new Error(`unknown argument ${x}`);
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let input;
  if (args.db) {
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('--db needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment');
    const { createClient } = await import('@supabase/supabase-js');
    const { kalo, ours } = await loadFromDb(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
    if (args.writeOurs) fs.writeFileSync(args.writeOurs, JSON.stringify(ours, null, 1));
    input = joinSides(kalo, ours);
  } else if (args.ours) {
    const dir = args.kalodataDir || process.env.KALODATA_DIR || '/workspace/kalodata-daily';
    input = joinSides(loadKalodataCsv(dir), JSON.parse(fs.readFileSync(args.ours, 'utf8')));
  } else {
    const file = args.fixture || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'kalo-calibrate.fixture.json');
    input = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!args.fixture) console.error('note: using the committed SYNTHETIC fixture (invented numbers). Pass --ours/--kalodata-dir or --db for real data.');
  }
  const rep = buildReport(input);
  console.log(args.json ? JSON.stringify(rep, null, 2) : renderMarkdown(rep));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`kalo-calibrate: ${e.message}`); process.exit(1); });
}
