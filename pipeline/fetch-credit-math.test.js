/**
 * The credit plan, from the real config and the real scheduler.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { steadyState, simulate, fixedLines, DEFAULT_INPUTS, formatCreditMath, syntheticUniverse } from "./fetch-credit-math.js";
import { BOOTSTRAP_DAYS, TIER_CALL_CAP } from "./fetch-config.js";

test("a 54,860-product universe with 16,496 served plans to about 6,600 credits a day", () => {
  const s = steadyState(DEFAULT_INPUTS);
  assert.equal(s.counts.T1, 1000);
  assert.equal(s.counts.T2, 2000);
  assert.equal(s.counts.T3, 12000 + DEFAULT_INPUTS.servedOutsideTop15k, "T3 is 12,000 plus the served products outside the top 15,000");
  assert.equal(s.counts.T1 + s.counts.T2 + s.counts.T3 + s.counts.T4, DEFAULT_INPUTS.eligible);
  assert.ok(s.total >= 6000 && s.total <= 7200, `total ${s.total}`);
  assert.ok(Math.abs(s.total - 6600) < 150, `total ${s.total} is not about 6,600`);
});

test("the universe really has 16,496 served products", () => {
  const u = syntheticUniverse(DEFAULT_INPUTS);
  assert.equal(u.filter((c) => c.served).length, DEFAULT_INPUTS.served);
});

test("the fixed lines are the Option A numbers", () => {
  assert.deepEqual(fixedLines(), {
    phase1: 150, phase2: 126, nullSold: 150, phase4: 100, videoRecency: 450, retryReserve: 200,
  });
});

test("bootstrap: every served product is re-read within the planning figure, inside the daily cap", () => {
  const days = BOOTSTRAP_DAYS + 1;
  const sim = simulate(DEFAULT_INPUTS, days);
  for (const r of sim) assert.ok(r.tierCalls <= TIER_CALL_CAP);
  assert.equal(sim[0].T1, 1000);
  assert.ok(sim[0].catchup > 2500, "day 0 is mostly catch-up");
  const cleared = sim.findIndex((r) => r.staleServedAfter === 0);
  assert.ok(cleared >= 0 && cleared < BOOTSTRAP_DAYS, `cleared on day ${cleared}`);
});

test("the report prints every line the plan is made of", () => {
  const text = formatCreditMath(DEFAULT_INPUTS);
  for (const word of ["T1", "T2", "T3", "T4", "phase 1", "phase 2", "no-count", "phase 4", "video recency", "retry reserve", "TOTAL", "Bootstrap"]) {
    assert.ok(text.includes(word), word);
  }
});
