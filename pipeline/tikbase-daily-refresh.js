/**
 * tikbase-daily-refresh.js
 *
 * Daily pipeline that collects TikTok Shop data via ScrapCreators API
 * and writes to Supabase. 5 phases:
 *   1. Keyword Video Discovery
 *   2. Shop Search Enrichment
 *   3. Snapshot All Products (+ mine related_videos from the same responses)
 *   4. Fill Missing Prices
 *   5. Refresh Thumbnails
 *
 * Usage:  node pipeline/tikbase-daily-refresh.js
 * Requires env vars: SCRAPECREATORS_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from "@supabase/supabase-js";
import { deriveCreatorKey } from "../shared/creator-key.js";
import { recordDead404s, clearStrikes, STRIKES_TO_FLAG } from "./price-strikes.js";
import {
  resolveCallPlan,
  resolveTieredPlan,
  formatCallPlan,
  formatTieredPlan,
  budgetShortfall,
  countQueryGroups,
  PHASE4_MAX_LOOKUPS,
} from "./call-budget.js";
import {
  resolveFetchStrategy,
  PHASE1_QUERY_LIMIT,
  PHASE2_SNAPSHOT_ALL_HITS,
  NULL_SOLD_LIMIT,
  NULL_SOLD_VIEW_WINDOW_DAYS,
  PHASE4_MAX_LOOKUPS as TIERED_PHASE4_MAX,
  RETRY_CONCURRENCY,
  RETRY_DELAY_MS,
  RETRY_RESERVE,
  BOOTSTRAP_DAYS,
  VIDEO_VIEW_SNAPSHOT_MAX_AGE_DAYS,
} from "./fetch-config.js";
import {
  assignTiers,
  scoreAll,
  planShrink,
  buildDailyList,
  selectRetries,
  pickQuerySubset,
  orderNullSold,
  orderPhase4,
} from "./fetch-scheduler.js";
import {
  caps,
  probeSchema,
  loadProducts,
  attachReadings,
  loadServed,
  loadKalodataIds,
  loadTodaysReadings,
  persistTierState,
  loadRecentVideoStats,
  recordViewSnapshots,
  isMissingSchema,
} from "./fetch-io.js";
import { assertEnoughCredits } from "./credit-preflight.js";
import { planVideoWrites, loadExistingVideos, applyVideoUpdates } from "./video-freshness.js";
import { variationMode, pickVariant, variantQuery, createVariantBreaker } from "./query-variation.js";
import { readFileSync, writeFileSync, existsSync } from "fs";
import {
  mergeCandidates,
  planProductRows,
  loadExistingProducts,
  upsertProductRows,
  splitRotation,
  soldCountFills,
  soldCountRaises,
} from "./product-merge.js";
import { cleanTitle, cleanPrice, priceRaises } from "./clean-fields.js";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import {
  readProductResponse,
  shouldAbortSnapshots,
  snapshotFailure,
} from "./product-response.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SCRAPECREATORS_API_KEY =
  process.env.SCRAPECREATORS_API_KEY;
const SUPABASE_URL =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SCRAPECREATORS_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required env vars: SCRAPECREATORS_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// FETCH_STRATEGY=legacy goes back to the hot + rotation selection without a
// revert. Anything else (including unset) is the tiered strategy in
// pipeline/fetch-scheduler.js.
const FETCH_STRATEGY = resolveFetchStrategy(process.env.FETCH_STRATEGY);
const TIERED = FETCH_STRATEGY === "tiered-v1";

const API_BASE = "https://api.scrapecreators.com";
const RATE_LIMIT_MS = 250; // 250ms between API calls
// Region for the product-detail endpoint. Pins pricing to the US market —
// without it some products return a non-US price. (Verified: it does NOT
// change the 404/availability rate.)
const REGION = process.env.SCRAPECREATORS_REGION || "US";

// Phase 3 snapshot allocation. Each day we re-fetch fresh sold_count/price/stock
// for a bounded set of products (every fetch costs one ScrapeCreators call).
// The set is drawn in two tiers from the same eligible pool — sold_count>0 and
// not price_unavailable:
//
//   HOT      — highest lifetime sold_count, re-snapshotted EVERY run, so the
//              head of every ranking keeps a fresh day-over-day delta.
//   ROTATION — least-recently-snapshotted, NULLs (never snapshotted) first, so
//              the long tail is covered on a bounded cycle instead of never.
//
// Products served from rankings_cache are deliberately NOT a fetch tier. The
// rotation cycle already keeps them inside valid delta spans: MAX_SPAN_RATIO
// (1.5) in api/top-products.ts accepts a baseline->latest span of
// periodDays/1.5 .. periodDays*1.5, so the tightest window (7d) accepts
// 4.7-10.5 days. A ~7.5-day rotation sits inside that band for every timeframe,
// which means a member re-snapshotted once per cycle can still earn
// hasRealDelta everywhere. Fetching all ~10.7k members daily would buy same-day
// freshness, which only the head of the ranking actually needs — and the head
// is already the hot tier. It would cost ~5x the credits for that.
//
// Coverage is verified rather than assumed: reportMembershipAges() below runs
// at end of pipeline and reports member snapshot ages against the 10.5-day
// ceiling. If members start aging past it, raise SNAPSHOT_ROTATION_LIMIT.
//
// Why a rotation rather than a bigger top-N: ordering the whole budget by
// sold_count is a fixed point. The same products win every run, so anything
// below the cutoff is excluded permanently, not just today — it can never
// accumulate the second snapshot that hasRealDelta requires. See
// probes/SNAPSHOT-COVERAGE.md: that cutoff left 96.9% of products created after
// 2026-07-08 with zero snapshots.
//
// Sizing: api/top-products.ts rejects a delta whose baseline->latest span falls
// outside periodDays/1.5 .. periodDays*1.5 (MAX_SPAN_RATIO). The shortest window
// is 7 days, so a product must be re-snapshotted at least every ~10 days to be
// eligible for a real delta there. Against ~35.3k eligible products, a 4,500/run
// rotation clears the tail in ~7.5 days — inside that ceiling with margin.
//
// Cost/time: measured throughput is ~3.49 products/sec for the whole of Phase 3
// (fetch + related_videos mining) at concurrency 10. 6,000/run is ~29 min of
// Phase 3 and 6,000 API credits/day, against 3,000/day before this change.
// Levers if the membership monitor shows members aging past ~9 days:
//   1. Per-niche hot coverage — give each niche its own small hot allocation
//      instead of one global top-N. Cheapest real fix: the cache is ranked per
//      niche, so a global sold_count cutoff under-serves narrow niches, which
//      is exactly where aging members concentrate.
//   2. SNAPSHOT_ROTATION_LIMIT — shortens the cycle across the board.
//   3. STORE_TOP_N_PRODUCTS in precompute-rankings.ts (currently 400) — shrinks
//      the cache, and so the set being monitored, at source.
// Reassigned by applyCallPlan() before any phase runs, so DAILY_CALL_BUDGET
// can shrink these without a code change. The numbers here are the historical
// default, used only if a phase is reached without that call.
let SNAPSHOT_HOT_LIMIT = Number(process.env.SNAPSHOT_HOT_LIMIT) || 1500;
let SNAPSHOT_ROTATION_LIMIT = Number(process.env.SNAPSHOT_ROTATION_LIMIT) || 4500;
// The span ceiling the rotation cycle has to stay under: MAX_SPAN_RATIO=1.5 in
// api/top-products.ts against the tightest (7-day) window.
const MEMBER_AGE_SLA_DAYS = 10.5;
const MEMBER_AGE_WARN_DAYS = 9;
// Legacy single-cap override. Still honoured when set: it caps the COMBINED
// tracked set, split between hot and rotation in their configured ratio.
let SNAPSHOT_TRACKED_LIMIT = Number(process.env.SNAPSHOT_TRACKED_LIMIT) || 0;
const SNAPSHOT_CONCURRENCY = 10;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiFetch(path) {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    headers: { "x-api-key": SCRAPECREATORS_API_KEY },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status} for ${path}: ${text.slice(0, 200)}`);
  }
  const body = await res.json();
  // Every successful response carries the balance. Recording it costs nothing
  // and is the only way to see the wall coming BEFORE the run that hits it —
  // the existing check only fires once 402s have already cost us a day of data.
  if (body && typeof body.credits_remaining === "number") {
    stats.credits_remaining = body.credits_remaining;
    if (stats.credits_at_start === null) stats.credits_at_start = body.credits_remaining;
  }
  stats.api_calls++;
  return body;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Summary counters
const stats = {
  api_calls: 0,
  credits_at_start: null,
  credits_remaining: null,
  phase1_videos: 0,
  phase1_videos_refreshed: 0,
  phase1_products: 0,
  phase2_products: 0,
  phase2_birth_snapshots: 0,
  phase2_search_snapshots: 0,
  view_snapshots: 0,
  phase3_retried: 0,
  phase3_retry_recovered: 0,
  phase3_catchup: 0,
  phase3_snapshots: 0,
  phase3_failure: null,
  phase3_rotation_advanced: 0,
  phase3_sold_count_raised: 0,
  phase3_null_sold_filled: 0,
  // null, not 0: "not measured" and "measured at zero" are different facts,
  // and printing the second when the first is true is what hid a broken
  // monitor for three nights.
  phase3_member_ages_known: false,
  phase3_member_max_age: null,
  phase3_members_over_warn: null,
  phase3_monitor_error: null,
  phase3_404_flagged: 0,
  phase3_404_first_strike: 0,
  phase3_related_inserted: 0,
  phase3_related_updated: 0,
  phase4_prices_filled: 0,
  phase4_revived: 0,
  phase5_thumbnails: 0,
  api_failures: 0,
  api_402: 0,
};

// A 402 from ScrapeCreators means the credit balance is exhausted. That is an
// outage, not a per-item failure, and it must never be able to look like
// "found nothing" — every phase counts it and the summary shouts about it.
function isCreditError(err) {
  return /\bAPI 402\b|out of credits/i.test(String(err?.message || ""));
}

// Record a failed API call. Returns true if it was a credit (402) failure.
function recordApiFailure(err) {
  stats.api_failures++;
  const credit = isCreditError(err);
  if (credit) stats.api_402++;
  return credit;
}

// --- birth snapshots -------------------------------------------------------
// Which of these product_ids are not yet in the products table. Called BEFORE
// the upsert, so "new" means new. On any error it returns an empty set, so a
// failed lookup seeds nothing rather than mis-seeding everything.
async function findNewProductIds(ids) {
  const existing = new Set();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const { data, error } = await supabase
      .from("products")
      .select("product_id")
      .in("product_id", chunk);
    if (error) {
      console.error("  [WARN] birth-snapshot existence check failed:", error.message);
      return new Set();
    }
    for (const r of data || []) existing.add(r.product_id);
  }
  return new Set(ids.filter((id) => !existing.has(id)));
}

// Write a first ("birth") snapshot for newly-discovered products, from the
// sold_count/price already present in the discovery payload. Zero API cost.
//
// Without this a new product has no snapshot until rotation reaches it, so its
// delta baseline starts a cycle late. Seeding at insert gives the delta model a
// floor row from day one.
//
// Only Phase 2 (shop search) can do this: its payload carries sold_info, so a
// real sold_count is available. Phase 1 (keyword video discovery) extracts
// products from video anchors, which carry no sold_count at all — seeding a
// null-sold_count row there would be worse than nothing, because
// api/top-products.ts coerces a null baseline to 0 and would read the product's
// entire lifetime volume as one period's delta. Phase 1 products therefore get
// their first snapshot from the next run's rotation instead, which picks them
// up immediately: they enter with last_snapshot_date NULL and rotation orders
// ASC NULLS FIRST.
async function seedBirthSnapshots(products, { source = null, positiveOnly = false } = {}) {
  const rows = products
    .filter((p) => (positiveOnly ? Number(p.sold_count) > 0 : p.sold_count != null))
    .map((p) => ({
      product_id: String(p.product_id),
      sold_count: p.sold_count,
      sale_price: p.sale_price ?? null,
      stock_quantity: p.stock_quantity ?? null,
      snapshot_date: today(),
      // Only when the column exists (migrations/manual/2026-12-05-...): a row
      // with an unknown column would fail the whole chunk.
      ...(source && caps.snapshotSource ? { source } : {}),
    }));
  if (!rows.length) return 0;

  let seeded = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    // ignoreDuplicates → ON CONFLICT DO NOTHING on (product_id, snapshot_date).
    // Phase 3 runs later in the same process and upserts with
    // ignoreDuplicates:false, so a fresh-fetched value always wins over a seed.
    const { error } = await supabase
      .from("product_snapshots")
      .upsert(chunk, {
        onConflict: "product_id,snapshot_date",
        ignoreDuplicates: true,
      });
    if (error) console.error("  [WARN] birth snapshot insert:", error.message);
    else seeded += chunk.length;
  }
  return seeded;
}

// ---------------------------------------------------------------------------
// Niche definitions
// ---------------------------------------------------------------------------

const NICHE_LABELS = {
  "beauty-skincare": "Beauty & Skincare",
  "gym-fitness": "Gym & Fitness",
  "health-wellness": "Health & Wellness",
  "womens-wear": "Women's Wear",
  "mens-wear": "Men's Wear",
  "tech-gadgets": "Tech & Gadgets",
  "pet-products": "Pet Products",
  "home-kitchen": "Home & Kitchen",
  "food-beverage": "Food & Beverage",
  "shoes-footwear": "Shoes & Footwear",
  "accessories-jewelry": "Accessories & Jewelry",
  "baby-kids": "Baby & Kids",
  "toys-games": "Toys & Games",
  "fragrance": "Fragrance & Perfume",
  "supplements": "Supplements & Wellness",
  "mens-grooming": "Men's Grooming",
  "haircare": "Haircare",
  "makeup": "Makeup & Cosmetics",
  "collectibles": "Collectibles & Trading Cards",
};

const KEYWORD_QUERIES = {
  // Purchase-intent only: every query names the shop or a buying action, so the
  // results are products people are actually buying rather than fan content.
  "collectibles": [
    "tiktok shop trading cards",
    "tiktok shop collectibles viral",
    "tiktok made me buy it collectibles",
    "pokemon cards tiktok shop",
    "funko pop tiktok shop",
  ],
  "beauty-skincare": [
    "tiktok shop skincare viral",
    "tiktok made me buy it skincare",
    "best tiktok shop beauty products",
    "viral skincare routine tiktok",
    "tiktok shop makeup must haves",
    "beauty finds tiktok shop",
    "skincare holy grail tiktok",
    "tiktok shop beauty haul",
    "trending skincare products tiktok",
    "viral beauty tiktok affiliate",
  ],
  "gym-fitness": [
    "tiktok shop gym must haves",
    "viral fitness products tiktok",
    "tiktok shop workout equipment",
    "gym finds tiktok shop",
    "tiktok made me buy it fitness",
    "home gym tiktok shop",
    "fitness gadgets trending tiktok",
    "tiktok shop protein supplements",
    "tiktok shop resistance bands",
    "creatine tiktok shop",
    "massage gun tiktok viral",
    "pre workout tiktok shop",
    "tiktok shop sports bra",
    "tiktok shop leggings gym",
  ],
  "health-wellness": [
    "tiktok shop health products viral",
    "wellness finds tiktok shop",
    "tiktok made me buy it health",
    "viral supplements tiktok shop",
    "health gadgets tiktok trending",
    "tiktok shop wellness must haves",
    "self care products tiktok shop",
    "health essentials tiktok viral",
    "tiktok shop vitamins trending",
    "wellness routine tiktok shop",
  ],
  "womens-wear": [
    "tiktok shop womens fashion viral",
    "trending womens clothing tiktok",
    "tiktok made me buy it fashion",
    "viral outfits tiktok shop",
    "tiktok shop dress haul",
    "womens fashion finds tiktok",
    "cute clothes tiktok shop",
    "tiktok shop spring outfits",
    "viral womens wear tiktok affiliate",
    "best tiktok shop clothing finds",
  ],
  "mens-wear": [
    "tiktok shop mens fashion viral",
    "mens clothing tiktok shop",
    "tiktok made me buy it mens",
    "viral mens outfits tiktok",
    "mens fashion finds tiktok shop",
    "tiktok shop streetwear trending",
    "mens essentials tiktok shop",
    "guys fashion tiktok viral",
    "best mens tiktok shop finds",
    "mens style tiktok affiliate",
  ],
  "tech-gadgets": [
    "tiktok shop tech gadgets viral",
    "tiktok made me buy it tech",
    "viral gadgets tiktok shop",
    "cool tech finds tiktok",
    "tiktok shop electronics trending",
    "must have gadgets tiktok shop",
    "tech accessories tiktok viral",
    "amazon finds tech tiktok shop",
    "smart home tiktok shop",
    "viral tech products tiktok affiliate",
  ],
  "pet-products": [
    "tiktok shop pet products viral",
    "tiktok made me buy it pets",
    "viral pet finds tiktok shop",
    "dog products tiktok shop trending",
    "cat products tiktok viral",
    "pet must haves tiktok shop",
    "best pet products tiktok",
    "pet accessories tiktok shop",
    "viral pet gadgets tiktok",
    "pet essentials tiktok affiliate",
  ],
  "home-kitchen": [
    "tiktok shop kitchen gadgets viral",
    "tiktok made me buy it kitchen",
    "cleantok must haves tiktok shop",
    "home organization tiktok shop",
    "viral cleaning products tiktok shop",
    "kitchen finds tiktok shop",
    "tiktok shop home gadgets viral",
    "restock tiktok shop organization",
    "tiktok shop kitchen must haves",
    "satisfying cleaning gadgets tiktok",
    "viral home products tiktok affiliate",
    "tiktok shop storage organization",
    "rapid egg cooker tiktok shop",
    "tiktok shop vacuum sealer viral",
  ],
  "food-beverage": [
    "tiktok shop snacks viral",
    "tiktok made me buy it snacks",
    "freeze dried candy tiktok shop",
    "viral snacks tiktok shop",
    "tiktok shop food must haves",
    "boba kit tiktok shop",
    "tiktok shop drinks viral",
    "snack haul tiktok shop",
    "tiktok shop candy viral",
    "energy drink tiktok shop trending",
    "exotic snacks tiktok shop",
    "tiktok shop chips spicy viral",
    "best tiktok shop snacks",
    "freeze dried skittles tiktok",
  ],
  "shoes-footwear": [
    "tiktok shop shoes viral",
    "tiktok made me buy it shoes",
    "viral sneakers tiktok shop",
    "tiktok shop shoe finds",
    "crocs tiktok shop",
    "hey dude tiktok shop",
    "tiktok shop boots women",
    "comfortable shoes tiktok viral",
    "tiktok shop sandals summer",
    "best tiktok shop shoes",
    "slippers tiktok shop viral",
    "tiktok shop trainers sneakers",
    "barefoot shoes tiktok shop",
    "tiktok shop clogs mules",
  ],
  "accessories-jewelry": [
    "tiktok shop jewelry viral",
    "tiktok made me buy it jewelry",
    "viral accessories tiktok shop",
    "tiktok shop gold jewelry finds",
    "tiktok shop necklace viral",
    "jewelry haul tiktok shop",
    "tiktok shop earrings trending",
    "tiktok shop bags purse viral",
    "tiktok shop sunglasses finds",
    "best tiktok shop accessories",
    "tiktok shop rings stackable",
    "tiktok shop watch viral",
    "waterproof jewelry tiktok shop",
    "tiktok shop hair accessories viral",
  ],
  "baby-kids": [
    "tiktok shop baby products viral",
    "tiktok made me buy it baby",
    "viral baby finds tiktok shop",
    "tiktok shop toddler must haves",
    "montessori toys tiktok shop",
    "tiktok shop maternity pregnancy",
    "baby essentials tiktok shop",
    "tiktok shop kids products viral",
    "momcozy tiktok shop",
    "tiktok shop nursery organization",
    "best tiktok shop baby",
    "tiktok shop pregnancy pillow",
    "sensory toys tiktok shop",
    "tiktok shop baby gadgets viral",
  ],
  "toys-games": [
    "tiktok shop toys viral",
    "tiktok made me buy it toys",
    "viral fidget toys tiktok shop",
    "tiktok shop squishies trending",
    "satisfying toys tiktok shop",
    "tiktok shop plushies viral",
    "stress relief toys tiktok shop",
    "tiktok shop trading cards",
    "kids toys tiktok shop viral",
    "tiktok shop collectibles trending",
    "best tiktok shop toys",
    "tiktok shop board games viral",
    "bubble wand tiktok shop",
    "mystery squishy tiktok shop",
  ],
  "fragrance": [
    "tiktok shop perfume viral",
    "tiktok made me buy it perfume",
    "viral fragrance tiktok shop",
    "tiktok shop perfume dupes",
    "long lasting perfume tiktok shop",
    "tiktok shop cologne men",
    "perfume haul tiktok shop",
    "tiktok shop body mist viral",
    "best tiktok shop perfume",
    "tiktok shop fragrance finds",
    "viral cologne tiktok affiliate",
    "tiktok shop perfume women trending",
  ],
  "supplements": [
    "sea moss gel",
    "magnesium glycinate",
    "collagen powder",
    "greens powder",
    "shilajit",
    "liquid multivitamin",
    "gut health supplement",
    "ashwagandha",
    "creatine gummies",
    "debloat powder",
  ],
  "mens-grooming": [
    "based bodyworks",
    "texture powder",
    "sea salt spray men",
    "pomade",
    "mens skincare",
    "mens face wash",
    "magnesium deodorant",
    "mens hair powder",
    "beard care",
    "hair clay",
  ],
  "haircare": [
    "hair growth serum",
    "heatless curls",
    "bond repair",
    "scalp treatment",
    "hair mask",
    "wig install",
    "hair extensions",
    "rosemary oil hair",
    "hair oil",
    "dry shampoo",
  ],
  "makeup": [
    "lip liner",
    "blush",
    "mascara",
    "foundation",
    "lip stain",
    "contour",
    "brow gel",
    "setting spray",
    "lip oil",
    "eyeshadow palette",
  ],
};

const SHOP_SEARCH_TERMS = {
  "collectibles": ["trading cards", "collectibles", "funko pop", "pokemon cards"],
  "beauty-skincare": ["skincare", "beauty", "makeup", "serum", "moisturizer"],
  "gym-fitness": [
    "gym equipment",
    "fitness",
    "workout",
    "protein",
    "exercise",
    "resistance bands",
    "dumbbells",
    "yoga mat",
    "creatine",
    "pre workout",
    "leggings gym",
    "sports bra",
    "massage gun",
    "foam roller",
  ],
  "health-wellness": [
    "health supplements",
    "wellness",
    "vitamins",
    "self care",
    "essential oil",
  ],
  "womens-wear": [
    "womens dress",
    "womens fashion",
    "womens clothing",
    "blouse",
    "skirt",
  ],
  "mens-wear": [
    "mens clothing",
    "mens fashion",
    "streetwear",
    "mens shirt",
    "mens pants",
  ],
  "tech-gadgets": [
    "gadgets",
    "tech accessories",
    "electronics",
    "smart home",
    "phone accessories",
  ],
  "pet-products": [
    "dog products",
    "cat products",
    "pet accessories",
    "pet toys",
    "pet grooming",
  ],
  "home-kitchen": [
    "kitchen gadgets",
    "cleaning supplies",
    "home organization",
    "storage containers",
    "kitchen tools",
    "home decor",
    "egg cooker",
    "vacuum sealer",
  ],
  "food-beverage": [
    "snacks",
    "freeze dried candy",
    "chips",
    "candy",
    "boba",
    "energy drink",
    "exotic snacks",
    "seasoning",
  ],
  "shoes-footwear": [
    "sneakers",
    "womens boots",
    "sandals",
    "slippers",
    "crocs",
    "mens shoes",
    "clogs",
    "running shoes",
  ],
  "accessories-jewelry": [
    "jewelry",
    "necklace",
    "earrings",
    "rings",
    "handbag",
    "sunglasses",
    "watch",
    "hair accessories",
  ],
  "baby-kids": [
    "baby products",
    "baby toys",
    "maternity",
    "pregnancy pillow",
    "montessori toys",
    "toddler",
    "nursery",
    "baby essentials",
  ],
  "toys-games": [
    "fidget toys",
    "squishies",
    "plush toys",
    "stress relief toys",
    "trading cards",
    "collectibles",
    "board games",
    "kids toys",
  ],
  "fragrance": [
    "perfume",
    "cologne",
    "fragrance",
    "body mist",
    "perfume dupe",
    "eau de parfum",
  ],
  "supplements": [
    "sea moss",
    "magnesium glycinate",
    "collagen powder",
    "greens powder",
    "shilajit",
    "ashwagandha",
  ],
  "mens-grooming": [
    "mens grooming",
    "texture powder",
    "sea salt spray",
    "pomade",
    "beard care",
    "magnesium deodorant",
  ],
  "haircare": [
    "hair growth serum",
    "heatless curls",
    "bond repair",
    "scalp treatment",
    "hair mask",
    "rosemary oil hair",
  ],
  "makeup": [
    "lip liner",
    "blush",
    "mascara",
    "foundation",
    "eyeshadow palette",
    "setting spray",
  ],
};

// ---------------------------------------------------------------------------
// Phase 1 — Keyword Video Discovery
// ---------------------------------------------------------------------------

// Which of the flattened phase 1 queries run today. Legacy: all of them.
function phase1Limit() {
  if (!TIERED) return 0;
  const raw = String(process.env.PHASE1_QUERY_LIMIT ?? "").trim();
  if (raw === "") return PHASE1_QUERY_LIMIT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : PHASE1_QUERY_LIMIT;
}
function phase1Selection() {
  return pickQuerySubset(Object.values(KEYWORD_QUERIES).flat(), phase1Limit(), today());
}
function phase1CallCount() {
  const total = countQueryGroups(KEYWORD_QUERIES);
  const limit = phase1Limit();
  return limit > 0 ? Math.min(limit, total) : total;
}

async function phase1() {
  console.log("\n========== PHASE 1: Keyword Video Discovery ==========\n");

  const videosToUpsert = [];
  const productsToUpsert = [];

  // Query variation (off by default). One call per query either way, so the
  // call plan is unchanged: this only changes WHICH videos each call returns.
  // See pipeline/query-variation.js.
  const variation = variationMode(process.env.PHASE1_QUERY_VARIATION);
  const variantBreaker = createVariantBreaker();
  const variantCounts = {};
  let queryIndex = -1;
  console.log(`  Query variation: ${variation}`);

  // Tiered strategy: run a sliding window of PHASE1_QUERY_LIMIT of the queries
  // each night (every query still runs on about 70% of nights). The variant is
  // chosen from the query's position in the full list, so skipping a query does
  // not shift the variant of the others.
  const phase1Subset = phase1Selection();
  if (phase1Subset.size < countQueryGroups(KEYWORD_QUERIES)) {
    console.log(`  Query window: ${phase1Subset.size} of ${countQueryGroups(KEYWORD_QUERIES)} queries today`);
  }

  for (const [nicheSlug, queries] of Object.entries(KEYWORD_QUERIES)) {
    const nicheLabel = NICHE_LABELS[nicheSlug];
    console.log(`  Niche: ${nicheLabel} (${queries.length} queries)`);

    for (const query of queries) {
      queryIndex++;
      if (!phase1Subset.has(queryIndex)) continue;
      const variant = variantBreaker.open
        ? pickVariant("off", today(), queryIndex)
        : pickVariant(variation, today(), queryIndex);
      const usingVariant = Object.keys(variant.params).length > 0;
      try {
        const data = await apiFetch(
          `/v1/tiktok/search/keyword?query=${encodeURIComponent(query)}&count=30${variantQuery(variant)}`
        );
        if (usingVariant) variantBreaker.record(true);
        variantCounts[variant.name] = (variantCounts[variant.name] || 0) + 1;
        await sleep(RATE_LIMIT_MS);

        // API returns search_item_list, each item wrapped in aweme_info
        const rawItems = data?.search_item_list || data?.data || [];
        if (!Array.isArray(rawItems)) continue;

        for (const rawItem of rawItems) {
          const video = rawItem?.aweme_info || rawItem;
          const viewCount =
            video?.statistics?.play_count ??
            video?.stats?.playCount ??
            video?.play_count ??
            0;
          if (viewCount < 1000) continue;

          // Look for TikTok Shop product anchor.
          // anchors[].extra is an ARRAY of objects, not a single object.
          const anchors = video?.anchors || video?.anchor_list || [];
          let productId = null;
          let shopExtra = null;
          for (const anchor of anchors) {
            const extras = Array.isArray(anchor?.extra) ? anchor.extra : [anchor?.extra].filter(Boolean);
            const match = extras.find((e) => e?.type === 33);
            if (match) {
              productId = match.id || match.product_id;
              shopExtra = match;
              break;
            }
          }
          // Fallback: check shop_product_url for product ID
          if (!productId && video?.shop_product_url) {
            const m = video.shop_product_url.match(/\/(\d{10,})/);
            if (m) productId = m[1];
          }
          if (!productId) continue;

          const videoUrl =
            `https://www.tiktok.com/@${video?.author?.unique_id || video?.author?.uniqueId || "user"}/video/${video?.aweme_id || video?.id}`;
          const videoId = extractVideoId(videoUrl);

          // Skip videos whose id can't be extracted (malformed URL): they can't
          // be deduplicated against the (product_id, video_id) unique index and
          // would otherwise slip in as un-dedupable rows.
          if (videoId) {
            videosToUpsert.push({
              product_id: String(productId),
              video_id: videoId,
              video_url: videoUrl,
              // Stamped at insert time. The migration backfilled this column
              // once and installed no trigger, so a row inserted without it
              // stays unkeyed forever — and precompute-creators drops unkeyed
              // rows, which quietly starved the creator leaderboard of every
              // video discovered after 2026-07-28.
              creator_key: deriveCreatorKey(videoUrl),
              view_count: viewCount,
              like_count: toIntOrNull(video?.statistics?.digg_count),
              author_name:
                video?.author?.nickname ||
                video?.author?.unique_id ||
                null,
              author_avatar_url:
                video?.author?.avatar_medium?.url_list?.[0] ||
                video?.author?.avatar_thumb?.url_list?.[0] ||
                null,
              cover_image_url:
                video?.video?.cover?.url_list?.[0] ||
                video?.video?.origin_cover?.url_list?.[0] ||
                null,
            });
          }

          // Extract product info from anchor
          const productTitle = shopExtra?.keyword || shopExtra?.title || null;
          productsToUpsert.push({
            product_id: String(productId),
            title: productTitle,
            niche_slug: nicheSlug,
            niche_label: nicheLabel,
            image_url: video?.video?.cover?.url_list?.[0] || null,
            product_url: video?.shop_product_url || `https://www.tiktok.com/shop/pdp/${productId}`,
          });
        }
      } catch (err) {
        recordApiFailure(err);
        if (usingVariant) {
          const status = Number((/\bAPI (\d{3})\b/.exec(String(err?.message)) || [])[1]) || 0;
          const wasOpen = variantBreaker.open;
          variantBreaker.record(false, status);
          if (!wasOpen && variantBreaker.open) {
            console.error(
              `  [WARN] The first search variants were all rejected (HTTP ${status}). ` +
              `Using the default search for the rest of this run.`
            );
          }
        }
        console.warn(`    [WARN] Query failed "${query}": ${err.message}`);
      }
    }
  }
  if (variation !== "off") {
    console.log(`  Variants used: ${JSON.stringify(variantCounts)} (${queryIndex + 1} queries, one call each)`);
  }

  // Upsert products. Never blank a stored value, never replace a real title or
  // image with a video label or cover, never flip a stored niche. The rules and
  // the reasons are in pipeline/product-merge.js.
  if (productsToUpsert.length > 0) {
    const now = new Date().toISOString();
    const merged = mergeCandidates(productsToUpsert.map((p) => ({ ...p, updated_at: now })));
    let existing = null;
    try {
      existing = await loadExistingProducts(supabase, merged.map((p) => p.product_id));
    } catch (err) {
      // Without the stored rows the protections cannot be applied, and writing
      // anyway is the overwrite this guards against. Skip the write; the next
      // run sees the same products again.
      console.error("  [ERROR] Phase 1 products skipped, could not read stored rows:", err.message);
    }
    if (existing) {
      const plan = planProductRows(merged, existing, "video");
      const res = await upsertProductRows(supabase, plan.rows, "Products");
      stats.phase1_products = res.written;
      console.log(
        `  Phase 1 products: ${res.written} written | kept stored niche over ${plan.protectedNiche} | ` +
        `kept stored title/image/url over ${plan.protectedProvisional} | ` +
        `skipped for no title or niche: ${plan.skippedNoRequired}`
      );
    }
  }

  // Videos: insert the new ones, and raise the stored view/like counts of the
  // ones we already have. The same search results that find a new video also
  // carry today's counts for every video seen before, which used to be thrown
  // away as duplicates, leaving each count frozen at its first sighting. No API
  // call is made for this; see pipeline/video-freshness.js.
  if (videosToUpsert.length > 0) {
    let plan;
    try {
      const existingRows = await loadExistingVideos(
        supabase,
        [...new Set(videosToUpsert.map((v) => v.product_id))],
      );
      plan = planVideoWrites(videosToUpsert, existingRows);
    } catch (err) {
      // Could not read what is stored. Do NOT insert blind (it would raise
      // unique violations row by row); skip video writes this run and say so.
      console.error("  [ERROR] Phase 1 videos skipped, could not read existing rows:", err.message);
      plan = { inserts: [], updates: [], unchanged: 0 };
    }

    // Insert in chunks; on a unique-violation (a video_id already stored for
    // this product) retry the chunk row-by-row so the duplicate is skipped
    // without aborting, and dropping, the chunk's genuinely-new rows. The
    // (product_id, video_id) unique index is partial (video_id IS NOT NULL), so
    // ON CONFLICT / upsert can't target it; this mirrors the related_videos path.
    for (let i = 0; i < plan.inserts.length; i += 500) {
      const chunk = plan.inserts.slice(i, i + 500);
      const { error } = await supabase.from("product_videos").insert(chunk);
      if (!error) { stats.phase1_videos += chunk.length; continue; }
      if (error.code === "23505") {
        for (const row of chunk) {
          const { error: e2 } = await supabase.from("product_videos").insert(row);
          if (!e2) stats.phase1_videos++;
          else if (e2.code !== "23505") console.error("  [WARN] video insert:", e2.message);
        }
      } else {
        console.error("  [ERROR] Videos insert:", error.message);
      }
    }

    const applied = await applyVideoUpdates(supabase, plan.updates, SNAPSHOT_CONCURRENCY);
    stats.phase1_videos_refreshed = applied.applied;
    console.log(
      `  Phase 1 videos: ${stats.phase1_videos} new, ${applied.applied} counts raised, ` +
      `${plan.unchanged} unchanged` + (applied.failed ? `, ${applied.failed} update failures` : "")
    );
  }

  // View history for every video this search saw (no extra call). Best effort.
  if (videosToUpsert.length) {
    const n = await recordViewSnapshots(supabase, videosToUpsert, today(), {
      maxAgeDays: VIDEO_VIEW_SNAPSHOT_MAX_AGE_DAYS,
    });
    stats.view_snapshots += n;
  }

  console.log(
    `  Phase 1 done: ${stats.phase1_products} products, ${stats.phase1_videos} videos`
  );
}

// ---------------------------------------------------------------------------
// Phase 2 — Shop Search Enrichment
// ---------------------------------------------------------------------------

// Move products.last_snapshot_date forward (never back) for ids with a stored
// reading on `date`. Returns the number of ids sent.
async function advanceCursor(ids, date) {
  let sent = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const { error } = await supabase
      .from("products")
      .update({ last_snapshot_date: date })
      .in("product_id", chunk)
      .or(`last_snapshot_date.is.null,last_snapshot_date.lt.${date}`);
    if (error) console.error("  [ERROR] Advancing rotation cursor:", error.message);
    else sent += chunk.length;
  }
  return sent;
}

async function phase2() {
  console.log("\n========== PHASE 2: Shop Search Enrichment ==========\n");

  const productsToUpsert = [];

  for (const [nicheSlug, terms] of Object.entries(SHOP_SEARCH_TERMS)) {
    const nicheLabel = NICHE_LABELS[nicheSlug];
    console.log(`  Niche: ${nicheLabel} (${terms.length} search terms)`);

    for (const term of terms) {
      try {
        const data = await apiFetch(
          `/v1/tiktok/shop/search?query=${encodeURIComponent(term)}`
        );
        await sleep(RATE_LIMIT_MS);

        const products =
          data?.data?.products || data?.products || data?.data || [];
        if (!Array.isArray(products)) continue;

        for (const p of products) {
          const productId =
            p?.product_id || p?.id || p?.item_id;
          if (!productId) continue;

          // Extract price from product_price_info. Verified against the live
          // shop-search response: the real keys are sale_price_decimal /
          // origin_price_decimal (NOT min_price / original_price).
          const priceInfo = p?.product_price_info;
          const parsePrice = (v) =>
            v != null ? parseFloat(String(v).replace(/[^0-9.]/g, '')) || null : null;
          const salePrice =
            parsePrice(priceInfo?.sale_price_decimal) ??
            parsePrice(priceInfo?.sale_price_format) ??
            parsePrice(priceInfo?.single_product_price_decimal) ??
            (p?.sale_price != null ? parseFloat(p.sale_price) || null : null);
          const originalPrice =
            parsePrice(priceInfo?.origin_price_decimal) ??
            parsePrice(priceInfo?.origin_price_format) ??
            (p?.original_price != null ? parseFloat(p.original_price) || null : null);

          // Extract sold count from sold_info — verified correct against live API.
          const soldCount = p?.sold_info?.sold_count ?? p?.sold_count ?? null;

          productsToUpsert.push({
            product_id: String(productId),
            title: p?.title || p?.name || null,
            niche_slug: nicheSlug,
            niche_label: nicheLabel,
            image_url:
              p?.image?.url_list?.[0] ||
              p?.image_url ||
              null,
            sale_price: salePrice,
            original_price: originalPrice,
            sold_count: soldCount ?? p?.sold_count ?? null,
            rating: p?.rate_info?.score != null ? parseFloat(p.rate_info.score) : (p?.rating ?? null),
            review_count: p?.rate_info?.review_count ?? p?.review_count ?? null,
            seller_name: p?.seller_info?.shop_name || p?.seller_info?.name || p?.seller?.name || null,
            seller_id: p?.seller_info?.seller_id || p?.seller?.id || null,
            product_url: `https://www.tiktok.com/shop/pdp/${productId}`,
            updated_at: new Date().toISOString(),
          });
        }
      } catch (err) {
        recordApiFailure(err);
        console.warn(`    [WARN] Shop search failed "${term}": ${err.message}`);
      }
    }
  }

  if (productsToUpsert.length > 0) {
    // One row per product. A later null never replaces an earlier real value and
    // the first niche wins (pipeline/product-merge.js).
    const dedupedProducts = mergeCandidates(productsToUpsert);

    // The stored rows: they tell us which products are new (for birth
    // snapshots) and what must be protected from this run's values.
    let existing = null;
    try {
      existing = await loadExistingProducts(supabase, dedupedProducts.map((p) => p.product_id));
    } catch (err) {
      console.error("  [ERROR] Phase 2 products skipped, could not read stored rows:", err.message);
    }

    if (existing) {
      const newIds = new Set(
        dedupedProducts.map((p) => p.product_id).filter((id) => !existing.has(id))
      );
      const plan = planProductRows(dedupedProducts, existing, "shop");
      const res = await upsertProductRows(supabase, plan.rows, "Shop products");
      stats.phase2_products += res.written;
      console.log(
        `  Phase 2 products: ${res.written} written | kept stored niche over ${plan.protectedNiche} | ` +
        `skipped for no title or niche: ${plan.skippedNoRequired}`
      );

      if (TIERED && PHASE2_SNAPSHOT_ALL_HITS) {
        // A search hit carries an exact sold_count, the same counter the detail
        // call returns (546 same-day pairs: never higher, p90 0.06% apart), and
        // costs nothing. Store one for EVERY hit, not only new products. The
        // insert ignores duplicates, so a detail reading later in the same run
        // replaces it. Only products that are stored (a snapshot for a product
        // the upsert skipped would fail the chunk).
        const stored = new Set([...existing.keys(), ...plan.rows.map((r) => String(r.product_id))]);
        const hits = dedupedProducts.filter((p) => stored.has(String(p.product_id)));
        stats.phase2_search_snapshots = await seedBirthSnapshots(hits, { source: "search", positiveOnly: true });
        stats.phase2_birth_snapshots = stats.phase2_search_snapshots;
        console.log(
          `  Phase 2 free readings: ${stats.phase2_search_snapshots} stored from ${hits.length} shop-search hits ` +
          `(${newIds.size} new products); the rest had no sold_count`
        );
        // A reading is a reading: keep the stored cursor in step so the
        // membership monitor and the scheduler see it.
        await advanceCursor(
          hits.filter((p) => Number(p.sold_count) > 0).map((p) => String(p.product_id)),
          today(),
        );
      } else if (newIds.size) {
        stats.phase2_birth_snapshots = await seedBirthSnapshots(
          dedupedProducts.filter((p) => newIds.has(p.product_id))
        );
        console.log(
          `  Phase 2 birth snapshots: ${stats.phase2_birth_snapshots} seeded ` +
          `(of ${newIds.size} new products; the rest had no sold_count)`
        );
      }
    }
  }

  console.log(`  Phase 2 done: ${stats.phase2_products} products upserted`);
}

// ---------------------------------------------------------------------------
// Phase 3 — Snapshot All Products (and mine related_videos, a bonus payload
// already present in each Product Details response — see upsertRelatedVideos).
// ---------------------------------------------------------------------------

// Raw product-detail fetch (does not throw on non-2xx) so we can distinguish
// 404s from transient errors. Mirrors the backfill script's approach.
async function fetchProductDetailRaw(productId) {
  const productUrl = `https://www.tiktok.com/shop/pdp/${productId}`;
  const path = `/v1/tiktok/product?url=${encodeURIComponent(productUrl)}&region=${encodeURIComponent(REGION)}`;
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { "x-api-key": SCRAPECREATORS_API_KEY },
    });
    const text = await res.text().catch(() => "");
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json };
  } catch (e) {
    return { status: 0, json: null, err: e.message };
  }
}

// Bounded-concurrency pool (never Promise.all the whole list).
async function snapshotPool(items, concurrency, worker) {
  let next = 0;
  async function runner() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, runner));
}

// --- related_videos mining helpers -----------------------------------------
// The Product Details response (fetched for every tracked product in Phase 3)
// carries a `related_videos` array — the videos TikTok associates with the
// product. We persist it into product_videos at zero extra API cost.

// Numeric TikTok video id from a video URL. This is the dedup key (NOT the full
// URL): the same video's URL differs by source — related_videos uses
// @<author_id> while keyword rows use @<handle> — but the /video/<id> segment is
// identical. Validated: 100% of a 500-row live sample matched, all 19-digit ids.
function extractVideoId(url) {
  const m = String(url || "").match(/video\/(\d+)/);
  return m ? m[1] : null;
}

const toIntOrNull = (v) => {
  const n = Number(String(v ?? "").replace(/[^0-9]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

// related_videos.upload_time is unix SECONDS (string) -> ISO timestamptz, or null.
function uploadTimeToISO(v) {
  const s = Number(String(v ?? "").replace(/[^0-9]/g, ""));
  if (!Number.isFinite(s) || s <= 0) return null;
  const d = new Date(s * 1000);
  const y = d.getUTCFullYear();
  if (y < 2015 || y > 2035) return null; // guard against junk timestamps
  return d.toISOString();
}

// Persist related_videos into product_videos. Dedup is keyed on the numeric
// video id (video_id column, backfilled + a unique index on (product_id,
// video_id)), so related rows correctly match keyword rows for the same video
// despite differing URL formats. INSERTs new videos with
// discovery_source='related_videos' and video_id set; a unique-constraint hit
// (concurrent/edge case) is a benign skip (ON CONFLICT DO NOTHING). UPDATEs
// existing rows' view/like counts ONLY when the incoming value is higher
// (monotonic). Never downgrades counts, never rewrites
// video_url/discovery_source/posted_at on existing rows, never deletes.
// Idempotent across same-day re-runs. Returns aggregate + per-product stats.
async function upsertRelatedVideos(relatedByProduct) {
  const s = { products: relatedByProduct.size, candidates: 0, inserted: 0, updated: 0, skipped: 0, constraintSkipped: 0, perProduct: [], sightings: [] };
  if (relatedByProduct.size === 0) return s;

  // 1. Build candidate rows, deduped per product by video id.
  const byProduct = new Map(); // productId -> Map<videoId, candidate row>
  for (const [productId, entries] of relatedByProduct) {
    const m = new Map();
    for (const e of entries || []) {
      const videoId = e?.item_id ? String(e.item_id) : extractVideoId(e?.url);
      if (!videoId) continue;
      const url = e?.url || `https://www.tiktok.com/@${e?.author_id || "user"}/video/${videoId}`;
      const cand = {
        product_id: String(productId),
        video_id: videoId, // explicit — column is plain (backfilled), unique (product_id, video_id)
        video_url: url,
        creator_key: deriveCreatorKey(url), // see the phase-1 insert for why
        view_count: toIntOrNull(e?.play_count),
        like_count: toIntOrNull(e?.like_count),
        author_name: e?.author_name || null,
        author_avatar_url: e?.author_avatar_url || null,
        cover_image_url: e?.cover_image_url || null,
        ad_label: e?.bc_ad_label_text || null,
        posted_at: uploadTimeToISO(e?.upload_time),
        discovery_source: "related_videos",
      };
      const prev = m.get(videoId); // keep higher-count copy if duplicated in payload
      if (!prev || (cand.view_count || 0) > (prev.view_count || 0)) m.set(videoId, cand);
    }
    if (m.size) {
      byProduct.set(String(productId), m);
      s.candidates += m.size;
      for (const c of m.values()) s.sightings.push({ video_id: c.video_id, view_count: c.view_count, posted_at: c.posted_at });
    }
  }
  if (byProduct.size === 0) return s;

  // 2. Fetch existing rows for these products (indexed by product_id) and map
  //    them by extracted video id so dedup ignores URL-format differences.
  // A tracked product can have hundreds of existing videos, and a chunk of
  // products can total far more than PostgREST's 1000-row default cap — so we
  // MUST paginate each chunk with .range(), or the dedup map silently misses
  // rows and misclassifies existing videos as inserts.
  const productIds = [...byProduct.keys()];
  const existing = new Map(); // productId -> Map<videoId, { id, view_count, like_count }>
  const PAGE = 1000;
  for (let i = 0; i < productIds.length; i += 100) {
    const chunk = productIds.slice(i, i + 100);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("product_videos")
        .select("id, product_id, video_id, video_url, view_count, like_count")
        .in("product_id", chunk)
        .range(from, from + PAGE - 1);
      if (error) throw new Error("fetch existing: " + error.message);
      if (!data?.length) break;
      for (const row of data) {
        // Prefer the DB video_id (matches the unique index); fall back to URL
        // extraction for any keyword rows still carrying a null video_id.
        const vid = row.video_id || extractVideoId(row.video_url);
        if (!vid) continue;
        if (!existing.has(row.product_id)) existing.set(row.product_id, new Map());
        existing.get(row.product_id).set(vid, row);
      }
      if (data.length < PAGE) break;
    }
  }

  // 3. Partition into inserts (new id) and monotonic updates (count rose),
  //    tracking per-product counts (before = existing video coverage).
  const inserts = [];
  const updates = []; // { id, fields }
  for (const [productId, m] of byProduct) {
    const ex = existing.get(productId) || new Map();
    let pi = 0, pu = 0, pun = 0;
    for (const [videoId, cand] of m) {
      const prior = ex.get(videoId);
      if (!prior) { inserts.push(cand); pi++; continue; }
      const fields = {};
      if (cand.view_count != null && cand.view_count > (prior.view_count || 0)) fields.view_count = cand.view_count;
      if (cand.like_count != null && cand.like_count > (prior.like_count || 0)) fields.like_count = cand.like_count;
      if (Object.keys(fields).length) { updates.push({ id: prior.id, fields }); pu++; }
      else { s.skipped++; pun++; }
    }
    s.perProduct.push({ productId, before: ex.size, inserts: pi, updates: pu, unchanged: pun });
  }

  // 4. Insert new rows in chunks. App-level dedup (step 3) already excludes any
  //    existing (product_id, video_id), so plain inserts succeed. The unique
  //    index is a physical backstop: a genuine duplicate (concurrent/edge) raises
  //    23505, which we treat as a benign skip by retrying that chunk row-by-row.
  //    (We deliberately avoid PostgREST's onConflict arbiter inference, which is
  //    fragile right after the index DDL — stale schema cache -> 42P10.)
  for (let i = 0; i < inserts.length; i += 500) {
    const chunk = inserts.slice(i, i + 500);
    const { error } = await supabase.from("product_videos").insert(chunk);
    if (!error) { s.inserted += chunk.length; continue; }
    if (error.code === "23505") {
      for (const row of chunk) {
        const { error: e2 } = await supabase.from("product_videos").insert(row);
        if (!e2) s.inserted++;
        else if (e2.code === "23505") s.constraintSkipped++; // row exists = benign skip
        else console.error("  [WARN] related insert row failed:", e2.message);
      }
    } else {
      console.error("  [WARN] related insert chunk failed:", error.message);
    }
  }

  // 5. Apply monotonic count updates via a bounded pool (PK-indexed, parallel).
  await snapshotPool(updates, SNAPSHOT_CONCURRENCY, async (u) => {
    const { error } = await supabase.from("product_videos").update(u.fields).eq("id", u.id);
    if (error) console.error("  [WARN] related update failed:", error.message);
    else s.updated++;
  });

  return s;
}

// Page the eligible pool under one ordering. Eligibility is identical for both
// tiers — a positive lifetime sold_count, and not already marked unfetchable.
// The product_id tiebreak matters: thousands of rows share a last_snapshot_date,
// and without a stable secondary sort the paginated reads can return an
// arbitrary slice of that tie each run, starving the rest of the group.
// Returns { ids, error } — the caller decides whether a failure is fatal.
async function fetchEligible({ column, ascending, nullsFirst, limit, label, nullSold = false, zeroSold = false }) {
  const ids = [];
  for (let from = 0; ids.length < limit; from += 1000) {
    // nullSold: products found through videos, which carry no sold_count until a
    // snapshot gives them one. Everything else needs a positive count.
    let q = supabase
      .from("products")
      .select("product_id");
    // zeroSold: products stuck at sold_count = 0. They match neither the positive
    // tiers nor the NULL tier, so nothing ever read them and no ranking lists them
    // (6,975 of them on 2026-12-04, 977 with a video in the last 30 days).
    q = zeroSold ? q.eq("sold_count", 0) : nullSold ? q.is("sold_count", null) : q.gt("sold_count", 0);
    const { data, error } = await q
      .or("price_unavailable.is.null,price_unavailable.eq.false")
      .order(column, { ascending, nullsFirst })
      .order("product_id", { ascending: true })
      .range(from, from + 999);
    if (error) {
      console.error(`  [ERROR] Fetching ${label} set:`, error.message);
      return { ids, error };
    }
    if (!data || data.length === 0) break;
    ids.push(...data.map((r) => r.product_id));
    if (data.length < 1000) break;
  }
  return { ids: ids.slice(0, limit), error: null };
}

// Membership MONITOR. Products served from rankings_cache are not a fetch tier
// (see the config block for the span math); rotation is expected to keep them
// fresh enough on its own. This checks whether that is actually true, rather
// than assuming it — it reads the cursor for every served product and reports
// the age distribution against the MAX_SPAN_RATIO ceiling.
//
// Deliberately never fails the run: aging members self-heal, because rotation
// orders by last_snapshot_date ASC NULLS FIRST, so the stalest members are
// exactly what the next run picks up first. The banner is a signal to raise
// SNAPSHOT_ROTATION_LIMIT (or add per-niche hot coverage), not an incident.
async function reportMembershipAges() {
  // Chunked by cache_key, because the whole view cannot be read inside the 8s
  // statement_timeout that PostgREST's `authenticator` role carries. Measured
  // on production: the full view is 11.9s, deduping first is 6.7s, a
  // server-side loop is 11.0s — and a single key is 10ms. Same cap and same
  // shape of fix as refresh_creator_counts. See the 2026-08-15 migration.
  //
  // The other half of the bug was worse than the timeout: this function used to
  // `return` on failure while stats.phase3_member_max_age sat at its
  // initialiser, so the summary printed "Member max age: 0d (>9d: 0)" — the
  // best possible number, produced by the check not running. Ages now start
  // UNKNOWN and only a completed sweep may set them.
  const CHUNK_KEYS = 2; // 400 rows per key; two stays under the 1000-row cap

  let keys;
  {
    const { data, error } = await supabase
      .from("rankings_cache")
      .select("cache_key")
      .order("cache_key");
    if (error) return monitorFailed(`could not list cache keys: ${error.message}`);
    keys = (data || []).map((r) => r.cache_key);
  }
  if (!keys.length) {
    console.log("  Membership monitor: rankings_cache is empty — nothing to check");
    stats.phase3_member_ages_known = true;
    stats.phase3_member_max_age = 0;
    stats.phase3_members_over_warn = 0;
    return;
  }

  // product_id -> last_snapshot_date. A product sits in many payloads; the Map
  // is what makes the counts distinct members rather than payload rows.
  const seen = new Map();
  const startedAt = Date.now();
  for (let i = 0; i < keys.length; i += CHUNK_KEYS) {
    const batch = keys.slice(i, i + CHUNK_KEYS);
    const { data, error } = await supabase.rpc("rankings_member_ages", {
      p_keys: batch,
    });
    if (error) {
      return monitorFailed(
        `chunk ${i / CHUNK_KEYS + 1}/${Math.ceil(keys.length / CHUNK_KEYS)} ` +
        `(${batch.join(", ")}) failed: ${error.message}`
      );
    }
    for (const r of data || []) seen.set(r.product_id, r.last_snapshot_date);
  }
  const sweepSecs = ((Date.now() - startedAt) / 1000).toFixed(1);

  // Age in days from the cursor. A null cursor means never snapshotted, which
  // is unbounded staleness, not zero — score it as Infinity so it cannot hide
  // inside a percentile.
  const todayMs = Date.parse(today());
  const aged = [...seen.entries()]
    .map(([product_id, last]) => ({
      product_id,
      age: last ? (todayMs - Date.parse(last)) / 86400000 : Infinity,
    }))
    .sort((a, b) => a.age - b.age);

  const never = aged.filter((a) => a.age === Infinity).length;
  const finite = aged.filter((a) => a.age !== Infinity);
  const p95 = aged[Math.min(aged.length - 1, Math.floor(aged.length * 0.95))].age;
  const max = aged[aged.length - 1].age;
  const overWarn = aged.filter((a) => a.age > MEMBER_AGE_WARN_DAYS).length;
  const breaching = aged.filter((a) => a.age > MEMBER_AGE_SLA_DAYS);

  const fmt = (v) => (v === Infinity ? "never" : `${v.toFixed(1)}d`);
  stats.phase3_member_ages_known = true;
  stats.phase3_member_max_age = max === Infinity ? -1 : Math.round(max * 10) / 10;
  stats.phase3_members_over_warn = overWarn;

  console.log(
    `  Membership monitor: ${aged.length} served products in ${keys.length} payloads ` +
    `(${sweepSecs}s) | max ${fmt(max)} | p95 ${fmt(p95)} | ` +
    `>${MEMBER_AGE_WARN_DAYS}d: ${overWarn}` +
    (never ? ` | never snapshotted: ${never}` : "") +
    (finite.length ? ` | median ${fmt(finite[Math.floor(finite.length / 2)].age)}` : "")
  );

  if (breaching.length) {
    const worst = breaching
      .slice(-5)
      .reverse()
      .map((a) => `${a.product_id} (${fmt(a.age)})`)
      .join(", ");
    console.error(
      `\n  ${"!".repeat(60)}\n` +
      `  SLA BREACH: ${breaching.length} served products exceed ${MEMBER_AGE_SLA_DAYS}d\n` +
      `  since their last snapshot. Past that span api/top-products.ts rejects\n` +
      `  their 7-day delta (MAX_SPAN_RATIO=1.5) and they fall back to estimates.\n` +
      `  Worst: ${worst}\n` +
      `  This self-heals — rotation takes the stalest first — but if it persists,\n` +
      `  add per-niche hot coverage or raise SNAPSHOT_ROTATION_LIMIT.\n` +
      `  ${"!".repeat(60)}\n`
    );
  }
}

/**
 * The only exit for a monitor that did not finish. Loud, and it leaves the
 * stats UNKNOWN rather than at a healthy-looking default — a broken alarm must
 * never be indistinguishable from a clean result.
 */
