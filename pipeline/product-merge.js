/**
 * Writing products without destroying what we already know about them.
 *
 * WHY THIS FILE EXISTS
 * Phases 1 and 2 upserted whole rows every night, so whatever a search happened
 * to return last replaced what was stored:
 *   - Phase 2 always sent sold_count, sale_price, rating and review_count with
 *     `?? null`, so a search result that lacked one blanked a good stored value;
 *     the in-run merge `{...acc, ...p}` let a later null overwrite an earlier
 *     real value the same way.
 *   - Phase 1 takes a product's title and image from a VIDEO anchor (a keyword
 *     label and a video cover) and rewrote the stored title and image with them.
 *   - Both phases rewrote niche_slug and niche_label from whichever query saw
 *     the product last, so a product in two niches flipped every night.
 *
 * Rules, enforced here and tested in product-merge.test.js:
 *   1. A blank value (null, undefined, "", NaN) is never written. It is dropped
 *      from the row, so the stored value stays.
 *   2. Within one run, a later blank never replaces an earlier real value, and
 *      the first niche seen wins.
 *   3. A stored niche is never changed by Phase 1 or Phase 2.
 *   4. Phase 1 ("video" source) fields are provisional: title, image_url and
 *      product_url are only used when nothing is stored. Phase 2 ("shop") titles
 *      are real product titles and may replace a stored one.
 *
 * Database note: products.title, niche_slug and niche_label are NOT NULL with no
 * default, and Postgres checks that on the proposed row BEFORE it resolves the
 * conflict. So an upsert for an existing product has to carry those three
 * columns; they are filled from the stored row (unchanged) unless a rule above
 * lets the new value through. Rows with differing column sets are sent in
 * separate batches, because supabase-js fills a column missing from one row of a
 * batch with NULL, which is exactly the blanking this file prevents.
 *
 * No API calls and no schema change.
 */

import { cleanTitle, cleanPrice } from "./clean-fields.js";

export const NICHE_FIELDS = ["niche_slug", "niche_label"];
const REQUIRED_NOT_NULL = ["title", "niche_slug", "niche_label"];
const PROVISIONAL_FROM_VIDEO = ["title", "image_url", "product_url"];
const EXISTING_COLUMNS = "product_id, title, niche_slug, niche_label, image_url, product_url";

export function isBlank(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === "number") return !Number.isFinite(v);
  if (typeof v === "string") return v.trim() === "";
  return false;
}

/**
 * The row without its blank fields. Titles are cleaned and prices outside
 * (0, 2000] are treated as blank, so a corrupt value is dropped instead of
 * overwriting a stored one (pipeline/clean-fields.js).
 */
export function dropBlanks(row) {
  const out = {};
  for (const [k, v0] of Object.entries(row)) {
    let v = v0;
    if (k === "title") v = cleanTitle(v);
    else if (k === "sale_price" || k === "original_price") v = cleanPrice(v);
    if (!isBlank(v)) out[k] = v;
  }
  return out;
}

/**
 * Collapse rows seen more than once in a run to one per product_id.
 * Later real values replace earlier real values, a blank never replaces
 * anything, and the first non-blank niche is kept.
 */
export function mergeCandidates(rows) {
  const byId = new Map();
  for (const row of rows) {
    const id = String(row.product_id);
    const prev = byId.get(id);
    if (!prev) { byId.set(id, dropBlanks({ ...row, product_id: id })); continue; }
    const next = { ...prev };
    for (const [k, v0] of Object.entries(row)) {
      let v = v0;
      if (k === "title") v = cleanTitle(v);
      else if (k === "sale_price" || k === "original_price") v = cleanPrice(v);
      if (isBlank(v)) continue;
      if (NICHE_FIELDS.includes(k) && !isBlank(prev[k])) continue; // first niche wins
      next[k] = v;
    }
    byId.set(id, next);
  }
  return [...byId.values()];
}

/**
 * Turn merged candidates into the rows to upsert.
 *
 * @param rows        output of mergeCandidates
 * @param existingById Map<product_id, stored row> (title, niche_*, image_url, product_url)
 * @param source      "video" (Phase 1) or "shop" (Phase 2)
 * @returns {{ rows: object[], skippedNoRequired: number, protectedNiche: number, protectedProvisional: number }}
 */
export function planProductRows(rows, existingById, source) {
  const out = [];
  let skippedNoRequired = 0, protectedNiche = 0, protectedProvisional = 0;

  for (const cand of rows) {
    const stored = existingById.get(String(cand.product_id));
    const row = { ...cand };

    if (stored) {
      // Rule 3: the stored niche is final.
      let nicheKept = false;
      for (const f of NICHE_FIELDS) {
        if (!isBlank(stored[f])) {
          if (!isBlank(row[f]) && row[f] !== stored[f]) nicheKept = true;
          row[f] = stored[f];
        }
      }
      if (nicheKept) protectedNiche++;
      // Rule 4: provisional video fields only fill gaps.
      if (source === "video") {
        let kept = false;
        for (const f of PROVISIONAL_FROM_VIDEO) {
          if (!isBlank(stored[f])) {
            if (!isBlank(row[f]) && row[f] !== stored[f]) kept = true;
            delete row[f];
          }
        }
        if (kept) protectedProvisional++;
      }
      // NOT NULL columns must travel with the row; carry what is stored.
      for (const f of REQUIRED_NOT_NULL) {
        if (isBlank(row[f]) && !isBlank(stored[f])) row[f] = stored[f];
      }
    }

    if (REQUIRED_NOT_NULL.some((f) => isBlank(row[f]))) { skippedNoRequired++; continue; }
    out.push(dropBlanks(row));
  }
  return { rows: out, skippedNoRequired, protectedNiche, protectedProvisional };
}

