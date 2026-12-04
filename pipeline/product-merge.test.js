import test from "node:test";
import assert from "node:assert/strict";
import {
  isBlank, dropBlanks, mergeCandidates, planProductRows, groupBySignature,
  loadExistingProducts, upsertProductRows, splitRotation, soldCountFills, soldCountRaises,
} from "./product-merge.js";

const stored = (over = {}) => ({
  product_id: "p1",
  title: "Real Vitamin C Serum 30ml",
  niche_slug: "beauty-skincare",
  niche_label: "Beauty & Skincare",
  image_url: "https://img/real.jpg",
  product_url: "https://www.tiktok.com/shop/pdp/p1",
  ...over,
});
const existing = (...rows) => new Map(rows.map((r) => [r.product_id, r]));

test("isBlank: null, undefined, empty, whitespace, NaN are blank; 0 and false are values", () => {
  for (const v of [null, undefined, "", "  ", NaN, Infinity]) assert.equal(isBlank(v), true);
  for (const v of [0, false, "a", 3.5]) assert.equal(isBlank(v), false);
});

test("dropBlanks keeps zeros", () => {
  assert.deepEqual(dropBlanks({ a: null, b: 0, c: "", d: "x" }), { b: 0, d: "x" });
});

test("A7: a later null never replaces an earlier real value in the same run", () => {
  const out = mergeCandidates([
    { product_id: "p1", sold_count: 5000, sale_price: 9.99, rating: 4.7, title: "T", niche_slug: "a", niche_label: "A" },
    { product_id: "p1", sold_count: null, sale_price: undefined, rating: null, title: "T", niche_slug: "a", niche_label: "A" },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].sold_count, 5000);
  assert.equal(out[0].sale_price, 9.99);
  assert.equal(out[0].rating, 4.7);
});

test("a later real value still replaces an earlier real value (fresher data)", () => {
  const out = mergeCandidates([
    { product_id: "p1", sold_count: 5000 },
    { product_id: "p1", sold_count: 5200 },
  ]);
  assert.equal(out[0].sold_count, 5200);
});

test("A8: the first niche seen wins inside a run, so a cross-niche product does not flip", () => {
  const out = mergeCandidates([
    { product_id: "p1", niche_slug: "beauty-skincare", niche_label: "Beauty & Skincare" },
    { product_id: "p1", niche_slug: "haircare", niche_label: "Haircare" },
  ]);
  assert.equal(out[0].niche_slug, "beauty-skincare");
  assert.equal(out[0].niche_label, "Beauty & Skincare");
});

test("a stored niche is never changed, in either phase", () => {
  for (const source of ["video", "shop"]) {
    const plan = planProductRows(
      [{ product_id: "p1", title: "T", niche_slug: "haircare", niche_label: "Haircare" }],
      existing(stored()),
      source,
    );
    assert.equal(plan.rows[0].niche_slug, "beauty-skincare");
    assert.equal(plan.rows[0].niche_label, "Beauty & Skincare");
    assert.equal(plan.protectedNiche, 1);
  }
});

test("A8: Phase 1 never replaces a stored real title or image with a video label or cover", () => {
  const plan = planProductRows(
    [{ product_id: "p1", title: "tiktok made me buy it serum", niche_slug: "beauty-skincare", niche_label: "Beauty & Skincare",
       image_url: "https://img/video-cover.jpg", product_url: "https://www.tiktok.com/shop/pdp/p1?x=1" }],
    existing(stored()),
    "video",
  );
  const row = plan.rows[0];
  assert.equal(row.title, "Real Vitamin C Serum 30ml");
  assert.equal(row.image_url, undefined, "no image_url key, so the stored one stays");
  assert.equal(row.product_url, undefined);
  assert.equal(plan.protectedProvisional, 1, "counted once per product");
});

test("Phase 1 still supplies a title and image for a product with none stored, and for a new product", () => {
  const gap = planProductRows(
    [{ product_id: "p1", title: "label", niche_slug: "a", niche_label: "A", image_url: "https://img/cover.jpg" }],
    existing(stored({ image_url: null })),
    "video",
  );
  assert.equal(gap.rows[0].image_url, "https://img/cover.jpg");
  const fresh = planProductRows(
    [{ product_id: "new", title: "label", niche_slug: "a", niche_label: "A", image_url: "https://img/cover.jpg" }],
    new Map(),
    "video",
  );
  assert.equal(fresh.rows[0].title, "label");
  assert.equal(fresh.rows[0].image_url, "https://img/cover.jpg");
});

test("Phase 2 (a real shop title) may replace a stored title", () => {
  const plan = planProductRows(
    [{ product_id: "p1", title: "Vitamin C Serum 30ml Brightening", niche_slug: "beauty-skincare", niche_label: "Beauty & Skincare" }],
    existing(stored({ title: "label from a video" })),
    "shop",
  );
  assert.equal(plan.rows[0].title, "Vitamin C Serum 30ml Brightening");
});

test("A7: Phase 2 blanks are not written; the row has no key for them", () => {
  const plan = planProductRows(
    [{ product_id: "p1", title: "T", niche_slug: "a", niche_label: "A", sold_count: null, sale_price: 12, rating: null, review_count: undefined }],
    existing(stored()),
    "shop",
  );
  const row = plan.rows[0];
  assert.equal("sold_count" in row, false);
  assert.equal("rating" in row, false);
  assert.equal("review_count" in row, false);
  assert.equal(row.sale_price, 12);
});

