/**
 * Database reads and writes for the tiered fetch strategy. The decisions are in
 * fetch-scheduler.js; this file only moves rows. Every function takes the
 * supabase client, so nothing here runs at import time.
 *
 * THE MIGRATION MAY NOT BE APPLIED YET
 * migrations/manual/2026-12-05-fetch-strategy-tiers.sql is applied by hand, so
 * the pipeline must run without it. probeSchema() asks the database once which
 * pieces exist and the rest of the code reads `caps`: without the tier columns
 * tiers follow rank alone (no hysteresis, nothing persisted); without
 * product_snapshots.source no source label is written and a T1 product is read
 * even if a search reading landed today; without video_view_snapshots no view
 * history is kept. Each gap is logged once, and the run continues.
 *
 * PostgREST caps a response at 1000 rows whatever .limit() says, so every big
 * read is a keyset loop and a failed page throws (a partial read must never be
 * mistaken for the whole table).
 */
import { SNAPSHOT_WINDOW_DAYS, SERVED_TOP_N, KALODATA_LISTED_DAYS } from "./fetch-config.js";
import { addDays } from "./fetch-scheduler.js";

const PAGE = 1000;

export const caps = {
  probed: false,
  tierState: false,
  snapshotSource: false,
  viewSnapshots: false,
};

/** Is this error "the column or table is not there" rather than a real failure? */
export function isMissingSchema(error) {
  if (!error) return false;
  const code = String(error.code || "");
  if (["42703", "42P01", "PGRST204", "PGRST205"].includes(code)) return true;
  return /does not exist|could not find the .* (column|table)|schema cache/i.test(String(error.message || ""));
}

const TIER_COLUMNS = "fetch_tier,tier_since,tier_below_runs,last_demoted_at,tier_checked_on";

/**
 * Ask once which parts of the migration exist. A probe that fails for another
 * reason (network) leaves the capability off, which is the safe direction.
 */
export async function probeSchema(supabase, log = console.log) {
  const probe = async (table, columns) => {
    const { error } = await supabase.from(table).select(columns).limit(1);
    if (!error) return true;
    if (!isMissingSchema(error)) log(`  [WARN] schema probe on ${table} failed (${error.message}); treating as not applied`);
    return false;
  };
  caps.tierState = await probe("products", TIER_COLUMNS);
  caps.snapshotSource = await probe("product_snapshots", "source");
  caps.viewSnapshots = await probe("video_view_snapshots", "video_id");
  caps.probed = true;
  const missing = [
    !caps.tierState && "products tier columns (tier state is not persisted, no demotion hysteresis)",
    !caps.snapshotSource && "product_snapshots.source (readings are not labelled)",
    !caps.viewSnapshots && "video_view_snapshots (no view history)",
  ].filter(Boolean);
  if (missing.length) {
    log(
      `  [WARN] migrations/manual/2026-12-05-fetch-strategy-tiers.sql is not fully applied. ` +
        `Running without: ${missing.join("; ")}.`,
    );
  } else {
    log("  Fetch-strategy schema present (tier state, snapshot source, view snapshots).");
  }
  return caps;
}

