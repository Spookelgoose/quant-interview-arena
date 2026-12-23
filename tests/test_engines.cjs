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
  assert.throws(() => E.parseNumericAnswer(""));
  assert.throws(() => E.parseNumericAnswer("1/0"));
  assert.throws(() => E.parseNumericAnswer("NaN"));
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
testAllSixDrillTopics();
testMarketMakingFullLifecycleAllScenarios();
testSprintPenaltyScoring();
testStaticOfflineIntegrity();
console.log("[PASS] All 6 Quant Interview Arena engine & static integrity tests passed!");