test("NOT NULL columns travel with an existing product's row so the upsert is valid", () => {
  const plan = planProductRows([{ product_id: "p1", sale_price: 12 }], existing(stored()), "shop");
  assert.equal(plan.rows[0].title, "Real Vitamin C Serum 30ml");
  assert.equal(plan.rows[0].niche_slug, "beauty-skincare");
  assert.equal(plan.rows[0].niche_label, "Beauty & Skincare");
});

test("a NEW product with no title or niche cannot be inserted: skipped and counted, not a failed batch", () => {
  const plan = planProductRows(
    [{ product_id: "n1", niche_slug: "a", niche_label: "A" }, { product_id: "n2", title: "T", niche_slug: "a", niche_label: "A" }],
    new Map(),
    "video",
  );
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0].product_id, "n2");
  assert.equal(plan.skippedNoRequired, 1);
});

test("rows with different column sets go in separate batches (no NULL fill)", () => {
  const groups = groupBySignature([
    { product_id: "a", title: "t", sold_count: 1 },
    { product_id: "b", title: "t" },
    { product_id: "c", sold_count: 2, title: "t" },
  ]);
  assert.equal(groups.length, 2);
  for (const g of groups) {
    const sig = new Set(g.map((r) => Object.keys(r).sort().join(",")));
    assert.equal(sig.size, 1);
  }
});

test("upsertProductRows sends one upsert per column set and counts failures", async () => {
  const sent = [];
  const client = {
    from(t) {
      assert.equal(t, "products");
      return { upsert(chunk, opts) {
        sent.push({ keys: Object.keys(chunk[0]).sort().join(","), n: chunk.length, opts });
        return Promise.resolve({ error: chunk[0].product_id === "bad" ? { message: "boom" } : null });
      } };
    },
  };
  const r = await upsertProductRows(client, [
    { product_id: "a", title: "t" }, { product_id: "b", title: "t" },
    { product_id: "bad", title: "t", sold_count: 1 },
  ]);
  assert.deepEqual(r, { written: 2, failedBatches: 1 });
  assert.equal(sent.length, 2);
  assert.ok(sent.every((s) => s.opts.onConflict === "product_id" && s.opts.ignoreDuplicates === false));
});

test("loadExistingProducts throws on a failed read instead of returning a partial map", async () => {
  const client = (err) => ({ from() { return { select() { return { in() { return Promise.resolve({ data: err ? null : [stored()], error: err }); } }; } }; } });
  const ok = await loadExistingProducts(client(null), ["p1"]);
  assert.equal(ok.get("p1").title, "Real Vitamin C Serum 30ml");
  await assert.rejects(() => loadExistingProducts(client({ message: "down" }), ["p1"]), /down/);
});

// ---- Phase 3 eligibility of video-found products ---------------------------

test("splitRotation: default reserves 500 of the 4,500 rotation slots, total unchanged", () => {
  const r = splitRotation({ hardCap: null, rotationLimit: 4500, limitRaw: undefined });
  assert.equal(r.nullLimit, 500);
  assert.equal(r.nullLimit + r.rotationLimit, 4500);
});

test("splitRotation: can never exceed the rotation budget, whatever the config says", () => {
  for (const raw of ["0", "10", "500", "999999", "-5", "abc", "", undefined]) {
    for (const rot of [0, 30, 4500]) {
      const r = splitRotation({ hardCap: null, rotationLimit: rot, limitRaw: raw });
      assert.ok(r.nullLimit >= 0 && r.rotationLimit >= 0);
      assert.ok(r.nullLimit + r.rotationLimit <= rot, `${raw} ${rot}`);
    }
  }
});

test("splitRotation: 0 turns the tier off; a scoped 40-credit run keeps full-run proportions", () => {
  assert.deepEqual(splitRotation({ hardCap: null, rotationLimit: 4500, limitRaw: "0" }), { nullLimit: 0, rotationLimit: 4500 });
  const scoped = splitRotation({ hardCap: 40, rotationLimit: 30, limitRaw: undefined });
  assert.equal(scoped.nullLimit, 3);
  assert.equal(scoped.nullLimit + scoped.rotationLimit, 30);
});

test("soldCountFills: only video-found products with a positive reading are filled", () => {
  const fills = soldCountFills(
    [
      { product_id: "v1", sold_count: 1200, sale_price: 9.5 },
      { product_id: "v2", sold_count: 0, sale_price: 5 },
      { product_id: "v3", sold_count: null, sale_price: 5 },
      { product_id: "normal", sold_count: 900, sale_price: 5 },
      { product_id: "v4", sold_count: 40, sale_price: null },
    ],
    new Set(["v1", "v2", "v3", "v4"]),
  );
  assert.deepEqual(fills, [
    { product_id: "v1", sold_count: 1200, sale_price: 9.5 },
    { product_id: "v4", sold_count: 40, sale_price: null },
  ]);
});

test("soldCountRaises: every positive reading once, the highest wins, zero and junk are no reading", () => {
  const r = soldCountRaises([
    { product_id: "a", sold_count: 500, sale_price: 9.5 },
    { product_id: "a", sold_count: 700, sale_price: 0 },
    { product_id: "b", sold_count: 0 },
    { product_id: "c", sold_count: null },
    { product_id: "d", sold_count: "x" },
    { product_id: 5, sold_count: 12.9 },
  ]);
  assert.deepEqual(r, [
    { product_id: "a", sold_count: 700, sale_price: null },
    { product_id: "5", sold_count: 12, sale_price: null },
  ]);
});

test("soldCountRaises: a negative or lower reading can never be turned into a lowering write", () => {
  assert.deepEqual(soldCountRaises([{ product_id: "a", sold_count: -50 }]), []);
});