function monitorFailed(why) {
  stats.phase3_member_ages_known = false;
  stats.phase3_monitor_error = why;
  console.error(
    `\n  ${"!".repeat(60)}\n` +
    `  MONITOR FAILED — ages UNKNOWN\n` +
    `  ${why}\n` +
    `  Snapshot ages for ranked products were NOT measured this run. This is\n` +
    `  not a clean result; nothing here says the SLA is being met.\n` +
    `  ${"!".repeat(60)}\n`
  );
}

// The historical selection: HOT by lifetime sold_count, a video-found slice, and
// ROTATION by oldest cursor. Kept verbatim behind FETCH_STRATEGY=legacy.
async function selectLegacy(limitOverride) {
  // Budget split. limitOverride (--phase3-only N) and the legacy
  // SNAPSHOT_TRACKED_LIMIT both cap the COMBINED set; the tiers keep their
  // configured ratio so a scoped test run still exercises both paths.
  const hardCap = limitOverride ?? (SNAPSHOT_TRACKED_LIMIT || null);
  const hotShare =
    SNAPSHOT_HOT_LIMIT / (SNAPSHOT_HOT_LIMIT + SNAPSHOT_ROTATION_LIMIT);
  const hotLimit = hardCap
    ? Math.max(1, Math.round(hardCap * hotShare))
    : SNAPSHOT_HOT_LIMIT;
  const rotationLimit = hardCap
    ? Math.max(0, hardCap - hotLimit)
    : SNAPSHOT_ROTATION_LIMIT;

  // Tier 1 — hot: highest lifetime sold_count. We re-fetch FRESH values for
  // these (not the stale stored row) so snapshots actually move day-over-day
  // and the delta model can compute real units sold.
  const hot = await fetchEligible({
    column: "sold_count",
    ascending: false,
    nullsFirst: false,
    limit: hotLimit,
    label: "hot",
  });

  // Tier 1b: products found through videos, which have no sold_count yet.
  // Phase 1 stores them with sold_count NULL and the tiers below need a
  // positive count, so they were never snapshotted and never ranked, along with
  // their videos. A capped slice of the ROTATION budget (not on top of it) goes
  // to them, oldest cursor first; the fetch gives them a real sold_count (see
  // the fill after the snapshots land). Slots it does not use go back to
  // rotation, so the number of product fetches, and the credits, are unchanged.
  const split = splitRotation({
    hardCap,
    rotationLimit,
    limitRaw: process.env.SNAPSHOT_NULL_SOLD_LIMIT,
  });
  let nullTier = { ids: [], error: null };
  if (split.nullLimit > 0) {
    nullTier = await fetchEligible({
      column: "last_snapshot_date",
      ascending: true,
      nullsFirst: true,
      limit: split.nullLimit,
      label: "video-found (no sold_count)",
      nullSold: true,
    });
    if (nullTier.error) {
      console.error("  [WARN] video-found tier unavailable this run; its slots go to rotation");
      nullTier = { ids: [], error: null };
    }
    // Slots the NULL products did not use go to products stuck at sold_count = 0,
    // within the same budget (no extra credits). A fetch gives them a real count and
    // the sold_count raise below lifts them into the normal tiers and the rankings.
    const spare = split.nullLimit - nullTier.ids.length;
    if (spare > 0) {
      const zeroTier = await fetchEligible({
        column: "last_snapshot_date",
        ascending: true,
        nullsFirst: true,
        limit: spare,
        label: "stuck at sold_count 0",
        zeroSold: true,
      });
      if (zeroTier.error) {
        console.error("  [WARN] zero-count tier unavailable this run; its slots go to rotation");
      } else {
        nullTier = { ids: [...nullTier.ids, ...zeroTier.ids], error: null };
        console.log(`  Zero-count tier: ${zeroTier.ids.length} products (stuck at sold_count 0) given the unused video-found slots`);
      }
    }
  }
  const nullSoldIds = new Set(nullTier.ids.map(String));
  const rotationSlots = rotationLimit - nullTier.ids.length;

  // Tier 2 — rotation: least-recently-snapshotted first, NULLs (never
  // snapshotted) ahead of everything else, so the backlog drains before the
  // already-covered products are revisited.
  let rotation = { ids: [], error: null };
  if (rotationSlots > 0) {
    rotation = await fetchEligible({
      column: "last_snapshot_date",
      ascending: true,
      nullsFirst: true,
      limit: rotationSlots,
      label: "rotation",
    });
  }

  // The rotation tier depends on products.last_snapshot_date, added by
  // pipeline/last-snapshot-date.sql. If that migration has not been applied,
  // degrade to top-by-sold_count for the rotation slot rather than collapsing
  // to a partial run — but say so loudly, because coverage silently reverts.
  let degraded = false;
  if (rotation.error) {
    degraded = true;
    const fallbackLimit = Math.max(0, (rotationLimit || SNAPSHOT_ROTATION_LIMIT) - nullTier.ids.length);
    console.error(
      `\n  ${"!".repeat(60)}\n` +
      `  ROTATION TIER UNAVAILABLE — products.last_snapshot_date is not queryable.\n` +
      `  Run pipeline/last-snapshot-date.sql in the Supabase SQL editor.\n` +
      `  Falling back to top-${fallbackLimit}-by-sold_count for this run: the long\n` +
      `  tail will NOT be snapshotted and cannot earn hasRealDelta.\n` +
      `  ${"!".repeat(60)}\n`
    );
    const fallback = await fetchEligible({
      column: "sold_count",
      ascending: false,
      nullsFirst: false,
      limit: fallbackLimit,
      label: "fallback",
    });
    rotation = { ids: fallback.ids, error: null };
  }

  // Union, hot first — a product can legitimately appear in both tiers (a
  // served product that is also overdue); it must still only be fetched once.
  // In steady state the hot set carries a fresh cursor and so sorts last in
  // rotation, which drives the overlap toward zero on its own.
  const seen = new Set();
  const trackedSet = [];
  for (const id of [...hot.ids, ...nullTier.ids, ...rotation.ids]) {
    if (seen.has(id)) continue;
    seen.add(id);
    trackedSet.push(id);
    if (hardCap && trackedSet.length >= hardCap) break;
  }

  const overlap = hot.ids.length + nullTier.ids.length + rotation.ids.length - trackedSet.length;
  console.log(
    `  Tracked set: ${trackedSet.length} products (` +
    `${hot.ids.length} hot by sold_count + ` +
    `${nullTier.ids.length} video-found without sold_count + ` +
    `${rotation.ids.length} ${degraded ? "FALLBACK top-by-sold" : "rotation by oldest snapshot"}, ` +
    `${overlap} overlap) | concurrency ${SNAPSHOT_CONCURRENCY}`
  );

  return { trackedSet, nullSoldIds, degraded, selectionError: hot.error ? hot.error.message : null };
}

