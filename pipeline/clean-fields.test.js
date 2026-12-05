import test from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, cleanPrice, lowerOnDisagreement, priceRaises } from "./clean-fields.js";
import { mergeCandidates, dropBlanks } from "./product-merge.js";

test("cleanTitle decodes entities once, collapses whitespace, trims", () => {
  assert.equal(cleanTitle("Gua Sha &amp; Body"), "Gua Sha & Body");
  assert.equal(cleanTitle("TMNT &gt;     Classic  Retro"), "TMNT > Classic Retro");
  assert.equal(cleanTitle("Flowstate&Trade; 40Oz"), "Flowstate\u2122 40Oz");
  assert.equal(cleanTitle("  Men &#39;s \n Tee  "), "Men 's Tee");
  assert.equal(cleanTitle("&amp;lt;"), "&lt;"); // no double decode
  assert.equal(cleanTitle(null), null);
});

test("cleanPrice drops non-positive, non-numeric and over 2000", () => {
  assert.equal(cleanPrice(17.42), 17.42);
  assert.equal(cleanPrice("25.99"), 25.99);
  assert.equal(cleanPrice(2000), 2000);
  assert.equal(cleanPrice(9878.7), null);
  assert.equal(cleanPrice(0), null);
  assert.equal(cleanPrice(-1), null);
  assert.equal(cleanPrice("abc"), null);
  assert.equal(cleanPrice(null), null);
});

test("lowerOnDisagreement uses the lower reading only when more than 3x apart", () => {
  assert.equal(lowerOnDisagreement(59, 14.98), 14.98);
  assert.equal(lowerOnDisagreement(30, 14.98), 30);
  assert.equal(lowerOnDisagreement(9878.7, 17.42), 17.42);
  assert.equal(lowerOnDisagreement(null, 17.42), 17.42);
  assert.equal(lowerOnDisagreement(5000, 4000), null);
});

test("ingest: a corrupt price never overwrites a stored one, titles arrive clean", () => {
  const [row] = mergeCandidates([
    { product_id: "1", title: "A &amp; B  ", sale_price: 9878.7, niche_slug: "x", niche_label: "X" },
  ]);
  assert.equal(row.title, "A & B");
  assert.equal("sale_price" in row, false);
  const merged = mergeCandidates([
    { product_id: "2", title: "t t", sale_price: 12.5 },
    { product_id: "2", title: "t t", sale_price: 55000 },
  ]);
  assert.equal(merged[0].sale_price, 12.5);
  assert.equal(dropBlanks({ sale_price: 3000, original_price: 25, title: " x y " }).original_price, 25);
});

test("priceRaises keeps usable snapshot prices only and sets a one-third threshold", () => {
  const r = priceRaises([
    { product_id: 1, sale_price: 12.63 },
    { product_id: 2, sale_price: 0.49 },     // under $1: glitchy, never used
    { product_id: 3, sale_price: 9878.7 },   // over 2000: junk
    { product_id: 4, sale_price: null },
    { product_id: 5, sale_price: "8.26" },
    { product_id: 6, sale_price: 1 },
  ]);
  assert.deepEqual(r.map((x) => x.product_id), ["1", "5", "6"]);
  assert.equal(r[0].sale_price, 12.63);
  assert.ok(Math.abs(r[0].threshold - 4.21) < 1e-9);
  assert.equal(r[1].sale_price, 8.26);
});
