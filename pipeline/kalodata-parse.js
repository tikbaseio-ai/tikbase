// Parsing for the daily Kalodata CSV pair. Pure: no file, network or database
// access, so the tests need nothing.
//
// Kalodata prints rounded display strings ("$11.07m", "49.51k", ">999.9%",
// "$63.70 - $331.55"). Each one is parsed to a number AND the importer keeps the
// original text, because the number is only as precise as the rounding: 49.51k
// is somewhere in 49,505 to 49,515. Nothing downstream may sum these.

/** Minimal RFC 4180 reader: quoted fields, "" escapes, commas and newlines inside quotes, CRLF, BOM. */
export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const table = rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
  if (!table.length) return [];
  const header = table[0].map((h) => h.trim());
  return table.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
}

const SUFFIX = { k: 1e3, m: 1e6, b: 1e9 };

/** "$11.07m" -> 11070000, "49.51k" -> 49510, "0" -> 0, "-1.2k" -> -1200, "" -> null. */
export function parseCompact(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = /^(-?)\$?\s*(-?\d[\d,]*(?:\.\d+)?)\s*([kKmMbB])?$/.exec(s);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const mult = m[3] ? SUFFIX[m[3].toLowerCase()] : 1;
  // Round after multiplying: 49.51 * 1000 is 49510.00000000001 in floating point.
  return Math.round(n * mult * (m[1] ? -1 : 1) * 100) / 100;
}

/**
 * "78%" -> { value: 0.78, capped: false }; "-50.3%" -> -0.503;
 * ">999.9%" -> { value: 9.999, capped: true } (a floor, not a measurement).
 */
export function parsePercent(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { value: null, capped: false };
  const m = /^([<>]?)\s*(-?\d+(?:\.\d+)?)\s*%$/.exec(s);
  if (!m) return { value: null, capped: false };
  return { value: Math.round(Number(m[2]) * 10) / 1000, capped: m[1] === '>' };
}

/** "$388.70" -> { min: 388.7, max: 388.7 }; "$63.70 - $331.55" -> { min: 63.7, max: 331.55 }. */
export function parsePriceRange(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { min: null, max: null };
  const parts = s.split(/\s+-\s+|\s+to\s+/i).map(parseCompact);
  if (!parts.length || parts.some((p) => p == null)) return { min: null, max: null };
  const lo = Math.min(...parts);
  const hi = Math.max(...parts);
  return { min: lo, max: hi };
}

/** "Last 30 Days (11/01 ~ 11/30)" -> "last_30d". Anything unrecognised is slugged, never dropped. */
export function windowKey(raw) {
  const s = String(raw ?? '').trim();
  const m = /last\s+(\d+)\s+days?/i.exec(s);
  if (m) return `last_${m[1]}d`;
  const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return slug || 'unknown';
}