// ---------------------------------------------------------------------------
// Tiered selection (FETCH_STRATEGY=tiered-v1). The decisions are in
// pipeline/fetch-scheduler.js; this function gathers the inputs, persists the
// tier state, and applies the plan's cap. See the spec's sections 3.2 to 3.9.
// ---------------------------------------------------------------------------

// Set by applyCallPlan(); the tier call ceiling comes from it.
let currentPlan = null;
// Served product ids, kept from selectTiered for phase 4's ordering.
let servedIdsThisRun = null;
// Every id this run attempted a detail read for (phase 4 skips these).
const fetchedToday = new Set();

// Products with no sold_count yet (found through videos), ordered by the summed
// views of their videos posted in the last 14 days. Slots the null-sold products
// do not use go to products stuck at sold_count 0, as before (#94).
async function selectNullSoldTiered(limit) {
  if (limit <= 0) return { ids: [], error: null };
  const rows = [];
  let last = null;
  for (;;) {
    let q = supabase
      .from("products")
      .select("product_id,last_snapshot_date")
      .is("sold_count", null)
      .or("price_unavailable.is.null,price_unavailable.eq.false");
    if (last) q = q.gt("product_id", last);
    const { data, error } = await q.order("product_id", { ascending: true }).limit(1000);
    if (error) return { ids: [], error };
    if (!data?.length) break;
    rows.push(...data);
    last = data[data.length - 1].product_id;
    if (data.length < 1000) break;
  }
  let views = new Map();
  try {
    const stats14 = await loadRecentVideoStats(supabase, rows.map((r) => String(r.product_id)), NULL_SOLD_VIEW_WINDOW_DAYS);
    views = new Map([...stats14].map(([id, v]) => [id, v.views]));
  } catch (err) {
    console.error(`  [WARN] recent video views unavailable (${err.message}); no-count products go by oldest cursor`);
  }
  const picked = orderNullSold(rows, views, limit);
  const withViews = picked.filter((r) => (views.get(String(r.product_id)) || 0) > 0).length;
  console.log(
    `  No-count products: ${rows.length} candidates, ${picked.length} chosen ` +
    `(${withViews} with a video posted in the last ${NULL_SOLD_VIEW_WINDOW_DAYS} days, ordered by its views)`
  );
  let ids = picked.map((r) => String(r.product_id));
  const spare = limit - ids.length;
  if (spare > 0) {
    const zeroTier = await fetchEligible({
      column: "last_snapshot_date", ascending: true, nullsFirst: true,
      limit: spare, label: "stuck at sold_count 0", zeroSold: true,
    });
    if (zeroTier.error) console.error("  [WARN] zero-count tier unavailable this run");
    else {
      ids = [...ids, ...zeroTier.ids];
      console.log(`  Zero-count tier: ${zeroTier.ids.length} products (stuck at sold_count 0) given the unused slots`);
    }
  }
  return { ids, error: null, nullIds: new Set(picked.map((r) => String(r.product_id))) };
}