/** Keyset loop: `fetchAfter(lastKey)` returns the next page. Throws on a failed page. */
async function eachPage(what, fetchAfter, keyOf, onPage) {
  let last = null;
  let total = 0;
  for (;;) {
    const { data, error } = await fetchAfter(last);
    if (error) throw new Error(`${what} failed after ${total} rows: ${error.message}`);
    if (!data || !data.length) break;
    onPage(data);
    total += data.length;
    const next = keyOf(data[data.length - 1]);
    if (JSON.stringify(next) === JSON.stringify(last)) throw new Error(`${what}: key did not advance past ${JSON.stringify(last)}`);
    last = next;
    if (data.length < PAGE) break;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/**
 * Every eligible product (sold_count > 0, not price_unavailable) with the
 * stored tier state. Returns a Map product_id -> candidate (readings not yet
 * attached).
 */
export async function loadProducts(supabase) {
  const cols =
    "product_id,created_at,niche_slug,sale_price,sold_count,last_snapshot_date" +
    (caps.tierState ? `,${TIER_COLUMNS}` : "");
  const out = new Map();
  await eachPage(
    "candidate products",
    (last) => {
      let q = supabase
        .from("products")
        .select(cols)
        .gt("sold_count", 0)
        .or("price_unavailable.is.null,price_unavailable.eq.false");
      if (last) q = q.gt("product_id", last);
      return q.order("product_id", { ascending: true }).limit(PAGE);
    },
    (r) => r.product_id,
    (rows) => {
      for (const r of rows) {
        const id = String(r.product_id);
        out.set(id, {
          id,
          createdAt: r.created_at,
          niche: r.niche_slug,
          salePrice: r.sale_price,
          soldCount: r.sold_count,
          lastSnapshotDate: r.last_snapshot_date,
          readings: [],
          lastDetailDate: null,
          state: caps.tierState && r.fetch_tier
            ? {
                tier: r.fetch_tier,
                tierSince: r.tier_since,
                belowRuns: r.tier_below_runs || 0,
                lastDemotedAt: r.last_demoted_at,
                checkedOn: r.tier_checked_on,
              }
            : {},
        });
      }
    },
  );
  return out;
}

const isDetail = (source) => source == null || source === "detail";

/**
 * Attach the last readings (positive counts only, newest 4 per product) from
 * the last SNAPSHOT_WINDOW_DAYS days to the candidates. Streams, ordered by
 * (snapshot_date, product_id), so memory stays at four small rows a product.
 * Also sets lastDetailDate from the source label when it exists, else from the
 * stored cursor.
 */
export async function attachReadings(supabase, candidates, today) {
  const since = addDays(today, -SNAPSHOT_WINDOW_DAYS);
  const cols = "product_id,snapshot_date,sold_count,sale_price" + (caps.snapshotSource ? ",source" : "");
  let rows = 0;
  await eachPage(
    "recent snapshots",
    (last) => {
      let q = supabase.from("product_snapshots").select(cols).gte("snapshot_date", since).gt("sold_count", 0);
      if (last) {
        q = q.or(
          `snapshot_date.gt.${last.d},and(snapshot_date.eq.${last.d},product_id.gt.${last.p})`,
        );
      }
      return q.order("snapshot_date", { ascending: true }).order("product_id", { ascending: true }).limit(PAGE);
    },
    (r) => ({ d: r.snapshot_date, p: r.product_id }),
    (page) => {
      for (const r of page) {
        rows++;
        const c = candidates.get(String(r.product_id));
        if (!c) continue;
        c.readings.push({ date: r.snapshot_date, sold: r.sold_count, price: r.sale_price });
        if (c.readings.length > 4) c.readings.shift();
        if (!caps.snapshotSource || isDetail(r.source)) c.lastDetailDate = r.snapshot_date;
      }
    },
  );
  for (const c of candidates.values()) {
    // Without the source label the stored cursor is the best "last detail".
    if (!caps.snapshotSource) c.lastDetailDate = c.lastSnapshotDate ?? c.lastDetailDate;
  }
  return rows;
}

/**
 * Products served from rankings_cache: id -> { any, top50, estPerDay }.
 * estPerDay is the largest estRevenue / window days over every key the product
 * appears in, the prior for a product with no pair.
 */
export async function loadServed(supabase) {
  const { data: keyRows, error } = await supabase
    .from("rankings_cache")
    .select("cache_key")
    .like("cache_key", "products:%")
    .order("cache_key");
  if (error) throw new Error(`rankings_cache keys: ${error.message}`);
  const served = new Map();
  for (const { cache_key } of keyRows || []) {
    const { data: one, error: e } = await supabase
      .from("rankings_cache")
      .select("payload")
      .eq("cache_key", cache_key)
      .maybeSingle();
    if (e) throw new Error(`rankings_cache ${cache_key}: ${e.message}`);
    const days = Number(String(cache_key).split(":").pop()) || 30;
    (one?.payload || []).forEach((p, i) => {
      if (!p?.product_id) return;
      const id = String(p.product_id);
      const s = served.get(id) || { any: true, top50: false, estPerDay: 0 };
      if (i < SERVED_TOP_N) s.top50 = true;
      const per = (Number(p.metrics?.estRevenue) || 0) / days;
      if (per > s.estPerDay) s.estPerDay = per;
      served.set(id, s);
    });
  }
  return served;
}

/** Product ids Kalodata listed in the last 14 days (empty if the table is absent). */
export async function loadKalodataIds(supabase, today, log = console.log) {
  const since = addDays(today, -KALODATA_LISTED_DAYS);
  const ids = new Set();
  try {
    await eachPage(
      "kalodata_cache",
      (last) => {
        let q = supabase
          .from("kalodata_cache")
          .select("id,product_id")
          .eq("entity_type", "product")
          .gte("source_date", since)
          .not("product_id", "is", null);
        if (last != null) q = q.gt("id", last);
        return q.order("id", { ascending: true }).limit(PAGE);
      },
      (r) => r.id,
      (rows) => rows.forEach((r) => ids.add(String(r.product_id))),
    );
  } catch (err) {
    log(`  [WARN] Kalodata-listed ids unavailable (${err.message}); the score term is off this run`);
  }
  return ids;
}

/** Ids with any snapshot today, and the subset read by a detail call. */
export async function loadTodaysReadings(supabase, today) {
  const readToday = new Set();
  const detailToday = new Set();
  const cols = "product_id" + (caps.snapshotSource ? ",source" : "");
  await eachPage(
    "today's snapshots",
    (last) => {
      let q = supabase.from("product_snapshots").select(cols).eq("snapshot_date", today);
      if (last) q = q.gt("product_id", last);
      return q.order("product_id", { ascending: true }).limit(PAGE);
    },
    (r) => r.product_id,
    (rows) => {
      for (const r of rows) {
        const id = String(r.product_id);
        readToday.add(id);
        // Without the source label a search reading cannot be told from a
        // detail one, so nothing counts as detail: T1 is read again rather than
        // skipped on a reading that has no stock or related videos.
        if (caps.snapshotSource && isDetail(r.source)) detailToday.add(id);
      }
    },
  );
  return { readToday, detailToday };
}

/**
 * Persist tier state, grouped by identical values so 54,000 first-run rows are
 * about a hundred updates, not 54,000. No-op when the columns do not exist.
 */
export async function persistTierState(supabase, assigned, log = console.log) {
  if (!caps.tierState) return { written: 0 };
  const groups = new Map();
  for (const c of assigned) {
    if (!c.stateChanged) continue;
    const n = c.next;
    const key = [n.tier, n.tierSince, n.belowRuns, n.lastDemotedAt, n.checkedOn].join("|");
    if (!groups.has(key)) groups.set(key, { n, ids: [] });
    groups.get(key).ids.push(c.id);
  }
  let written = 0;
  for (const { n, ids } of groups.values()) {
    for (let i = 0; i < ids.length; i += 500) {
      const { error } = await supabase
        .from("products")
        .update({
          fetch_tier: n.tier,
          tier_since: n.tierSince,
          tier_below_runs: n.belowRuns,
          last_demoted_at: n.lastDemotedAt,
          tier_checked_on: n.checkedOn,
        })
        .in("product_id", ids.slice(i, i + 500));
      if (error) {
        if (isMissingSchema(error)) {
          caps.tierState = false;
          log(`  [WARN] tier columns went missing mid-run (${error.message}); tier state not persisted`);
          return { written };
        }
        log(`  [WARN] tier state write failed: ${error.message}`);
        return { written };
      }
      written += Math.min(500, ids.length - i);
    }
  }
  return { written };
}

// ---------------------------------------------------------------------------
// Videos
// ---------------------------------------------------------------------------

/** Post time in ms: posted_at, else the unix seconds in the top bits of a TikTok video id. */
export function postedAtMs(row, nowMs = Date.now()) {
  const t = row?.posted_at ? Date.parse(row.posted_at) : NaN;
  if (Number.isFinite(t)) return t;
  const id = String(row?.video_id || "");
  if (!/^\d{16,20}$/.test(id)) return NaN;
  const ms = Number(BigInt(id) >> 32n) * 1000;
  return ms > Date.UTC(2016, 0, 1) && ms <= nowMs + 86400000 ? ms : NaN;
}

/**
 * Videos posted in the last `days` days, per product: { count, views }.
 * Reads each product's stored videos (indexed by product_id) in chunks of 100
 * and filters by post time here, because posted_at exists only on one source
 * and the rest are dated from their id. Throws on a failed page.
 */
export async function loadRecentVideoStats(supabase, productIds, days, nowMs = Date.now()) {
  const cutoff = nowMs - days * 86400000;
  const out = new Map();
  for (let i = 0; i < productIds.length; i += 100) {
    const chunk = productIds.slice(i, i + 100);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("product_videos")
        .select("id,product_id,video_id,posted_at,view_count")
        .in("product_id", chunk)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(`recent video stats failed: ${error.message}`);
      if (!data?.length) break;
      for (const r of data) {
        const at = postedAtMs(r, nowMs);
        if (!(at >= cutoff)) continue;
        const id = String(r.product_id);
        const s = out.get(id) || { count: 0, views: 0 };
        s.count++;
        s.views += Number(r.view_count) || 0;
        out.set(id, s);
      }
      if (data.length < PAGE) break;
    }
  }
  return out;
}

/**
 * Best effort: one row per video per day with the count just seen. No API
 * call. A missing table turns the feature off for the run; any other failure
 * is a warning, never a failed night. Only videos posted within
 * `maxAgeDays` are kept (0 keeps all): window views only ever need recent
 * videos, and every related-videos response carries older ones that would
 * otherwise add tens of thousands of rows a night.
 *
 * @param {{video_id:string, view_count:number, posted_at?:string|null}[]} rows
 */
export async function recordViewSnapshots(supabase, rows, date, { maxAgeDays = 0, log = console.log } = {}) {
  if (!caps.viewSnapshots || !rows?.length) return 0;
  const nowMs = Date.parse(`${date}T12:00:00Z`);
  const best = new Map();
  for (const r of rows) {
    const id = r.video_id ? String(r.video_id) : null;
    const views = Number(r.view_count);
    if (!id || !(views > 0)) continue;
    if (maxAgeDays > 0) {
      const at = postedAtMs(r, nowMs);
      // An undatable id is kept: it is more likely a new video than an old one.
      if (Number.isFinite(at) && at < nowMs - maxAgeDays * 86400000) continue;
    }
    const prev = best.get(id);
    if (!prev || views > prev.view_count) best.set(id, { video_id: id, snapshot_date: date, view_count: Math.trunc(views) });
  }
  const list = [...best.values()];
  let written = 0;
  for (let i = 0; i < list.length; i += 500) {
    const { error } = await supabase
      .from("video_view_snapshots")
      .upsert(list.slice(i, i + 500), { onConflict: "video_id,snapshot_date", ignoreDuplicates: false });
    if (error) {
      if (isMissingSchema(error)) caps.viewSnapshots = false;
      log(`  [WARN] video view snapshots not written (${error.message})`);
      return written;
    }
    written += Math.min(500, list.length - i);
  }
  return written;
}