/** The id query parameter of a Kalodata product or creator link, or null. */
export function idFromLink(link) {
  try {
    const id = new URL(String(link).trim()).searchParams.get('id');
    return id && /^\d{5,30}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const textOrNull = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

function shared(row, entityType, sourceDate) {
  const url = textOrNull(row.kalodata_link);
  const id = idFromLink(url);
  const rank = Number.parseInt(String(row.rank ?? '').trim(), 10);
  if (!url || !id) throw new Error(`${entityType} rank ${row.rank}: no usable id in link "${row.kalodata_link}"`);
  if (!Number.isInteger(rank) || rank < 1) throw new Error(`${entityType}: bad rank "${row.rank}"`);
  const windowText = textOrNull(row.date_window);
  return {
    entity_type: entityType,
    source_date: sourceDate,
    window_key: windowKey(windowText),
    window_text: windowText,
    rank,
    kalodata_id: id,
    kalodata_url: url,
    category: textOrNull(row.category),
  };
}

/** The three columns both entity types share: revenue and units, each as text plus number. */
function sales(row) {
  return {
    revenue_text: textOrNull(row.revenue), revenue: parseCompact(row.revenue),
    units_text: textOrNull(row.units_sold), units_sold: parseCompact(row.units_sold),
  };
}

/** One products CSV row -> one kalodata_cache row (without fetched_at, set by the database). */
export function productRow(row, sourceDate) {
  const out = shared(row, 'product', sourceDate);
  const price = parsePriceRange(row.price);
  const growth = parsePercent(row.revenue_growth_rate);
  const commission = parsePercent(row.commission_rate);
  const followers = textOrNull(row.followers);
  return {
    ...out,
    product_id: out.kalodata_id,
    name: textOrNull(row.product_name),
    handle: null,
    price_text: textOrNull(row.price), price_min: price.min, price_max: price.max,
    ...sales(row),
    growth_text: textOrNull(row.revenue_growth_rate), growth: growth.value, growth_capped: growth.capped,
    commission_text: textOrNull(row.commission_rate), commission_rate: commission.value,
    followers_text: followers, followers: parseCompact(followers),
    follower_change_text: null, follower_change: null,
  };
}

/** One creators CSV row -> one kalodata_cache row. */
export function creatorRow(row, sourceDate) {
  const out = shared(row, 'creator', sourceDate);
  const handle = textOrNull(String(row.creator_handle ?? '').replace(/^@/, ''));
  const price = parsePriceRange(row.price);
  const commission = parsePercent(row.commission_rate);
  return {
    ...out,
    product_id: null,
    name: textOrNull(row.creator_name),
    handle,
    price_text: textOrNull(row.price), price_min: price.min, price_max: price.max,
    ...sales(row),
    growth_text: null, growth: null, growth_capped: false,
    commission_text: textOrNull(row.commission_rate), commission_rate: commission.value,
    followers_text: textOrNull(row.followers), followers: parseCompact(row.followers),
    follower_change_text: textOrNull(row.growth_follower_change),
    follower_change: parseCompact(row.growth_follower_change),
  };
}

/** Rows for one entity type; a row that cannot be parsed fails the whole file rather than half-loading it. */
export function parseProducts(csvText, sourceDate) {
  return parseCsv(csvText).map((r) => productRow(r, sourceDate));
}
export function parseCreators(csvText, sourceDate) {
  return parseCsv(csvText).map((r) => creatorRow(r, sourceDate));
}

const FILE_RE = /^(\d{4}-\d{2}-\d{2})-(products|creators)(-7d)?\.csv$/;

/** The window each file suffix stands for: no suffix is the 30 day file. */
export const WINDOW_BY_SUFFIX = { '': 'last_30d', '-7d': 'last_7d' };

/**
 * Every date that has files, oldest first. Each entry has the 30 day pair
 * (products, creators) and, when present, the 7 day pair (products7d, creators7d).
 * Keys are only set for files that exist.
 */
export function fileSets(fileNames) {
  const byDate = new Map();
  for (const f of fileNames) {
    const m = FILE_RE.exec(f);
    if (!m) continue;
    const e = byDate.get(m[1]) ?? {};
    e[m[2] + (m[3] ? '7d' : '')] = f;
    byDate.set(m[1], e);
  }
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, e]) => ({ date, ...e }));
}

/**
 * The newest date for which both 30 day files exist. A date with only one of the
 * two is skipped (a half-written morning), not loaded. The 7 day pair rides along
 * only when both of its files exist. Returns null when there is none.
 */
export function newestPair(fileNames) {
  const complete = fileSets(fileNames).filter((e) => e.products && e.creators);
  if (!complete.length) return null;
  return pairOf(complete[complete.length - 1]);
}

/** The set for one date, same shape as newestPair, or null when its 30 day pair is incomplete. */
export function pairFor(fileNames, date) {
  const e = fileSets(fileNames).find((x) => x.date === date);
  return e && e.products && e.creators ? pairOf(e) : null;
}

function pairOf(e) {
  const out = { date: e.date, products: e.products, creators: e.creators };
  if (e.products7d && e.creators7d) { out.products7d = e.products7d; out.creators7d = e.creators7d; }
  return out;
}

/**
 * A "(file, expected window)" check: every row in a 7d file must say Last 7 Days
 * and every row in a plain file Last 30 Days, so a mis-named export fails loudly
 * instead of landing under the wrong window.
 */
export function assertWindow(rows, expected, fileName) {
  const bad = rows.find((r) => r.window_key !== expected);
  if (bad) throw new Error(`${fileName}: expected window ${expected}, row rank ${bad.rank} says ${bad.window_key} (${bad.window_text})`);
}