async function selectTiered(limitOverride) {
  const date = today();
  const plan = currentPlan;
  const cap = limitOverride != null ? Math.min(limitOverride, plan.tierCalls) : plan.tierCalls;
  const empty = (msg) => ({ trackedSet: [], nullSoldIds: new Set(), degraded: false, selectionError: msg, tierById: new Map() });
  const t0 = Date.now();

  let products, served, kalo, todays;
  try {
    products = await loadProducts(supabase);
    const rows = await attachReadings(supabase, products, date);
    served = await loadServed(supabase);
    kalo = await loadKalodataIds(supabase, date);
    todays = await loadTodaysReadings(supabase, date);
    console.log(
      `  Loaded ${products.size.toLocaleString()} candidates, ${rows.toLocaleString()} recent readings, ` +
      `${served.size.toLocaleString()} served products, ${kalo.size} Kalodata-listed ids ` +
      `(${((Date.now() - t0) / 1000).toFixed(1)}s)`
    );
  } catch (err) {
    // No inputs, no list. Do not fall back to guessing: say so and let
    // snapshotFailure turn the empty set into a red run.
    console.error(`  [ERROR] Could not build the tier inputs: ${err.message}`);
    return empty(err.message);
  }

  servedIdsThisRun = new Set(served.keys());
  for (const c of products.values()) {
    c.served = served.get(c.id);
    c.kalodataListed = kalo.has(c.id);
  }
  const scored = scoreAll([...products.values()], date);
  const { assigned, cutoffs, counts } = assignTiers(scored, date, { hysteresis: caps.tierState });
  const changed = assigned.filter((c) => c.stateChanged).length;
  const persisted = await persistTierState(supabase, assigned);
  const shrink = planShrink(assigned, cap);
  const list = buildDailyList({
    assigned, today: date, cap, shrink,
    readToday: todays.readToday, detailToday: todays.detailToday,
  });

  const withPair = assigned.filter((c) => c.hasPair).length;
  console.log(
    `  Tiers: T1 ${counts.T1}, T2 ${counts.T2}, T3 ${counts.T3}, T4 ${counts.T4} | ` +
    `${withPair.toLocaleString()} products have a pair | cutoffs (score) T1 ${cutoffs.T1.toFixed(2)}, ` +
    `T2 ${cutoffs.T2.toFixed(2)}, T3 ${cutoffs.T3.toFixed(2)} | ` +
    (caps.tierState ? `state written for ${persisted.written}/${changed} changed products` : "tier state NOT persisted (migration not applied)")
  );
  if (shrink.steps.length) {
    console.log(`  Budget shrink (cap ${cap.toLocaleString()}): ${shrink.steps.join("; ")}${shrink.fits ? "" : " - STILL OVER the cap, list is cut in priority order (T1 first)"}`);
  }
  console.log(
    `  Read list: ${list.ids.length.toLocaleString()} (T1 ${list.byGroup.T1}, T2 ${list.byGroup.T2}, ` +
    `catch-up ${list.byGroup.CATCHUP}, T3 ${list.byGroup.T3}, T4 ${list.byGroup.T4}, ` +
    `pulled forward ${list.pulled}, explored ${list.explored}) | ${list.cut} due products cut by the cap | ` +
    `${todays.readToday.size} already read today`
  );
  stats.phase3_catchup = list.catchup;
  if (list.catchup || list.catchupLeft) {
    console.log(
      `  Catch-up sweep: ${list.catchup} served products with a stale reading read today (served top 50 first), ` +
      `${list.catchupLeft} still stale (planned to clear within ${BOOTSTRAP_DAYS} days)`
    );
  }

  const nullLimit = limitOverride != null ? Math.floor(cap / 9) : plan.nullSoldCalls;
  const nullTier = await selectNullSoldTiered(nullLimit);
  if (nullTier.error) console.error("  [WARN] no-count tier unavailable this run:", nullTier.error.message);

  const seen = new Set();
  const trackedSet = [];
  const limitAll = limitOverride ?? Infinity;
  for (const id of [...list.ids, ...nullTier.ids]) {
    if (seen.has(id) || trackedSet.length >= limitAll) continue;
    seen.add(id);
    trackedSet.push(id);
  }
  console.log(`  Tracked set: ${trackedSet.length} products (${list.ids.length} by tier + ${trackedSet.length - list.ids.length} no-count) | concurrency ${SNAPSHOT_CONCURRENCY}`);
  return {
    trackedSet,
    nullSoldIds: new Set(nullTier.ids),
    degraded: false,
    selectionError: null,
    tierById: list.tierById,
  };
}