/** Group rows that have exactly the same set of columns. */
export function groupBySignature(rows) {
  const groups = new Map();
  for (const row of rows) {
    const sig = Object.keys(row).sort().join(",");
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(row);
  }
  return [...groups.values()];
}

/** Stored fields for these products. Throws on a failed read. */
export async function loadExistingProducts(supabase, ids) {
  const byId = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const { data, error } = await supabase
      .from("products")
      .select(EXISTING_COLUMNS)
      .in("product_id", chunk);
    if (error) throw new Error("load existing products: " + error.message);
    for (const r of data || []) byId.set(String(r.product_id), r);
  }
  return byId;
}

/** Upsert rows, one batch per column set. Returns { written, failedBatches }. */
export async function upsertProductRows(supabase, rows, label = "products") {
  let written = 0, failedBatches = 0;
  for (const group of groupBySignature(rows)) {
    for (let i = 0; i < group.length; i += 500) {
      const chunk = group.slice(i, i + 500);
      const { error } = await supabase
        .from("products")
        .upsert(chunk, { onConflict: "product_id", ignoreDuplicates: false });
      if (error) { failedBatches++; console.error(`  [ERROR] ${label} upsert:`, error.message); }
      else written += chunk.length;
    }
  }
  return { written, failedBatches };
}

// ---------------------------------------------------------------------------
// Products found through videos with no sold_count
// ---------------------------------------------------------------------------

/**
 * Phase 1 products carry no sold_count, so they were stored as NULL and Phase 3
 * only snapshots `sold_count > 0`: they were never snapshotted, never earned a
 * sold_count, and stayed out of every ranking along with their videos. Phase 3
 * now reserves a capped slice of its existing rotation budget for them.
 *
 * @param {object} o
 * @param {number|null} o.hardCap        scoped-run cap (--phase3-only N), else null
 * @param {number} o.rotationLimit       rotation slots this run
 * @param {string|number|undefined} o.limitRaw  SNAPSHOT_NULL_SOLD_LIMIT
 * @returns {{ nullLimit: number, rotationLimit: number }}
 *   nullLimit + rotationLimit <= the rotationLimit passed in, so the number of
 *   product fetches, and so the credits, cannot grow.
 */
export function splitRotation({ hardCap, rotationLimit, limitRaw }) {
  const text = String(limitRaw ?? "").trim();
  const configured = text === "" ? 500 : Number(text);
  const want = Number.isFinite(configured) && configured >= 0 ? Math.floor(configured) : 500;
  // A scoped test run keeps the same proportions as a full run (500 of 4,500).
  const scaled = hardCap ? Math.floor(rotationLimit / 9) : want;
  const nullLimit = Math.max(0, Math.min(scaled, rotationLimit));
  return { nullLimit, rotationLimit: rotationLimit - nullLimit };
}

/**
 * From this run's snapshots, the products that had no stored sold_count and now
 * have a real one. Only a positive reading counts; zero or absent is "no reading".
 */
export function soldCountFills(snapshots, nullSoldIds) {
  const fills = [];
  for (const s of snapshots) {
    if (!nullSoldIds.has(String(s.product_id))) continue;
    const n = Number(s.sold_count);
    if (!Number.isFinite(n) || n <= 0) continue;
    fills.push({
      product_id: String(s.product_id),
      sold_count: Math.trunc(n),
      sale_price: Number(s.sale_price) > 0 ? Number(s.sale_price) : null,
    });
  }
  return fills;
}

/**
 * Raises to apply to products.sold_count from this run's snapshots: every positive
 * reading, one per product (the highest if a product appears twice). The caller
 * writes each with `.lt("sold_count", reading)`, so the stored count only ever goes
 * UP: a lower or equal reading changes nothing, and nothing is ever lowered.
 *
 * Why: phase 3 never refreshed products.sold_count, so it froze at first discovery
 * (8,918 products had a newest snapshot more than 1.5x their stored count). The hot
 * tier orders by that column, so the same stale leaders won every night while
 * expensive, fast-selling products with few lifetime units were never re-read.
 */
export function soldCountRaises(snapshots) {
  const best = new Map();
  for (const s of snapshots) {
    const n = Number(s.sold_count);
    if (!Number.isFinite(n) || n <= 0) continue;
    const id = String(s.product_id);
    const v = Math.trunc(n);
    if (!best.has(id) || v > best.get(id).sold_count) {
      best.set(id, { product_id: id, sold_count: v, sale_price: Number(s.sale_price) > 0 ? Number(s.sale_price) : null });
    }
  }
  return [...best.values()];
}
