"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const E = require("../docs/engines.js");

function testExactDieRerollDP() {
  assert(Math.abs(E.exactDieRerollEV(6, 2, 0).ev - 4.25) < 1e-6, "6-sided 2 rolls must be 4.25");
  assert(Math.abs(E.exactDieRerollEV(6, 3, 0).ev - 28 / 6) < 1e-6, "6-sided 3 rolls must be 28/6");
  assert(Math.abs(E.exactDieRerollEV(6, 2, 0.5).ev - 4.0) < 1e-6, "6-sided 2 rolls ($0.50 cost) must be 4.0");
}

function testParseNumericAnswer() {
  assert(Math.abs(E.parseNumericAnswer("17/4") - 4.25) < 1e-6);
  assert(Math.abs(E.parseNumericAnswer("-12.5") - (-12.5)) < 1e-6);
  // Audit Regression C1: percentages divide by 100 and currency signs strip cleanly
  assert(Math.abs(E.parseNumericAnswer("50%") - 0.5) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("66.67%") - 0.6667) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("1/2%") - 0.005) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("$15") - 15) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("-$10.50") - (-10.5)) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("+$15") - 15) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("$-10.50") - (-10.5)) < 1e-9);
  assert(Math.abs(E.parseNumericAnswer("1,250.25") - 1250.25) < 1e-9);
  assert.throws(() => E.parseNumericAnswer(""));
  assert.throws(() => E.parseNumericAnswer("%"));
  assert.throws(() => E.parseNumericAnswer("$"));
  assert.throws(() => E.parseNumericAnswer("1/0"));
  assert.throws(() => E.parseNumericAnswer("NaN"));
}

function testVolumeWeightedEdgeAndRoundingAndBounds() {
  // Audit Regression H2: Realized PnL === total_units * avg_fill_edge across variable sizes
  const sess = E.createMMSession("dice_sum", "noisy_retail", 123);
  const sizes = [1, 5, 2, 4, 1, 5, 3, 2];
  for (let r = 0; r < 8; r++) {
    const fair = E.computeBayesianFair(sess);
    E.submitMMQuote(sess, fair - 0.5, fair + 0.5, sizes[r]);
  }
  const st = sess.settlement;
  if (st.total_units > 0) {
    assert(
      Math.abs(st.realized_pnl - st.total_units * st.avg_fill_edge) < 0.02,
      `Volume-weighted edge mismatch: pnl=${st.realized_pnl}, units=${st.total_units}, edge=${st.avg_fill_edge}`
    );
  }

  // Audit Regression M4: noisy_asset Bayesian fair is always clamped to [30, 110]
  const ns = E.createMMSession("noisy_asset", "balanced", 99);
  ns.hidden_items = [250.0, 260.0, 270.0];
  ns.revealed_count = 3;
  assert.strictEqual(E.computeBayesianFair(ns), 110);
  ns.hidden_items = [-100.0, -120.0, -90.0];
  assert.strictEqual(E.computeBayesianFair(ns), 30);

  // Audit Regression M5: bid/ask rounded to 2 decimals BEFORE validating bid < ask and spread <= max_spread
  const rs = E.createMMSession("dice_sum", "balanced", 7);
  assert.throws(() => E.submitMMQuote(rs, 14.001, 14.004, 1), /Bid must be strictly less than Ask/);
  assert.throws(() => E.submitMMQuote(rs, 12.494, 15.506, 1), /exceeds desk max spread/);

  // Audit Regression H3: Informed Shark dynamically conditions on union of public reveals + private clues
  // and NEVER sells below guaranteed minimum!
  const ds = E.createMMSession("dice_sum", "informed_shark", 55);
  ds.hidden_items = [6, 6, 5, 6]; // true = 23
  ds.true_value = 23;
  ds.revealed_count = 2; // public reveals {0,1} + private {2,3} => all 4 dice known!
  const shark = E.computeSharkConditionalState(ds);
  assert.strictEqual(shark.fair, 23);
  assert.strictEqual(shark.minVal, 23);
  assert.strictEqual(shark.maxVal, 23);

  const cs = E.createMMSession("coin_etf", "informed_shark", 77);
  cs.hidden_items = [1, 1, 1, 0, 0];
  cs.true_value = 30;
  cs.p_true = 0.5;
  cs.revealed_count = 3; // 3 heads revealed -> guaranteed min = $30, conditional fair = (3 + 2*0.5)*10 = 40
  const sharkCoin = E.computeSharkConditionalState(cs);
  assert.strictEqual(sharkCoin.minVal, 30);
  assert.strictEqual(sharkCoin.fair, 40);
  // If we bid $29.00 (below guaranteed $30 minimum!), Shark MUST NEVER hit our bid (SELL_BID)!
  const rec = E.submitMMQuote(cs, 29.0, 35.0, 2);
  assert.notStrictEqual(rec.action, "SELL_BID", "Shark must never sell below guaranteed minimum!");
}