async function phase3(limitOverride) {
  console.log("\n========== PHASE 3: Snapshot All Products ==========\n");

  const snapshotDate = today();
  console.log(`  Fetch strategy: ${FETCH_STRATEGY}`);

  const sel = TIERED ? await selectTiered(limitOverride) : await selectLegacy(limitOverride);
  const { trackedSet, nullSoldIds, degraded } = sel;
  const tierById = sel.tierById || new Map();

  const parseNum = (v) =>
    v != null ? parseFloat(String(v).replace(/[^0-9.]/g, "")) || null : null;

  const snapshots = [];
  const deadIds = [];
  const relatedByProduct = new Map(); // productId -> related_videos[] (bonus payload)
  let fetched = 0, p404 = 0, errors = 0, credit402 = 0;
  // answered = HTTP 200 with a JSON body; unusable = answered but carrying no
  // usable sold count (legacy: no count, price or stock at all). A run of
  // nothing-but-unusable answers means the response shape changed, and
  // `aborted` stops paying for more of them.
  let answered = 0, unusable = 0, skippedAfterAbort = 0;
  let aborted = false;
  // Failures of the main pass, for the one retry pass (tiered strategy only).
  const failures = [];
  let retryPass = false;

  const readOne = async (productId) => {
    if (aborted) { skippedAfterAbort++; return; }
    fetchedToday.add(String(productId));
    const r = await fetchProductDetailRaw(productId);
    if (r.status === 404) { if (!retryPass) { p404++; deadIds.push(productId); } return; }
    if (r.status === 402) { credit402++; stats.api_failures++; stats.api_402++; return; }
    if (r.status !== 200 || !r.json) {
      if (!retryPass) { errors++; stats.api_failures++; failures.push({ id: String(productId), status: r.status }); }
      return;
    }
    // A retry that got an answer undoes the failure the main pass counted.
    if (retryPass) { errors--; stats.api_failures--; stats.phase3_retry_recovered++; }

    // Stash related_videos from the SAME response (zero extra API cost). Fully
    // guarded so nothing here can disrupt snapshot capture below. Written to the
    // DB only after snapshots are persisted (see below).
    // The response is read in ONE place (product-response.js). This block used
    // to read product_base and skus off the top level; the vendor moved both
    // under product_info while the job was down, and every product would have
    // come back as "nothing usable" — about 6,000 credits a night for no
    // sales reading at all.
    const read = readProductResponse(r.json);
    answered++;
    try {
      const rv = read.relatedVideos;
      if (Array.isArray(rv) && rv.length) relatedByProduct.set(String(productId), rv);
    } catch { /* related_videos is a bonus; never let it affect snapshots */ }

    const soldCount = read.soldCount;
    const salePrice = read.minSkuPrice;
    // Total inventory across all SKUs (skus[].stock); null if no SKUs present.
    const stock = read.stock;

    // Tiered: a reading is a positive count. An answer without one writes no
    // row (api/top-products.ts reads a null baseline as 0, so a null-count row
    // would show a product's lifetime sales as one period's) and does not
    // advance the cursor, so the product is due again instead of waiting out a
    // cadence. Legacy keeps its looser rule.
    const unreadable = TIERED
      ? !(soldCount != null && soldCount > 0)
      : soldCount == null && salePrice == null && stock == null;
    if (unreadable) {
      errors++;
      unusable++;
      if (!aborted && shouldAbortSnapshots({ answered, usable: fetched })) {
        aborted = true;
        console.error(
          `\n  ${"!".repeat(60)}\n` +
          `  STOPPING SNAPSHOTS: the first ${answered} product answers carried no sold\n` +
          `  count, price or stock (response layout "${read.layout}").\n` +
          `  The vendor's response shape has probably changed. Not spending the\n` +
          `  remaining credits on calls that cannot be read.\n` +
          `  Fix pipeline/product-response.js, then re-run.\n` +
          `  ${"!".repeat(60)}\n`
        );
      }
      return;
    }
    snapshots.push({
      product_id: String(productId),
      sold_count: soldCount,
      sale_price: salePrice,
      stock_quantity: stock,
      snapshot_date: snapshotDate,
      ...(caps.snapshotSource ? { source: "detail" } : {}),
    });
    fetched++;
  };

  await snapshotPool(trackedSet, SNAPSHOT_CONCURRENCY, readOne);

  // One retry pass for transient failures (network, 429, 5xx), after a pause.
  // Not 404 (the strike logic owns that), not 402, not an unreadable answer
  // (the retry would pay again for the same empty body). Capped at the reserve
  // the call plan already budgeted, so a bad night cannot double the bill.
  if (TIERED && !aborted && credit402 === 0) {
    const retryIds = selectRetries(failures, RETRY_RESERVE);
    if (retryIds.length) {
      console.log(`  Retrying ${retryIds.length} transient failures in ${RETRY_DELAY_MS / 1000}s (concurrency ${RETRY_CONCURRENCY})`);
      await sleep(RETRY_DELAY_MS);
      retryPass = true;
      await snapshotPool(retryIds, RETRY_CONCURRENCY, readOne);
      retryPass = false;
      stats.phase3_retried = retryIds.length;
      console.log(`  Retry pass: ${stats.phase3_retry_recovered} of ${retryIds.length} answered`);
    }
  }

  console.log(`  Fetched fresh: ${fetched} | 404 (marked): ${p404} | transient errors: ${errors} | 402 credit failures: ${credit402}`);
  if (unusable || skippedAfterAbort) {
    console.log(`  Answered but unreadable: ${unusable} | not attempted after early stop: ${skippedAfterAbort}`);
  }

  // On-time rate of the daily and three-day tiers: of the products the list
  // sent for a read, how many landed one.
  const landedIds = new Set(snapshots.map((x) => x.product_id));
  const onTime = {};
  for (const t of ["T1", "T2"]) {
    const ids = [...tierById].filter(([, tier]) => tier === t).map(([id]) => id);
    if (ids.length) onTime[t] = { listed: ids.length, landed: ids.filter((id) => landedIds.has(id)).length };
  }
  if (TIERED && Object.keys(onTime).length) {
    console.log(
      "  On-time reads: " +
      Object.entries(onTime).map(([t, v]) => `${t} ${v.landed}/${v.listed} (${((100 * v.landed) / v.listed).toFixed(1)}%)`).join(" | ")
    );
  }

  // A night that reads no sales is a failed night, and must look like one.
  // A credit wall has its own, more specific message in main().
  let phase3Failure = credit402 > 0
    ? null
    : snapshotFailure({
        selectionError: sel.selectionError,
        tracked: trackedSet.length,
        usable: fetched,
        notFound: p404,
        aborted,
      });
  // The head is what the site is judged on: if fewer than half of the daily
  // tier landed, the run is red even though some other reads worked.
  if (!phase3Failure && credit402 === 0 && onTime.T1 && onTime.T1.listed >= 20 && onTime.T1.landed < onTime.T1.listed * 0.5) {
    phase3Failure = `only ${onTime.T1.landed} of ${onTime.T1.listed} products in the daily tier (T1) returned a reading`;
  }
  if (phase3Failure) {
    stats.phase3_failure = phase3Failure;
    console.error(
      `\n  ${"!".repeat(60)}\n` +
      `  NO SALES READINGS: ${phase3Failure}.\n` +
      `  Every revenue and units figure on the site is built from these readings.\n` +
      `  Exiting NON-ZERO so this run shows red and the rankings are not rebuilt\n` +
      `  on top of old sales data as if it were new.\n` +
      `  ${"!".repeat(60)}\n`
    );
    process.exitCode = 1;
  }

  // Write snapshots (preserve composite-key upsert + insert fallback).
  // Track which ones actually landed — only those may advance the rotation
  // cursor, or a failed write would move a product to the back of the queue
  // without a snapshot to show for it.
  const written = [];
  for (let i = 0; i < snapshots.length; i += 500) {
    const chunk = snapshots.slice(i, i + 500);
    const { error } = await supabase.from("product_snapshots").upsert(chunk, {
      onConflict: "product_id,snapshot_date",
      ignoreDuplicates: false,
    });
    if (error) {
      const { error: insertErr } = await supabase
        .from("product_snapshots")
        .insert(chunk);
      if (insertErr)
        console.error("  [ERROR] Snapshots insert:", insertErr.message);
      else {
        stats.phase3_snapshots += chunk.length;
        written.push(...chunk.map((s) => s.product_id));
      }
    } else {
      stats.phase3_snapshots += chunk.length;
      written.push(...chunk.map((s) => s.product_id));
    }
  }

  // Advance the rotation cursor for everything captured this run. Products that
  // failed transiently are deliberately left untouched: they keep their old
  // last_snapshot_date, stay near the front of the queue, and are retried on the
  // next run rather than waiting out a full cycle. Skipped when the column is
  // missing — the degraded path above already explained why.
  if (!degraded && written.length) {
    let advanced = 0;
    for (let i = 0; i < written.length; i += 500) {
      const chunk = written.slice(i, i + 500);
      const { error } = await supabase
        .from("products")
        .update({ last_snapshot_date: snapshotDate })
        .in("product_id", chunk);
      if (error)
        console.error("  [ERROR] Advancing rotation cursor:", error.message);
      else advanced += chunk.length;
    }
    stats.phase3_rotation_advanced = advanced;
    console.log(`  Rotation cursor advanced for ${advanced} products`);
  }

  // Keep products.sold_count in step with what we read (never lowered). The ranking
  // pool, the hot tier and the lifetime caps read this column; it was frozen at first
  // discovery, so 8,918 products sat at less than 2/3 of their newest snapshot.
  // Database round trips only, no credits. A failed update is a warning, not a failed night.
  if (written.length) {
    const writtenSet2 = new Set(written);
    const raises = soldCountRaises(snapshots.filter((sn) => writtenSet2.has(String(sn.product_id))));
    let raised = 0, raiseErrors = 0;
    await snapshotPool(raises, SNAPSHOT_CONCURRENCY, async (r) => {
      const { data, error } = await supabase
        .from("products")
        .update({ sold_count: r.sold_count })
        .eq("product_id", r.product_id)
        .lt("sold_count", r.sold_count)
        .select("product_id");
      if (error) { raiseErrors++; return; }
      if (data && data.length) {
        raised++;
        // A product that was stuck at 0 usually has no price either: fill it, only where NULL.
        if (nullSoldIds.has(r.product_id) && r.sale_price != null) {
          await supabase.from("products").update({ sale_price: r.sale_price }).eq("product_id", r.product_id).is("sale_price", null);
        }
      }
    });
    stats.phase3_sold_count_raised = raised;
    console.log(`  products.sold_count raised from snapshots: ${raised} of ${raises.length}` + (raiseErrors ? ` (${raiseErrors} update errors)` : ""));
  }

  // Keep products.sale_price in step too, but only where the stored price is more than 3x
  // BELOW the snapshot price (669 rows were, Dec 4). Never lowers a price. Database round
  // trips only, no credits. A failed update is a warning, not a failed night.
  if (written.length) {
    const writtenSet3 = new Set(written);
    const pr = priceRaises(snapshots.filter((sn) => writtenSet3.has(String(sn.product_id))));
    let priceFixed = 0, priceErrors = 0;
    await snapshotPool(pr, SNAPSHOT_CONCURRENCY, async (r) => {
      const { data, error } = await supabase
        .from("products")
        .update({ sale_price: r.sale_price })
        .eq("product_id", r.product_id)
        .lt("sale_price", r.threshold)
        .select("product_id");
      if (error) { priceErrors++; return; }
      if (data && data.length) priceFixed++;
    });
    stats.phase3_price_raised = priceFixed;
    console.log(`  products.sale_price raised from snapshots (stored under a third): ${priceFixed} of ${pr.length}` + (priceErrors ? ` (${priceErrors} update errors)` : ""));
  }

  // Video-found products that now have a real reading get it as their
  // products.sold_count, so they enter the normal tiers and the rankings. Only a
  // positive reading, and only where the stored value is still NULL: this never
  // overwrites a count. (A product that answered with no usable count keeps
  // NULL, its cursor has advanced, and it moves to the back of its own tier.)
  if (nullSoldIds.size && written.length) {
    const writtenSet = new Set(written);
    const fills = soldCountFills(
      snapshots.filter((sn) => writtenSet.has(String(sn.product_id))),
      nullSoldIds,
    );
    let filled = 0;
    await snapshotPool(fills, SNAPSHOT_CONCURRENCY, async (f) => {
      const { error } = await supabase
        .from("products")
        .update({ sold_count: f.sold_count })
        .eq("product_id", f.product_id)
        .is("sold_count", null);
      if (error) { console.error("  [WARN] sold_count fill failed:", error.message); return; }
      filled++;
      if (f.sale_price != null) {
        await supabase
          .from("products")
          .update({ sale_price: f.sale_price })
          .eq("product_id", f.product_id)
          .is("sale_price", null);
      }
    });
    stats.phase3_null_sold_filled = filled;
    console.log(`  Video-found products given a sold_count: ${filled} of ${nullSoldIds.size} tried`);
  }

  // Mark permanently-unavailable products — but only on the SECOND consecutive
  // 404. A single 404 is a strike; price_unavailable is a hard latch that drops
  // a product from ranking and snapshotting, and one transient 404 used to be
  // enough to set it (probes/SNAPSHOT-COVERAGE.md §8 found a live product
  // behind the flag). Strikes live in the products table, not the fail-tracker
  // file, because the runner is a fresh checkout every night — see
  // pipeline/price-strikes.js.
  const dead = await recordDead404s(supabase, deadIds);
  if (dead.error) console.error("  [ERROR] mark unavailable:", dead.error);
  stats.phase3_404_flagged = dead.flagged;
  stats.phase3_404_first_strike = dead.firstStrike;
  if (deadIds.length) {
    console.log(
      `  404s: ${dead.flagged} flagged unavailable (${STRIKES_TO_FLAG}nd consecutive), ` +
      `${dead.firstStrike} on a first strike (retried next run)`
    );
  }

  // A product that answered is alive: wipe any strike it was carrying, so the
  // two must be CONSECUTIVE rather than merely cumulative over months.
  const revivedStrikes = await clearStrikes(supabase, written);
  if (revivedStrikes.error)
    console.error("  [ERROR] clear 404 strikes:", revivedStrikes.error);
  else if (revivedStrikes.cleared)
    console.log(`  404 strikes cleared for ${revivedStrikes.cleared} products that answered`);

  // Bonus payload: persist related_videos mined from the Product Details
  // responses we already paid for. Fully isolated — any failure here (including
  // the new columns not yet existing) logs and continues; the snapshots written
  // above are the crown jewels and are never affected.
  try {
    const rel = await upsertRelatedVideos(relatedByProduct);
    stats.phase3_related_inserted = rel.inserted;
    stats.phase3_related_updated = rel.updated;
    // View history for every video these responses carried (no extra call).
    stats.view_snapshots += await recordViewSnapshots(supabase, rel.sightings, snapshotDate, {
      maxAgeDays: VIDEO_VIEW_SNAPSHOT_MAX_AGE_DAYS,
    });
    console.log(
      `  Phase 3 related_videos: ${rel.inserted} inserted, ${rel.updated} updated, ${rel.skipped} unchanged, ` +
      `${rel.constraintSkipped} dup-skipped (from ${rel.products} products, ${rel.candidates} candidate videos)`
    );
    // On scoped verification runs (--phase3-only N), print a per-product table
    // and a before/after ≥1-video coverage summary. Suppressed on full cron runs.
    if (limitOverride != null && rel.perProduct.length) {
      const withCoverageBefore = rel.perProduct.filter((p) => p.before > 0).length;
      const withCoverageAfter = rel.perProduct.filter((p) => p.before + p.inserts > 0).length;
      console.log(`\n  --- per-product (${rel.perProduct.length} products) ---`);
      console.log("  product_id            before  inserts  updates  unchanged  after");
      for (const p of rel.perProduct.sort((a, b) => b.inserts - a.inserts)) {
        console.log(
          `  ${String(p.productId).padEnd(20)} ${String(p.before).padStart(6)} ${String(p.inserts).padStart(8)} ` +
          `${String(p.updates).padStart(8)} ${String(p.unchanged).padStart(10)} ${String(p.before + p.inserts).padStart(6)}`
        );
      }
      console.log(`\n  Coverage (>=1 video): before ${withCoverageBefore}/${rel.perProduct.length} -> after ${withCoverageAfter}/${rel.perProduct.length}`);
    }
  } catch (e) {
    console.error("  [WARN] related_videos mining failed (snapshots unaffected):", e.message);
  }

  console.log(`  Phase 3 done: ${stats.phase3_snapshots} snapshots created (fresh-fetched)`);
}

// ---------------------------------------------------------------------------
// Phase 4 — Fill Missing Prices
// ---------------------------------------------------------------------------

// What a phase 4 lookup writes back from one product answer. Shared by the
// legacy and tiered loops. Returns { hasUpdate, saved, revived }.
async function fillFromRead(p, read) {
  const price = read.minSkuPrice;
  const updateFields = { updated_at: new Date().toISOString() };
  let hasUpdate = false;
  let wasRevived = false;

  // Reaching here means apiFetch got a 2xx — the listing resolves, so the
  // product is NOT dead. price_unavailable was a one-way latch: it is set
  // on a single unconfirmed 404 (phase3, and backfill-prices.js) and
  // nothing ever cleared it, so one transient 404 removed a product from
  // ranking and snapshotting permanently.
  //
  // Verified 2026-07-27: product 1730154985083670905 was flagged, yet a
  // live fetch returned 200 with sold_count 137,916 against 134,044 stored
  // — 3,872 units sold while it was excluded as "dead".
  //
  // Phase 4 is the right place for this: its query filters on
  // sale_price/sold_count only, so it still fetches flagged products every
  // run. Phase 3 cannot host the clear — its tracked set excludes
  // price_unavailable rows by construction, so flagged products are never
  // fetched there and the latch could never open.
  if (p.price_unavailable === true) {
    updateFields.price_unavailable = false;
    hasUpdate = true;
    wasRevived = true;
  }

  // Fill price if available
  if (price != null && cleanPrice(parseFloat(price)) != null) {
    updateFields.sale_price = parseFloat(price);
    hasUpdate = true;
  }
  if (read.originalPrice != null) { updateFields.original_price = read.originalPrice; hasUpdate = true; }
  // Fill sold_count if available
  if (read.soldCount != null && read.soldCount > 0) {
    updateFields.sold_count = read.soldCount;
    hasUpdate = true;
  }
  // Fill other fields
  if (read.title) { updateFields.title = cleanTitle(read.title); hasUpdate = true; }
  if (read.imageUrl) { updateFields.image_url = read.imageUrl; hasUpdate = true; }
  if (read.sellerName) { updateFields.seller_name = read.sellerName; hasUpdate = true; }
  if (read.sellerId) { updateFields.seller_id = String(read.sellerId); hasUpdate = true; }

  if (hasUpdate) {
    const { error: updateErr } = await supabase
      .from("products")
      .update(updateFields)
      .eq("product_id", p.product_id);
    return { hasUpdate: true, saved: !updateErr, revived: wasRevived };
  }
  return { hasUpdate: false, saved: false, revived: wasRevived };
}