function testAllSixDrillTopics() {
  const keys = Object.keys(E.TOPICS).filter((k) => k !== "mixed");
  assert.strictEqual(keys.length, 6);
  keys.forEach((topic, idx) => {
    const prob = E.generateDrill(topic, 100 + idx);
    const ok = E.checkDrillAnswer(prob, String(prob.expected));
    assert.strictEqual(ok.is_correct, true, `Exact answer must pass for ${topic}`);
    const bad = E.checkDrillAnswer(prob, String(prob.expected + 50));
    assert.strictEqual(bad.is_correct, false, `Far-off answer must fail for ${topic}`);
  });
}

function testMarketMakingFullLifecycleAllScenarios() {
  for (const scen of Object.keys(E.SCENARIOS)) {
    const sess = E.createMMSession(scen, "informed_shark", 42);
    assert.throws(() => E.submitMMQuote(sess, 20, 10, 2)); // crossed
    assert.throws(() => E.submitMMQuote(sess, sess.prior_mid - 10, sess.prior_mid + 10, 2)); // spread > max
    for (let r = 1; r <= 8; r++) {
      const fair = E.computeBayesianFair(sess);
      const half = sess.max_spread / 2;
      const rec = E.submitMMQuote(sess, fair - half, fair + half, 2);
      if (r === 2 || r === 4 || r === 6) assert(rec.new_clue, `Clue expected on round ${r}`);
    }
    assert.strictEqual(sess.finished, true);
    assert.strictEqual(sess.revealed_clues.length, 3);
    const expectedPnl = Number((sess.cash + sess.inventory * sess.true_value).toFixed(2));
    assert(Math.abs(sess.settlement.realized_pnl - expectedPnl) < 1e-6);
    assert(sess.settlement.desk_score >= 0 && sess.settlement.desk_score <= 100);
  }
}

function testSprintPenaltyScoring() {
  const sp = E.generateSprint("quick_10", true, 7);
  const res = E.gradeSprint(
    sp,
    [
      { index: 0, answer: String(sp.questions[0].expected) },
      { index: 1, answer: String(sp.questions[1].expected) },
      { index: 2, answer: "999999" },
    ],
    12.0
  );
  assert.strictEqual(res.correct, 2);
  assert.strictEqual(res.wrong, 1);
  assert.strictEqual(res.net_score, 1);
  assert.strictEqual(res.missed.length, 1);
}

function testStaticOfflineIntegrity() {
  const html = fs.readFileSync(path.join(__dirname, "..", "docs", "index.html"), "utf8");
  assert(!/(?:src|href)\s*=\s*["']https?:\/\/(?!github\.com\/Spookelgoose)/i.test(html), "No external CDN scripts/styles allowed");
}

testExactDieRerollDP();
testParseNumericAnswer();
testVolumeWeightedEdgeAndRoundingAndBounds();
testAllSixDrillTopics();
testMarketMakingFullLifecycleAllScenarios();
testSprintPenaltyScoring();
testStaticOfflineIntegrity();
console.log("[PASS] All 7 Quant Interview Arena engine & static integrity tests passed!");