// Phase 4 under the tiered strategy: the same lookups and the same write-back
// (fillFromRead), a smaller and better-ordered batch. Served products first,
// then the fewest recorded 404 strikes, then the longest untouched (the old
// query had no ORDER BY, so a different arbitrary 200 came back each night).
// Ids already read for a snapshot in this run, or with a detail snapshot today
// (a re-run after a crash), are skipped: one fetch per id per run. Strikes are
// the persisted products.price_404_strikes, because the JSON tracker the legacy
// loop uses is born empty on every CI checkout.
async function phase4Tiered() {
  console.log("\n========== PHASE 4: Fill Missing Prices ==========\n");
  const MAX_LOOKUPS = currentPlan?.phase4Calls ?? TIERED_PHASE4_MAX;

  const rows = [];
  let last = null;
  for (;;) {
    let q = supabase
      .from("products")
      .select("product_id,sale_price,sold_count,price_unavailable,price_404_strikes,updated_at")
      .or("sale_price.is.null,sale_price.eq.0,sold_count.is.null,sold_count.eq.0");
    if (last) q = q.gt("product_id", last);
    const { data, error } = await q.order("product_id", { ascending: true }).limit(1000);
    if (error) {
      console.error("  [ERROR] Fetching products needing enrichment:", error.message);
      return;
    }
    if (!data?.length) break;
    rows.push(...data);
    last = data[data.length - 1].product_id;
    if (data.length < 1000) break;
  }

  let servedIds = servedIdsThisRun;
  if (!servedIds) {
    try { servedIds = new Set((await loadServed(supabase)).keys()); }
    catch { servedIds = new Set(); }
  }
  const skipIds = new Set(fetchedToday);
  try {
    const todays = await loadTodaysReadings(supabase, today());
    for (const id of todays.detailToday) skipIds.add(id);
  } catch (err) {
    console.error(`  [WARN] could not list today's detail readings (${err.message}); skipping only this run's reads`);
  }
  const products = orderPhase4(rows, { servedIds, skipIds, max: MAX_LOOKUPS });
  console.log(
    `  Found ${rows.length} products needing price/sold data; ${products.length} chosen ` +
    `(max ${MAX_LOOKUPS}; ${products.filter((p) => servedIds.has(String(p.product_id))).length} served, ` +
    `${rows.length - products.length} left for later or already read today)`
  );

  let filled = 0, revived = 0, credit402 = 0;
  const deadIds = [];
  for (const p of products) {
    const r = await fetchProductDetailRaw(p.product_id);
    await sleep(RATE_LIMIT_MS);
    if (r.status === 404) { deadIds.push(String(p.product_id)); continue; }
    if (r.status === 402) {
      // Out of credits: not this product's fault, and every later call fails the same way.
      credit402++; stats.api_failures++; stats.api_402++;
      break;
    }
    if (r.status !== 200 || !r.json) { stats.api_failures++; continue; }
    stats.api_calls++;
    const res = await fillFromRead(p, readProductResponse(r.json));
    if (res.revived) revived++;
    if (res.saved) filled++;
  }

  if (deadIds.length) {
    const dead = await recordDead404s(supabase, deadIds);
    if (dead.error) console.error("  [ERROR] mark unavailable:", dead.error);
    console.log(`  Phase 4 404s: ${dead.flagged} flagged unavailable, ${dead.firstStrike} on a first strike`);
  }
  stats.phase4_prices_filled = filled;
  stats.phase4_revived = revived;
  if (revived) {
    console.log(`  Phase 4 revived ${revived} products: fetch returned 200, so a stale price_unavailable latch was cleared`);
  }
  console.log(`  Phase 4 done: ${filled} prices filled`);
}

async function phase4() {
  if (TIERED) return phase4Tiered();

  console.log("\n========== PHASE 4: Fill Missing Prices ==========\n");

  // Load fail tracker
  const failTrackerPath = join(__dirname, "price-fail-tracker.json");
  let failTracker = {};
  if (existsSync(failTrackerPath)) {
    try {
      failTracker = JSON.parse(readFileSync(failTrackerPath, "utf8"));
    } catch {
      failTracker = {};
    }
  }

  // Fetch products missing price OR sold_count — limit to 200 per run to stay
  // within GitHub Actions timeout (one API call per product with 250ms delay).
  const MAX_LOOKUPS = PHASE4_MAX_LOOKUPS;
  const { data: products, error } = await supabase
    .from("products")
    .select("product_id, sale_price, sold_count, price_unavailable")
    .or("sale_price.is.null,sale_price.eq.0,sold_count.is.null,sold_count.eq.0")
    .limit(MAX_LOOKUPS);

  if (error) {
    console.error("  [ERROR] Fetching products needing enrichment:", error.message);
    return;
  }

  console.log(`  Found ${products?.length || 0} products needing price/sold data (max ${MAX_LOOKUPS} per run)`);

  let filled = 0;
  let revived = 0;
  for (const p of products || []) {
    // Skip if failed 3+ times
    if ((failTracker[p.product_id] || 0) >= 3) continue;

    try {
      // API expects a URL, not a bare product_id. region pins the price to
      // the US market (does not affect whether the product resolves).
      const productUrl = `https://www.tiktok.com/shop/pdp/${p.product_id}`;
      const data = await apiFetch(
        `/v1/tiktok/product?url=${encodeURIComponent(productUrl)}&region=${encodeURIComponent(REGION)}`
      );
      await sleep(RATE_LIMIT_MS);

      // Read through product-response.js: these fields moved under
      // product_info in 2026, and a top-level read finds none of them.
      const read = readProductResponse(data);
      const res = await fillFromRead(p, read);
      if (res.revived) revived++;
      if (res.hasUpdate) {
        if (res.saved) {
          filled++;
          delete failTracker[p.product_id];
        }
      } else {
        failTracker[p.product_id] = (failTracker[p.product_id] || 0) + 1;
      }
    } catch (err) {
      const credit = recordApiFailure(err);
      console.warn(
        `    [WARN] Price fetch failed for ${p.product_id}: ${err.message}`
      );
      // A credit wall is not this product's fault — don't spend one of its
      // three fail-tracker strikes on an account-level outage.
      if (!credit) failTracker[p.product_id] = (failTracker[p.product_id] || 0) + 1;
    }
  }

  // Save fail tracker
  writeFileSync(failTrackerPath, JSON.stringify(failTracker, null, 2));

  stats.phase4_prices_filled = filled;
  if (revived) {
    console.log(
      `  Phase 4 revived ${revived} products: fetch returned 200, so a stale ` +
      `price_unavailable latch was cleared (they re-enter ranking + snapshotting)`
    );
  }
  stats.phase4_revived = revived;
  console.log(`  Phase 4 done: ${filled} prices filled`);
}

// ---------------------------------------------------------------------------
// Phase 5 — Refresh Thumbnails
// ---------------------------------------------------------------------------

async function phase5() {
  console.log("\n========== PHASE 5: Refresh Thumbnails ==========\n");

  const { data: videos, error } = await supabase
    .from("product_videos")
    .select("id, video_url")
    .order("view_count", { ascending: false })
    .limit(200);

  if (error) {
    console.error("  [ERROR] Fetching top videos:", error.message);
    return;
  }

  console.log(`  Refreshing thumbnails for ${videos?.length || 0} videos`);

  let updated = 0;
  for (const v of videos || []) {
    try {
      const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(v.video_url)}`;
      const res = await fetch(oembedUrl);
      await sleep(RATE_LIMIT_MS);

      if (!res.ok) continue;

      const data = await res.json();
      const thumbnailUrl = data?.thumbnail_url;
      if (!thumbnailUrl) continue;

      const { error: updateErr } = await supabase
        .from("product_videos")
        .update({ cover_image_url: thumbnailUrl })
        .eq("id", v.id);

      if (!updateErr) updated++;
    } catch (err) {
      console.warn(
        `    [WARN] oEmbed failed for video ${v.id}: ${err.message}`
      );
    }
  }

  stats.phase5_thumbnails = updated;
  console.log(`  Phase 5 done: ${updated} thumbnails refreshed`);
}

// ---------------------------------------------------------------------------
// Budget + credit preflight
// ---------------------------------------------------------------------------

// Phase 1 and 2 spend one call per query. Those lists live above; the counts
// are what the preflight holds the balance against, so they have to be the
// lists the phases actually walk.
function applyCallPlan() {
  if (TIERED) {
    const plan = resolveTieredPlan({
      phase1Calls: phase1CallCount(),
      phase2Calls: countQueryGroups(SHOP_SEARCH_TERMS),
      trackedRaw: process.env.SNAPSHOT_TRACKED_LIMIT,
      budgetRaw: process.env.DAILY_CALL_BUDGET,
      nullSoldRaw: process.env.SNAPSHOT_NULL_SOLD_LIMIT,
      // Same rule as legacy: the workflow sets DISCOVER_LIMIT so the check
      // covers the discover-videos process that runs next.
      discoverLimitRaw: process.env.DISCOVER_LIMIT,
    });
    currentPlan = plan;
    console.log("\n" + formatTieredPlan(plan));
    return plan;
  }
  const plan = resolveCallPlan({
    phase1Calls: countQueryGroups(KEYWORD_QUERIES),
    phase2Calls: countQueryGroups(SHOP_SEARCH_TERMS),
    hotRaw: process.env.SNAPSHOT_HOT_LIMIT,
    rotationRaw: process.env.SNAPSHOT_ROTATION_LIMIT,
    trackedRaw: process.env.SNAPSHOT_TRACKED_LIMIT,
    budgetRaw: process.env.DAILY_CALL_BUDGET,
    // The workflow sets this on the refresh step so the check covers the
    // discover-videos process that runs next. A local run that does not set
    // it is not going to launch discovery, and is not charged for it.
    discoverLimitRaw: process.env.DISCOVER_LIMIT,
  });
  SNAPSHOT_HOT_LIMIT = plan.hot;
  SNAPSHOT_ROTATION_LIMIT = plan.rotation;
  SNAPSHOT_TRACKED_LIMIT = plan.tracked;
  currentPlan = plan;
  console.log("\n" + formatCallPlan(plan));
  return plan;
}

// The site reads rankings_cache, which precompute rewrites only after this
// process exits 0. published_at is that later step. Touching it here would
// tell the landing page the data is new while the pages still serve the
// previous night.
async function recordRefreshSuccess() {
  const refreshed_at = new Date().toISOString();
  const { error } = await supabase.from("data_freshness").upsert(
    { id: "daily-refresh", refreshed_at },
    { onConflict: "id" },
  );
  if (error) {
    console.error(
      "  [WARN] could not record data_freshness: " + error.message + "\n" +
      "  The run's data is stored, but the site cannot show when it was collected.\n" +
      "  Apply migrations/manual/2026-11-12-data-freshness.sql",
    );
    return;
  }
  console.log(`  Recorded data_freshness.refreshed_at = ${refreshed_at}`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const startTime = Date.now();
  console.log(`tikbase daily refresh started at ${new Date().toISOString()}`);

  const plan = applyCallPlan();
  const shortfall = budgetShortfall(plan);
  if (shortfall) {
    console.error("\n" + shortfall + "\n");
    process.exit(1);
  }
  await assertEnoughCredits({
    apiKey: SCRAPECREATORS_API_KEY,
    need: plan.total,
    plan,
  });
  if (process.argv.includes("--preflight-only")) {
    console.log("Preflight only — no data calls were made.");
    return;
  }

  // Which parts of the 2026-12-05 migration exist (the run works without them).
  await probeSchema(supabase);

  await phase1();
  await phase2();
  await phase3();
  await phase4();
  await phase5();

  // Runs after phase3 has advanced the cursor, so it measures the state the
  // next run will actually inherit. Never throws the run — see the function.
  await reportMembershipAges();

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log("\n========== SUMMARY ==========\n");
  console.log(`  Phase 1 — Videos discovered:    ${stats.phase1_videos}`);
  console.log(`  Phase 1 — Products from videos: ${stats.phase1_products}`);
  console.log(`  Phase 2 — Products from shop:   ${stats.phase2_products}`);
  console.log(`  Phase 2 — Birth snapshots:      ${stats.phase2_birth_snapshots}`);
  console.log(`  Phase 2 — Free search readings: ${stats.phase2_search_snapshots}`);
  console.log(`  Phase 3 — Snapshots created:    ${stats.phase3_snapshots}`);
  console.log(`  Phase 3 — Catch-up reads:       ${stats.phase3_catchup}`);
  console.log(`  Phase 3 — Retried / recovered:  ${stats.phase3_retried} / ${stats.phase3_retry_recovered}`);
  console.log(`  Video view snapshots written:   ${stats.view_snapshots}`);
  console.log(`  Phase 3 — Rotation advanced:    ${stats.phase3_rotation_advanced}`);
  console.log(
    `  Phase 3 — Member max age:       ` +
    (!stats.phase3_member_ages_known
      ? `UNKNOWN — MONITOR FAILED (${stats.phase3_monitor_error || "see above"})`
      : (stats.phase3_member_max_age < 0
          ? "never-snapshotted present"
          : stats.phase3_member_max_age + "d") +
        ` (>${MEMBER_AGE_WARN_DAYS}d: ${stats.phase3_members_over_warn})`)
  );
  console.log(`  Phase 3 — 404 flagged/1st strike: ${stats.phase3_404_flagged} / ${stats.phase3_404_first_strike}`);
  console.log(`  Phase 3 — Related vids inserted: ${stats.phase3_related_inserted}`);
  console.log(`  Phase 3 — Related vids updated:  ${stats.phase3_related_updated}`);
  console.log(`  Phase 4 — Prices filled:        ${stats.phase4_prices_filled}`);
  console.log(`  Phase 4 — Revived (flag cleared): ${stats.phase4_revived}`);
  console.log(`  Phase 5 — Thumbnails refreshed: ${stats.phase5_thumbnails}`);
  console.log(`  API failures:                   ${stats.api_failures} (402 / credit wall: ${stats.api_402})`);
  if (stats.phase3_failure) {
    console.log(`  Phase 3 — FAILED:               ${stats.phase3_failure}`);
  }
  console.log(`\n  Total time: ${elapsed}s`);

  // A credit wall silently zeroes every phase above. Make it impossible to miss.
  if (stats.api_402 > 0) {
    console.error(
      `\n  ${"!".repeat(60)}\n` +
      `  CREDIT WALL: ${stats.api_402} ScrapeCreators calls failed with HTTP 402.\n` +
      `  402 = out of credits OR an invalid/revoked API key (the vendor returns it for both).\n` +
      `  The phase counts above are INCOMPLETE — snapshots/prices/videos were skipped.\n` +
      `  Top up credits and re-run before trusting today's data.\n` +
      `  Exiting NON-ZERO so this run shows red in Actions.\n` +
      `  ${"!".repeat(60)}`
    );
    // Exit red. Before this, a fully credit-starved run reported success: on
    // 2026-07-20 every phase finished at 0 and the job was still green, so the
    // outage was invisible until someone read the logs.
    //
    // Safe to fail loudly because the run is resumable by construction —
    // rotation orders by last_snapshot_date ASC NULLS FIRST and the cursor only
    // advances for products whose snapshot row actually landed. Whatever a
    // credit-starved run failed to fetch keeps its old (or NULL) cursor and is
    // therefore at the FRONT of the queue on the next run. No state to unwind,
    // no manual catch-up: topping up credits and letting the next cron fire is
    // the whole recovery procedure.
    process.exitCode = 1;
  } else {
    await recordRefreshSuccess();
  }
  // ---- Credit early warning -------------------------------------------
  // Reports the balance and what this run actually burned, then projects how
  // many more runs fit. The existing block above only speaks once 402s have
  // already happened; by then a day of collection is gone. This speaks while
  // there is still time to top up.
  if (stats.credits_remaining !== null) {
    const burned =
      stats.credits_at_start !== null
        ? Math.max(0, stats.credits_at_start - stats.credits_remaining)
        : null;
    const runsLeft = burned && burned > 0
      ? Math.floor(stats.credits_remaining / burned)
      : null;
    console.log(
      `\nCredits: ${stats.credits_remaining.toLocaleString()} remaining` +
      (burned !== null ? ` | this run burned ~${burned.toLocaleString()} over ${stats.api_calls} calls` : '') +
      (runsLeft !== null ? ` | ~${runsLeft} more run(s) at this rate` : ''),
    );
    // Two runs of headroom: enough to notice on a weekday and act before the
    // next cron fires. Warn loudly but do NOT fail the run — the data collected
    // is still good, and a red build for a balance that is merely low would
    // train people to ignore red builds.
    if (runsLeft !== null && runsLeft <= 2) {
      console.warn(
        `\n  ${"!".repeat(60)}\n` +
        `  CREDIT WARNING: only ~${runsLeft} run(s) of headroom left ` +
        `(${stats.credits_remaining.toLocaleString()} credits, ~${burned.toLocaleString()}/run).\n` +
        `  Top up before the next scheduled run or it will starve mid-way, as on\n` +
        `  2026-07-19/20 and again 2026-07-31..08-02.\n` +
        `  ${"!".repeat(60)}`,
      );
    }
  } else {
    console.warn('\nCredits: balance unknown — no vendor response carried credits_remaining.');
  }

  console.log(`\ntikbase daily refresh completed at ${new Date().toISOString()}`);
}

// Entry: the daily cron runs the full pipeline. `--phase3-only [N]` runs just
// Phase 3 (optionally on the first N tracked products) for isolated testing —
// the cron command is unchanged, so this does not affect scheduled runs.
if (process.argv.includes("--phase3-only")) {
  const nArg = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  const n = nArg ? Number(nArg) : undefined;
  // A scoped phase-3 run does not walk phases 1, 2, 4 or discovery. Hold the
  // balance against the snapshots it will actually fetch, not the full day.
  (async () => {
    const plan = applyCallPlan();
    const need = Math.min(n ?? plan.snapshotCalls, plan.snapshotCalls);
    await assertEnoughCredits({
      apiKey: SCRAPECREATORS_API_KEY,
      need,
      plan: { total: need },
    });
    if (process.argv.includes("--preflight-only")) {
      console.log("Preflight only — no data calls were made.");
      return;
    }
    await probeSchema(supabase);
    await phase3(n);
    // process.exit(0) would override the process.exitCode = 1 that phase3 sets
    // when it reads no sales, so the scoped test run would report success on
    // exactly the failure it exists to catch. Honour exitCode here.
    process.exit(stats.api_402 > 0 || process.exitCode ? 1 : 0);
  })().catch((err) => { console.error("Fatal error:", err); process.exit(1); });
} else {
  main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
