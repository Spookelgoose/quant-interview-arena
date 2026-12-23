(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.QuantArenaEngines = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Deterministic PRNG (Mulberry32) so tests and seeded games are 100% reproducible
  function createRng(seed) {
    let a = (seed >>> 0) || (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    function next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function randInt(lo, hi) {
      return lo + Math.floor(next() * (hi - lo + 1));
    }
    function choice(arr) {
      return arr[Math.floor(next() * arr.length)];
    }
    function gauss(mu, sigma) {
      let u = 0, v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
      return mu + sigma * z;
    }
    function sampleWithoutReplacement(arr, k) {
      const copy = arr.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = copy[i]; copy[i] = copy[j]; copy[j] = tmp;
      }
      return copy.slice(0, k);
    }
    return { next, randInt, choice, gauss, sampleWithoutReplacement };
  }

  function gcd(a, b) {
    let x = Math.abs(Math.trunc(a));
    let y = Math.abs(Math.trunc(b));
    while (y !== 0) {
      const t = x % y; x = y; y = t;
    }
    return x || 1;
  }

  function fracStr(num, den) {
    if (den < 0) { num = -num; den = -den; }
    const g = gcd(num, den);
    const rn = num / g, rd = den / g;
    return rd === 1 ? String(rn) : `${rn}/${rd}`;
  }

  // =========================================================================
  // 1. TWO-SIDED MARKET-MAKING ARENA
  // =========================================================================
  const SCENARIOS = {
    dice_sum: {
      name: "Sum of 4 Secret Dice (Classic SIG)",
      description: "4 fair 6-sided dice are rolled in secret (range 4–24, prior fair = 14.0). One die is revealed after Rounds 2, 4, and 6.",
      min_val: 4, max_val: 24, max_spread: 3.0, step: 0.25, prior_mid: 14.0,
    },
    card_sum: {
      name: "4 Cards Without Replacement (1–10)",
      description: "4 distinct cards are drawn without replacement from {1..10} (range 10–34, prior fair = 22.0). One card is revealed after Rounds 2, 4, and 6.",
      min_val: 10, max_val: 34, max_spread: 4.0, step: 0.25, prior_mid: 22.0,
    },
    noisy_asset: {
      name: "Hidden Asset + Noisy Analyst Signals",
      description: "True asset value V ~ N(70, 12^2) clamped to [30, 110]. Noisy public signals y_i = V + eps (sigma=6) arrive after Rounds 2, 4, and 6.",
      min_val: 30, max_val: 110, max_spread: 8.0, step: 0.5, prior_mid: 70.0,
    },
    coin_etf: {
      name: "5 Secret Coin Flips ($10/Head, Hidden Regime)",
      description: "A secret coin is either Fair (p=0.5) or Biased (p=0.8) with 50/50 prior, flipped 5 times ($10 per Head, range $0–$50, prior fair = $32.50). One flip reveals after Rounds 2, 4, and 6.",
      min_val: 0, max_val: 50, max_spread: 6.0, step: 0.5, prior_mid: 32.5,
    },
  };

  const PERSONAS = {
    random: "Unknown Counterparty (Real Interview Mode)",
    balanced: "Balanced Institutional Flow (Mixed)",
    informed_shark: "Informed Shark (Toxic Flow — Knows Private Edge)",
    noisy_retail: "Noisy Retail Flow (Wide Dispersion, Lower Toxicity)",
  };

  function computeBayesianFair(sess) {
    if (sess.scenario === "dice_sum") {
      const rev = sess.hidden_items.slice(0, sess.revealed_count);
      const unrev = sess.hidden_items.length - sess.revealed_count;
      const sum = rev.reduce((a, b) => a + b, 0);
      return Number((sum + 3.5 * unrev).toFixed(3));
    }
    if (sess.scenario === "card_sum") {
      const rev = sess.hidden_items.slice(0, sess.revealed_count);
      const unrev = sess.hidden_items.length - sess.revealed_count;
      const remDeck = [];
      for (let c = 1; c <= 10; c++) if (!rev.includes(c)) remDeck.push(c);
      const remMean = remDeck.reduce((a, b) => a + b, 0) / remDeck.length;
      const sum = rev.reduce((a, b) => a + b, 0);
      return Number((sum + unrev * remMean).toFixed(3));
    }
    if (sess.scenario === "coin_etf") {
      const rev = sess.hidden_items.slice(0, sess.revealed_count); // 1 or 0
      const heads = rev.reduce((a, b) => a + b, 0);
      const tails = rev.length - heads;
      const unrev = sess.hidden_items.length - rev.length;
      const likeFair = Math.pow(0.5, heads) * Math.pow(0.5, tails);
      const likeBias = Math.pow(0.8, heads) * Math.pow(0.2, tails);
      const postBias = likeBias / (likeBias + likeFair);
      const pNext = postBias * 0.8 + (1 - postBias) * 0.5;
      return Number(((heads + unrev * pNext) * 10.0).toFixed(2));
    }
    // Normal-Normal conjugate update: prior N(70, 12^2), obs N(V, 6^2), clamped to [30, 110]
    const priorMu = 70.0;
    const priorPrec = 1.0 / 144.0;
    const obsPrec = 1.0 / 36.0;
    const obs = sess.hidden_items.slice(0, sess.revealed_count);
    const obsSum = obs.reduce((a, b) => a + b, 0);
    const postMu = (priorMu * priorPrec + obsSum * obsPrec) / (priorPrec + obs.length * obsPrec);
    return Number(Math.max(30.0, Math.min(110.0, postMu)).toFixed(2));
  }

  function computeSharkConditionalState(sess) {
    if (sess.scenario === "dice_sum") {
      const knownIdx = new Set([2, 3]);
      for (let i = 0; i < sess.revealed_count; i++) knownIdx.add(i);
      let knownSum = 0;
      for (const idx of knownIdx) knownSum += sess.hidden_items[idx];
      const unrev = sess.hidden_items.length - knownIdx.size;
      return {
        fair: Number((knownSum + 3.5 * unrev).toFixed(3)),
        minVal: knownSum + unrev * 1,
        maxVal: knownSum + unrev * 6,
      };
    }
    if (sess.scenario === "card_sum") {
      const knownIdx = new Set([2, 3]);
      for (let i = 0; i < sess.revealed_count; i++) knownIdx.add(i);
      const knownCards = [];
      for (const idx of knownIdx) knownCards.push(sess.hidden_items[idx]);
      const knownSum = knownCards.reduce((a, b) => a + b, 0);
      const remDeck = [];
      for (let c = 1; c <= 10; c++) if (!knownCards.includes(c)) remDeck.push(c);
      const unrev = sess.hidden_items.length - knownCards.length;
      const remMean = remDeck.length > 0 ? remDeck.reduce((a, b) => a + b, 0) / remDeck.length : 0;
      const minExtra = remDeck.slice(0, unrev).reduce((a, b) => a + b, 0);
      const maxExtra = remDeck.slice(remDeck.length - unrev).reduce((a, b) => a + b, 0);
      return {
        fair: Number((knownSum + unrev * remMean).toFixed(3)),
        minVal: knownSum + minExtra,
        maxVal: knownSum + maxExtra,
      };
    }
    if (sess.scenario === "coin_etf") {
      const rev = sess.hidden_items.slice(0, sess.revealed_count);
      const heads = rev.reduce((a, b) => a + b, 0);
      const unrev = sess.hidden_items.length - rev.length;
      const pTrue = typeof sess.p_true === "number" ? sess.p_true : (sess.private_signal >= 35 ? 0.8 : 0.5);
      return {
        fair: Number(((heads + unrev * pTrue) * 10.0).toFixed(2)),
        minVal: heads * 10.0,
        maxVal: (heads + unrev) * 10.0,
      };
    }
    // noisy_asset: Normal-Normal conjugate update with prior N(70,12^2), public y_i (sigma=6), and Shark private signal (sigma=1.5)
    const priorPrec = 1.0 / 144.0;
    const obsPrec = 1.0 / 36.0;
    const privPrec = 1.0 / 2.25;
    const obs = sess.hidden_items.slice(0, sess.revealed_count);
    const obsSum = obs.reduce((a, b) => a + b, 0);
    const num = 70.0 * priorPrec + obsSum * obsPrec + sess.private_signal * privPrec;
    const den = priorPrec + obs.length * obsPrec + privPrec;
    const fair = Math.max(30.0, Math.min(110.0, num / den));
    return { fair: Number(fair.toFixed(2)), minVal: 30.0, maxVal: 110.0 };
  }

  function createMMSession(scenario = "dice_sum", persona = "random", seed = null) {
    if (!SCENARIOS[scenario]) throw new Error(`Unknown scenario '${scenario}'`);
    if (!PERSONAS[persona]) throw new Error(`Unknown persona '${persona}'`);
    const rng = createRng(seed);
    const actualPersona = persona === "random"
      ? rng.choice(["balanced", "informed_shark", "noisy_retail"])
      : persona;

    let trueValue = 0;
    let privateSignal = 0;
    let hiddenItems = [];
    let pTrueCoin = null;

    if (scenario === "dice_sum") {
      hiddenItems = [1, 2, 3, 4].map(() => rng.randInt(1, 6));
      trueValue = hiddenItems.reduce((a, b) => a + b, 0);
      privateSignal = hiddenItems[2] + hiddenItems[3] + 7.0;
    } else if (scenario === "card_sum") {
      hiddenItems = rng.sampleWithoutReplacement([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4);
      trueValue = hiddenItems.reduce((a, b) => a + b, 0);
      const known = [hiddenItems[2], hiddenItems[3]];
      const rem = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((c) => !known.includes(c));
      privateSignal = known[0] + known[1] + 2.0 * (rem.reduce((a, b) => a + b, 0) / rem.length);
    } else if (scenario === "coin_etf") {
      pTrueCoin = rng.choice([0.5, 0.8]);
      hiddenItems = [1, 2, 3, 4, 5].map(() => (rng.next() < pTrueCoin ? 1 : 0));
      trueValue = hiddenItems.reduce((a, b) => a + b, 0) * 10.0;
      privateSignal = pTrueCoin === 0.8 ? 40.0 : 25.0; // Shark knows the true regime!
    } else {
      trueValue = Number(Math.max(30, Math.min(110, rng.gauss(70, 12))).toFixed(2));
      hiddenItems = [1, 2, 3].map(() => Number((trueValue + rng.gauss(0, 6)).toFixed(1)));
      privateSignal = Number(Math.max(30, Math.min(110, trueValue + rng.gauss(0, 1.5))).toFixed(2));
    }

    const meta = SCENARIOS[scenario];
    return {
      scenario,
      scenario_name: meta.name,
      scenario_description: meta.description,
      requested_persona: persona,
      actual_persona: actualPersona,
      total_rounds: 8,
      round_no: 1,
      max_spread: meta.max_spread,
      max_size: 5,
      min_val: meta.min_val,
      max_val: meta.max_val,
      step: meta.step,
      prior_mid: meta.prior_mid,
      true_value: trueValue,
      private_signal: privateSignal,
      p_true: pTrueCoin,
      hidden_items: hiddenItems,
      revealed_count: 0,
      revealed_clues: [],
      inventory: 0,
      cash: 0,
      max_abs_inv: 0,
      finished: false,
      history: [],
      _rng: rng,
    };
  }

  function buildMMSettlement(sess) {
    const realizedPnl = Number((sess.cash + sess.inventory * sess.true_value).toFixed(2));
    const trades = sess.history.filter((r) => r.action !== "PASS");
    const nTrades = trades.length;

    let skewChecks = 0, skewGood = 0;
    for (let i = 0; i < sess.history.length - 1; i++) {
      const prev = sess.history[i];
      const curr = sess.history[i + 1];
      if (!prev.new_clue && prev.action !== "PASS") {
        skewChecks++;
        const prevMid = 0.5 * (prev.bid + prev.ask);
        const currMid = 0.5 * (curr.bid + curr.ask);
        if (prev.action === "BUY_ASK" && currMid > prevMid) skewGood++;
        if (prev.action === "SELL_BID" && currMid < prevMid) skewGood++;
      }
    }

    let avgFillEdge = 0;
    let totalUnits = 0;
    if (nTrades > 0) {
      let weightedEdgeSum = 0;
      for (const r of trades) {
        const sz = r.trade_size || 0;
        totalUnits += sz;
        if (r.action === "BUY_ASK") weightedEdgeSum += (r.trade_price - sess.true_value) * sz;
        if (r.action === "SELL_BID") weightedEdgeSum += (sess.true_value - r.trade_price) * sz;
      }
      avgFillEdge = totalUnits > 0 ? Number((weightedEdgeSum / totalUnits).toFixed(4)) : 0;
    }

    const pnlScale = (sess.scenario === "noisy_asset" || sess.scenario === "coin_etf") ? 0.45 : 1.2;
    const pnlComp = Math.max(0, Math.min(45, 22.5 + realizedPnl * pnlScale));
    const invComp = Math.max(0, 25 - Math.max(0, sess.max_abs_inv - 4) * 3.0);
    const skewComp = skewChecks > 0 ? 20.0 * (skewGood / skewChecks) : 14.0;
    const actComp = nTrades >= 3 ? 10 : (nTrades >= 1 ? 6 : 2);
    const deskScore = Math.round(Math.max(0, Math.min(100, pnlComp + invComp + skewComp + actComp)));

    const grade = deskScore >= 85 ? "S (Strong Hire)"
      : deskScore >= 70 ? "A (Hire)"
      : deskScore >= 55 ? "B (Borderline)"
      : "C (Needs Skew Drill)";

    const feedback = [];
    if (realizedPnl > 0) {
      feedback.push(`Profitable market-making: settled at +$${realizedPnl.toFixed(2)} against true value ${sess.true_value.toFixed(2)}.`);
    } else {
      feedback.push(`Negative settlement PnL ($${realizedPnl.toFixed(2)}) vs true value ${sess.true_value.toFixed(2)} — review adverse selection and inventory drift.`);
    }
    if (skewChecks > 0) {
      const pct = (100 * skewGood) / skewChecks;
      if (pct >= 70) {
        feedback.push(`Strong order-flow skewing: shifted midpoint in the right direction on ${skewGood}/${skewChecks} flow updates.`);
      } else {
        feedback.push(`SIG Desk Tip: You only skewed right on ${skewGood}/${skewChecks} trades. When lifted on your Ask, immediately raise both Bid & Ask to defend against toxic flow and flatten short inventory.`);
      }
    }
    if (sess.max_abs_inv > 6) {
      feedback.push(`High peak inventory (|${sess.max_abs_inv}| units): reduce size or skew harder once |inventory| exceeds 4.`);
    } else {
      feedback.push(`Controlled inventory risk (peak |inv| = ${sess.max_abs_inv} units).`);
    }
    if (sess.actual_persona === "informed_shark") {
      feedback.push(`Counterparty Reveal: Informed Shark (private signal ≈ ${sess.private_signal.toFixed(2)}). Widen to max spread and chase flow whenever one side gets repeatedly hit.`);
    } else if (sess.actual_persona === "noisy_retail") {
      feedback.push("Counterparty Reveal: Noisy Retail flow — tighter markets centered on Bayesian fair value capture clean spread edge.");
    } else {
      feedback.push("Counterparty Reveal: Balanced Mixed flow — stay centered on Bayesian fair and lean lightly against inventory.");
    }

    return {
      true_value: sess.true_value,
      hidden_items: sess.scenario === "coin_etf"
        ? sess.hidden_items.map((x) => (x ? "H" : "T"))
        : sess.hidden_items,
      actual_persona: sess.actual_persona,
      actual_persona_label: PERSONAS[sess.actual_persona],
      private_signal: Number(sess.private_signal.toFixed(2)),
      realized_pnl: realizedPnl,
      final_inventory: sess.inventory,
      final_cash: Number(sess.cash.toFixed(2)),
      trades_count: nTrades,
      total_units: totalUnits,
      max_abs_inv: sess.max_abs_inv,
      avg_fill_edge: avgFillEdge,
      skew_good: skewGood,
      skew_checks: skewChecks,
      desk_score: deskScore,
      grade,
      feedback,
    };
  }

  function submitMMQuote(sess, bid, ask, size) {
    if (sess.finished) throw new Error("Match is already settled. Start a new match to play again.");
    if (!Number.isFinite(bid) || !Number.isFinite(ask)) throw new Error("Bid and Ask must be finite numbers.");
    bid = Number(bid.toFixed(2));
    ask = Number(ask.toFixed(2));
    if (bid >= ask) throw new Error("Bid must be strictly less than Ask (no crossed/locked quotes).");
    const spread = Number((ask - bid).toFixed(6));
    if (spread > sess.max_spread + 1e-9) {
      throw new Error(`Spread ${spread.toFixed(2)} exceeds desk max spread of ${sess.max_spread.toFixed(2)}. Tighten your market!`);
    }
    if (bid < sess.min_val - 5 || ask > sess.max_val + 5) {
      throw new Error(`Quotes must stay near contract bounds [${sess.min_val}, ${sess.max_val}].`);
    }
    if (!Number.isInteger(size) || size < 1 || size > sess.max_size) {
      throw new Error(`Size must be an integer between 1 and ${sess.max_size}.`);
    }

    const fairBefore = computeBayesianFair(sess);
    const rng = sess._rng;
    let cpVal = fairBefore;
    if (sess.actual_persona === "informed_shark") {
      const shark = computeSharkConditionalState(sess);
      const rawVal = rng.next() < 0.78
        ? (shark.fair + rng.gauss(0, 0.35))
        : (fairBefore + rng.gauss(0, sess.max_spread * 0.7));
      cpVal = Math.max(shark.minVal, Math.min(shark.maxVal, rawVal));
    } else if (sess.actual_persona === "noisy_retail") {
      cpVal = fairBefore + rng.gauss(0, sess.max_spread * 0.95);
    } else {
      cpVal = rng.next() < 0.35
        ? (0.55 * sess.true_value + 0.45 * fairBefore + rng.gauss(0, 0.8))
        : (fairBefore + rng.gauss(0, sess.max_spread * 0.75));
    }

    let action = "PASS", tradePrice = null, tradeSize = 0, note = "";
    if (cpVal > ask) {
      action = "BUY_ASK";
      tradePrice = Number(ask.toFixed(2));
      tradeSize = size;
      sess.inventory -= size;
      sess.cash += tradePrice * size;
      note = `Counterparty LIFTED your Ask: bought ${size} @ ${tradePrice.toFixed(2)} (you are now ${sess.inventory >= 0 ? "+" : ""}${sess.inventory}).`;
    } else if (cpVal < bid) {
      action = "SELL_BID";
      tradePrice = Number(bid.toFixed(2));
      tradeSize = size;
      sess.inventory += size;
      sess.cash -= tradePrice * size;
      note = `Counterparty HIT your Bid: sold ${size} @ ${tradePrice.toFixed(2)} (you are now ${sess.inventory >= 0 ? "+" : ""}${sess.inventory}).`;
    } else {
      note = "Counterparty PASSED (quote straddled their reservation price).";
    }

    sess.max_abs_inv = Math.max(sess.max_abs_inv, Math.abs(sess.inventory));

    let newClue = null;
    if ((sess.round_no === 2 || sess.round_no === 4 || sess.round_no === 6) && sess.revealed_count < 3) {
      const item = sess.hidden_items[sess.revealed_count];
      sess.revealed_count++;
      if (sess.scenario === "dice_sum") newClue = `Public Reveal #${sess.revealed_count}: Die #${sess.revealed_count} = ${item}`;
      else if (sess.scenario === "card_sum") newClue = `Public Reveal #${sess.revealed_count}: Card #${sess.revealed_count} = ${item}`;
      else if (sess.scenario === "coin_etf") newClue = `Public Reveal #${sess.revealed_count}: Flip #${sess.revealed_count} = ${item ? "HEADS ($10)" : "TAILS ($0)"}`;
      else newClue = `Public Analyst Signal #${sess.revealed_count}: y_${sess.revealed_count} = ${item.toFixed(1)} (noise σ=6)`;
      sess.revealed_clues.push(newClue);
    }

    const rec = {
      round_no: sess.round_no,
      bid: Number(bid.toFixed(2)),
      ask: Number(ask.toFixed(2)),
      size,
      fair_before: fairBefore,
      action,
      trade_price: tradePrice,
      trade_size: tradeSize,
      inventory_after: sess.inventory,
      cash_after: Number(sess.cash.toFixed(2)),
      note,
      new_clue: newClue,
    };
    sess.history.push(rec);

    if (sess.round_no >= sess.total_rounds) {
      sess.finished = true;
      sess.settlement = buildMMSettlement(sess);
    } else {
      sess.round_no++;
    }
    return rec;
  }

  // =========================================================================
  // 2. PARAMETRIC PROBABILITY & EV DRILLS (EXACT DP / RATIONAL SOLVERS)
  // =========================================================================
  const TOPICS = {
    mixed: "All SIG / Prop-Trading Topics (Mixed)",
    die_reroll: "Die-Reroll & Optimal Stopping (DP)",
    bayes_updating: "Bayesian Coin & Urn Updating",
    poker_ev: "Poker Pot-Odds, MDF & Bluff EV",
    kelly_sizing: "Kelly Criterion & Asymmetric Bets",
    order_stats: "Order Statistics & Waiting Times",
    glosten_milgrom: "Glosten-Milgrom Bid/Ask Quote Math",
  };

  function exactDieRerollEV(sides, maxRolls, rerollCost = 0) {
    const vals = new Array(maxRolls + 1).fill(0);
    vals[1] = (sides + 1) / 2.0;
    for (let k = 2; k <= maxRolls; k++) {
      const thresh = vals[k - 1] - rerollCost;
      let sum = 0;
      for (let f = 1; f <= sides; f++) sum += Math.max(f, thresh);
      vals[k] = sum / sides;
    }
    return { ev: vals[maxRolls], ladder: vals.slice(1) };
  }

  function parseNumericAnswer(raw) {
    let s = String(raw || "").trim().replace(/,/g, "");
    if (!s) throw new Error("Please enter a number or fraction (e.g. 4.25 or 17/4).");
    const isPct = s.endsWith("%");
    if (isPct) s = s.slice(0, -1).trim();
    s = s.replace(/^([+-]?)\s*\$\s*/, "$1").trim();
    if (!s) throw new Error("Please enter a valid number or fraction.");
    let val = NaN;
    if (s.includes("/")) {
      const parts = s.split("/");
      if (parts.length !== 2) throw new Error("Invalid fraction format. Use 'a/b' (e.g. 17/4).");
      const aStr = parts[0].trim();
      const bStr = parts[1].trim();
      if (!aStr || !bStr) throw new Error("Invalid fraction format. Use 'a/b' (e.g. 17/4).");
      const a = Number(aStr);
      const b = Number(bStr);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) {
        throw new Error("Invalid fraction — denominator cannot be zero.");
      }
      val = a / b;
    } else {
      val = Number(s);
    }
    if (!Number.isFinite(val)) throw new Error("Answer must be a finite number.");
    return isPct ? val / 100.0 : val;
  }

  function generateDrill(topic = "mixed", seed = null) {
    if (!TOPICS[topic]) throw new Error(`Unknown topic '${topic}'`);
    const rng = createRng(seed);
    const topicKeys = Object.keys(TOPICS).filter((k) => k !== "mixed");
    const chosen = topic === "mixed" ? rng.choice(topicKeys) : topic;

    if (chosen === "die_reroll") {
      const sides = rng.choice([4, 6, 8, 10]);
      const rolls = rng.choice([2, 3]);
      const cost = sides >= 6 ? rng.choice([0, 0, 0.5]) : 0;
      const { ev, ladder } = exactDieRerollEV(sides, rolls, cost);
      const steps = [`Base case (1 roll left): E[V_1] = (${sides} + 1) / 2 = ${ladder[0].toFixed(4)}.`];
      for (let i = 1; i < ladder.length; i++) {
        const thresh = ladder[i - 1] - cost;
        const keeps = [];
        for (let f = 1; f <= sides; f++) if (f > thresh) keeps.push(f);
        steps.push(`With ${i + 1} rolls left: keep faces > ${thresh.toFixed(4)} ([${keeps.join(", ")}]), re-roll the ${sides - keeps.length} lower face(s) for net continuation ${thresh.toFixed(4)} → E[V_${i + 1}] = ${ladder[i].toFixed(4)}.`);
      }
      return {
        topic: chosen, topic_label: TOPICS[chosen],
        title: `${sides}-Sided Die Optimal Stopping (${rolls} Rolls)`,
        prompt: `You roll a fair ${sides}-sided die (faces 1..${sides}). You may stop and collect the dollar value shown, or re-roll up to ${rolls} total rolls (forfeiting the previous face).${cost > 0 ? ` Each optional re-roll costs $${cost.toFixed(2)}.` : " Re-rolls are free."} What is the fair value (expected payoff in dollars) under optimal play?`,
        unit_hint: "Enter dollars as a decimal or fraction (e.g. 4.25 or 17/4). Tolerance ±0.02.",
        expected: ev, tolerance: 0.02, exact_display: `$${ev.toFixed(4)}`,
        derivation: steps,
        interview_pitch: "Solve optimal-stopping games backwards from the final roll: compute V_1 = (N+1)/2, set continuation threshold V_{k-1} - cost, and average max(face, threshold) across all N faces.",
      };
    }

    if (chosen === "bayes_updating") {
      const fairCoins = rng.choice([2, 3, 4, 5]);
      const biasedCoins = rng.choice([1, 2]);
      const isDouble = rng.choice([true, false]);
      const pNum = isDouble ? 1 : 3, pDen = isDouble ? 1 : 4;
      const flips = rng.choice([2, 3]);
      // Scale to common integer weights: biased weight = biasedCoins * pNum^flips * 2^flips, fair weight = fairCoins * pDen^flips
      const wBias = biasedCoins * Math.pow(pNum, flips) * Math.pow(2, flips);
      const wFair = fairCoins * Math.pow(pDen, flips);
      const wTot = wBias + wFair;
      const askNext = rng.choice([false, true]);
      const biasDesc = isDouble ? "double-headed (100% Heads)" : "biased (75% Heads)";
      if (!askNext) {
        const ev = wBias / wTot;
        return {
          topic: chosen, topic_label: TOPICS[chosen],
          title: "Bag-of-Coins Bayesian Update",
          prompt: `A bag contains ${fairCoins} fair coin(s) (50% Heads) and ${biasedCoins} ${biasDesc} coin(s). You draw 1 coin uniformly at random, flip it ${flips} times, and observe ALL ${flips} Heads. What is the posterior probability (0..1 or fraction) that you drew a biased coin?`,
          unit_hint: "Enter probability 0..1 or fraction (e.g. 4/7 or 0.571). Tolerance ±0.005.",
          expected: ev, tolerance: 0.005, exact_display: `${fracStr(wBias, wTot)} (${ev.toFixed(4)})`,
          derivation: [
            `Prior odds (Biased : Fair) = ${biasedCoins} : ${fairCoins}.`,
            `Likelihood ratio for ${flips} straight Heads = (${isDouble ? "1" : "3/4"} / (1/2))^${flips} = (${isDouble ? "2" : "3/2"})^${flips}.`,
            `Posterior P(Biased | ${flips}H) = ${fracStr(wBias, wTot)} ≈ ${ev.toFixed(4)}.`,
          ],
          interview_pitch: "Always use Bayes in odds form in live interviews — Posterior Odds = Prior Odds × Likelihood Ratio, then convert odds o to probability o / (1 + o).",
        };
      }
      // Next flip Heads = (wBias * pNum/pDen + wFair * 1/2) / wTot
      const nextNum = wBias * pNum * 2 + wFair * pDen;
      const nextDen = wTot * pDen * 2;
      const ev = nextNum / nextDen;
      return {
        topic: chosen, topic_label: TOPICS[chosen],
        title: "Bayesian Posterior Predictive (Next Flip)",
        prompt: `A bag contains ${fairCoins} fair coin(s) (50% Heads) and ${biasedCoins} ${biasDesc} coin(s). You draw 1 coin uniformly at random, flip it ${flips} times, and observe ALL ${flips} Heads. What is the probability (0..1 or fraction) that the NEXT flip of the same coin is also Heads?`,
        unit_hint: "Enter probability 0..1 or fraction (e.g. 5/7 or 0.714). Tolerance ±0.005.",
        expected: ev, tolerance: 0.005, exact_display: `${fracStr(nextNum, nextDen)} (${ev.toFixed(4)})`,
        derivation: [
          `Posterior P(Biased | Data) = ${fracStr(wBias, wTot)} ≈ ${(wBias / wTot).toFixed(4)}, P(Fair | Data) = ${fracStr(wFair, wTot)}.`,
          `Law of Total Probability: P(Next H) = P(Biased|Data) × ${isDouble ? "1" : "3/4"} + P(Fair|Data) × (1/2) = ${fracStr(nextNum, nextDen)} ≈ ${ev.toFixed(4)}.`,
        ],
        interview_pitch: "Compute posterior coin probabilities via odds ratio first, then take the weighted average of each coin's Heads probability.",
      };
    }

    if (chosen === "poker_ev") {
      if (rng.choice([true, false])) {
        const pot = rng.choice([60, 80, 100, 120, 150]);
        const bet = rng.choice([30, 40, 50, 60, 75, 100, 150]);
        const ev = pot / (pot + bet);
        return {
          topic: chosen, topic_label: TOPICS[chosen],
          title: "Poker River Minimum Defense Frequency (MDF)",
          prompt: `In a heads-up river spot (classic SIG game-theory question), the pot is $${pot} and your opponent bets $${bet} with a polarized range (nuts or pure bluffs). To keep their pure bluffs 0-EV (indifferent), what Minimum Defense Frequency (MDF, probability 0..1 or fraction) must you continue with?`,
          unit_hint: "Enter probability 0..1 or fraction (e.g. 2/3 or 0.667). Tolerance ±0.005.",
          expected: ev, tolerance: 0.005, exact_display: `${fracStr(pot, pot + bet)} (${(ev * 100).toFixed(2)}%)`,
          derivation: [
            `A pure bluff wins $${pot} when you fold (prob f) and loses $${bet} when you call (prob 1 - f).`,
            `Set bluff EV = 0: f × ${pot} - (1 - f) × ${bet} = 0 → fold frequency f = ${bet} / (${pot} + ${bet}).`,
            `MDF = 1 - f = Pot / (Pot + Bet) = ${fracStr(pot, pot + bet)} ≈ ${ev.toFixed(4)}.`,
          ],
          interview_pitch: "MDF = P / (P + B) prevents villain from auto-profiting with any two cards; villain's optimal bluff ratio in the betting range is B / (P + 2B).",
        };
      }
      const pot = rng.choice([100, 120, 160, 200]);
      const bet = rng.choice([40, 50, 80, 100]);
      const winPct = rng.choice([25, 30, 35, 40, 45]);
      const p = winPct / 100.0;
      const ev = p * (pot + bet) - (1 - p) * bet;
      return {
        topic: chosen, topic_label: TOPICS[chosen],
        title: "River Call Expected Value (Pot Odds)",
        prompt: `The pot before the river bet is $${pot}. Your opponent bets $${bet} (calling costs $${bet} to win $${pot + bet}). If your hand beats their range ${winPct}% of the time, what is the Expected Value (in dollars, positive or negative) of calling?`,
        unit_hint: "Enter dollars (e.g. 15 or -10.5). Tolerance ±0.05.",
        expected: ev, tolerance: 0.05, exact_display: `$${ev >= 0 ? "+" : ""}${ev.toFixed(2)}`,
        derivation: [
          `Win branch (${winPct}%): profit what is in the middle = $${pot} + $${bet} = $${pot + bet}.`,
          `Lose branch (${100 - winPct}%): lose your call = -$${bet}.`,
          `EV(Call) = ${p.toFixed(2)} × ${pot + bet} - ${(1 - p).toFixed(2)} × ${bet} = ${ev >= 0 ? "+" : ""}${ev.toFixed(2)}.`,
        ],
        interview_pitch: "Never double-count your own call: win payoff is (Pot + VillainBet), loss is VillainBet, giving breakeven equity = Bet / (Pot + 2×Bet).",
      };
    }

    if (chosen === "kelly_sizing") {
      const pPct = rng.choice([55, 60, 65, 40, 45]);
      const bPair = pPct >= 55 ? rng.choice([[1, 1], [3, 2], [2, 1]]) : rng.choice([[2, 1], [3, 1]]);
      const b = bPair[0] / bPair[1];
      const p = pPct / 100.0, q = 1 - p;
      const fStar = (b * p - q) / b;
      const num = bPair[0] * pPct - bPair[1] * (100 - pPct);
      const den = bPair[0] * 100;
      return {
        topic: chosen, topic_label: TOPICS[chosen],
        title: "Kelly Criterion Optimal Bet Fraction",
        prompt: `You are offered a repeated favorable bet with win probability p = ${pPct}% (loss q = ${100 - pPct}%). Winning pays +${b.toFixed(2)}× your wager; losing loses 1× your wager. What is the exact Kelly-optimal fraction f* (0..1 or fraction) maximizing long-run log wealth?`,
        unit_hint: "Enter fraction 0..1 (e.g. 0.20 or 1/5). Tolerance ±0.005.",
        expected: fStar, tolerance: 0.005, exact_display: `${fracStr(num, den)} (${(fStar * 100).toFixed(2)}%)`,
        derivation: [
          "Maximize g(f) = p ln(1 + bf) + q ln(1 - f) by setting dg/df = 0.",
          `Closed form: f* = (bp - q) / b = p - q/b = ${p.toFixed(2)} - (${q.toFixed(2)} / ${b.toFixed(2)}) = ${fracStr(num, den)} ≈ ${fStar.toFixed(4)}.`,
          `In practice, desks run Half-Kelly (${(fStar / 2).toFixed(4)}) to capture 75% of log growth with 50% of the volatility.`,
        ],
        interview_pitch: "Kelly equals Edge divided by Odds: f* = (bp - q)/b. Over-betting beyond 2f* yields negative compound growth even on a positive-EV bet.",
      };
    }

    if (chosen === "order_stats") {
      const mode = rng.choice(["max", "min", "geom"]);
      if (mode === "max" || mode === "min") {
        const k = rng.choice([2, 3, 4, 5]);
        const M = rng.choice([10, 12, 20, 30, 60, 100]);
        const num = mode === "max" ? k * M : M;
        const den = k + 1;
        const ev = num / den;
        const label = mode === "max" ? "MAXIMUM" : "MINIMUM";
        return {
          topic: chosen, topic_label: TOPICS[chosen],
          title: `Order Statistics: Expected ${mode === "max" ? "Maximum" : "Minimum"}`,
          prompt: `You draw ${k} independent numbers uniformly at random from the continuous interval [0, ${M}]. What is the expected value of the ${label} of these ${k} draws?`,
          unit_hint: "Enter decimal or fraction. Tolerance ±0.02.",
          expected: ev, tolerance: 0.02, exact_display: `${fracStr(num, den)} (${ev.toFixed(4)})`,
          derivation: [
            `By symmetry, ${k} i.i.d. Uniform(0, M) points divide [0, M] into ${k + 1} equal expected gaps of length M / (${k + 1}).`,
            `Therefore E[${label}] = ${mode === "max" ? `${k}/${k + 1}` : `1/${k + 1}`} × ${M} = ${fracStr(num, den)} ≈ ${ev.toFixed(4)}.`,
          ],
          interview_pitch: "Skip calculus in interviews: k uniform points split [0, M] into k+1 symmetric segments, so the j-th order statistic has expectation j/(k+1) × M.",
        };
      }
      const d = rng.choice([4, 5, 6, 8, 10, 12]);
      return {
        topic: chosen, topic_label: TOPICS[chosen],
        title: "Geometric Expected Waiting Time",
        prompt: `Independent trials each succeed with probability 1/${d}. What is the expected total number of trials until (and including) the FIRST success?`,
        unit_hint: "Enter a number (e.g. 6). Tolerance ±0.01.",
        expected: d, tolerance: 0.01, exact_display: `${d} trials`,
        derivation: [
          "State recursion: E = 1 + (1 - p)E → pE = 1 → E = 1/p.",
          `With p = 1/${d}, E = ${d} trials.`,
        ],
        interview_pitch: "One-step Markov state recursion solves waiting-time and streak puzzles in two lines without infinite series.",
      };
    }

    // Glosten-Milgrom
    const vLow = rng.choice([40, 50, 80, 90]);
    const gap = rng.choice([20, 30, 40]);
    const vHigh = vLow + gap;
    const alphaPct = rng.choice([20, 25, 30, 40, 50]);
    const alpha = alphaPct / 100.0;
    const isAsk = rng.choice([true, false]);
    const mid = (vLow + vHigh) / 2.0;
    const halfSpread = alpha * (gap / 2.0);
    const ans = isAsk ? (mid + halfSpread) : (mid - halfSpread);
    return {
      topic: "glosten_milgrom", topic_label: TOPICS.glosten_milgrom,
      title: `Glosten-Milgrom Zero-Profit ${isAsk ? "ASK" : "BID"} Quote`,
      prompt: `A stock's true value V is 50/50 to be $${vLow} or $${vHigh} (prior fair = $${mid.toFixed(2)}). A fraction α = ${alphaPct}% of traders are informed (buy iff V=$${vHigh}, sell iff V=$${vLow}); the rest are noise traders (50/50 buy/sell). What is the competitive market maker's exact break-even ${isAsk ? "ASK E[V | Buy]" : "BID E[V | Sell]"}?`,
      unit_hint: "Enter price in dollars (e.g. 63.5). Tolerance ±0.02.",
      expected: ans, tolerance: 0.02, exact_display: `$${ans.toFixed(2)}`,
      derivation: [
        `Prior mid = $${mid.toFixed(2)}; half-range = $${(gap / 2).toFixed(2)}.`,
        `Posterior P(V = $${vHigh} | ${isAsk ? "Buy" : "Sell"}) = (1 ${isAsk ? "+" : "-"} α) / 2 = ${((1 + (isAsk ? alpha : -alpha)) / 2).toFixed(4)}.`,
        `Zero-profit quote = $${mid.toFixed(2)} ${isAsk ? "+" : "-"} α × ${(gap / 2).toFixed(2)} = $${ans.toFixed(2)} (full spread = α × range = $${(alpha * gap).toFixed(2)}).`,
      ],
      interview_pitch: "Glosten-Milgrom proves spreads exist purely from asymmetric information: setting Ask = E[V|Buy] and Bid = E[V|Sell] lets noise-flow spread gains offset informed pick-offs.",
    };
  }

  function checkDrillAnswer(prob, rawAnswer) {
    const userVal = parseNumericAnswer(rawAnswer);
    const diff = Math.abs(userVal - prob.expected);
    return {
      is_correct: diff <= prob.tolerance,
      user_value: Number(userVal.toFixed(6)),
      expected: Number(prob.expected.toFixed(6)),
      abs_error: Number(diff.toFixed(6)),
      exact_display: prob.exact_display,
      derivation: prob.derivation,
      interview_pitch: prob.interview_pitch,
    };
  }

  // =========================================================================
  // 3. 80-IN-8 MENTAL-MATH SPRINT
  // =========================================================================
  const SPRINT_MODES = {
    quick_10: { label: "Warmup 10-in-1 (60s)", questions: 10, seconds: 60 },
    sprint_20: { label: "Focused 20-in-2 (120s)", questions: 20, seconds: 120 },
    optiver_80: { label: "Full Optiver / SIG 80-in-8 (480s)", questions: 80, seconds: 480 },
  };

  function generateSprint(mode = "sprint_20", penaltyMode = true, seed = null) {
    if (!SPRINT_MODES[mode]) throw new Error(`Unknown sprint mode '${mode}'`);
    const cfg = SPRINT_MODES[mode];
    const rng = createRng(seed);
    const questions = [];

    for (let i = 0; i < cfg.questions; i++) {
      const kind = rng.choice(["mul2", "addsub", "pct", "div", "frac_add", "square", "ev_mini"]);
      if (kind === "mul2") {
        const a = rng.randInt(12, 96), b = rng.randInt(6, 29);
        questions.push({ index: i, prompt: `${a} × ${b}`, expected: a * b, tolerance: 1e-6 });
      } else if (kind === "addsub") {
        const a = rng.randInt(140, 890), b = rng.randInt(45, 385);
        if (rng.next() < 0.5) questions.push({ index: i, prompt: `${a} + ${b}`, expected: a + b, tolerance: 1e-6 });
        else questions.push({ index: i, prompt: `${a} − ${b}`, expected: a - b, tolerance: 1e-6 });
      } else if (kind === "pct") {
        const pct = rng.choice([5, 10, 12.5, 15, 20, 25, 30, 40, 75]);
        const base = rng.choice([40, 60, 80, 120, 160, 200, 240, 320, 400, 480]);
        questions.push({ index: i, prompt: `${pct}% of ${base}`, expected: Number(((pct / 100) * base).toFixed(4)), tolerance: 1e-3 });
      } else if (kind === "div") {
        const b = rng.choice([4, 5, 8, 12, 15, 16, 20, 25]);
        const q = rng.randInt(4, 38);
        questions.push({ index: i, prompt: `${b * q} ÷ ${b}`, expected: q, tolerance: 1e-6 });
      } else if (kind === "frac_add") {
        const pool = [[1, 2], [1, 4], [3, 4], [1, 5], [2, 5], [3, 5], [4, 5], [1, 8], [3, 8], [5, 8]];
        const f1 = rng.choice(pool), f2 = rng.choice(pool);
        const val = (f1[0] / f1[1]) + (f2[0] / f2[1]);
        questions.push({ index: i, prompt: `${f1[0]}/${f1[1]} + ${f2[0]}/${f2[1]} (decimal)`, expected: Number(val.toFixed(4)), tolerance: 1e-3 });
      } else if (kind === "square") {
        const a = rng.randInt(13, 39);
        questions.push({ index: i, prompt: `${a}²`, expected: a * a, tolerance: 1e-6 });
      } else {
        const x1 = rng.choice([10, 20, 30, 40, 50, 60]);
        const x2 = rng.choice([-10, -20, 0, 10, 20]);
        const pPct = rng.choice([20, 25, 40, 50, 60, 75, 80]);
        const ev = (pPct / 100) * x1 + (1 - pPct / 100) * x2;
        questions.push({ index: i, prompt: `EV: ${pPct}% of ${x1}, ${100 - pPct}% of ${x2}`, expected: Number(ev.toFixed(4)), tolerance: 1e-3 });
      }
    }

    return {
      mode,
      mode_label: cfg.label,
      penalty_mode: Boolean(penaltyMode),
      time_limit_sec: cfg.seconds,
      total_questions: questions.length,
      questions,
    };
  }

  function gradeSprint(sprint, answers, elapsedSec) {
    const ansMap = new Map();
    for (const a of answers) {
      if (a && Number.isInteger(a.index) && String(a.answer || "").trim() !== "") {
        ansMap.set(a.index, String(a.answer).trim());
      }
    }
    let correct = 0, wrong = 0;
    const missed = [];
    for (const q of sprint.questions) {
      if (!ansMap.has(q.index)) continue;
      const raw = ansMap.get(q.index);
      let ok = false;
      try {
        const v = parseNumericAnswer(raw);
        ok = Math.abs(v - q.expected) <= q.tolerance;
      } catch (_) {
        ok = false;
      }
      if (ok) correct++;
      else {
        wrong++;
        missed.push({ prompt: q.prompt, given: raw, expected: q.expected });
      }
    }
    const attempted = correct + wrong;
    const netScore = sprint.penalty_mode ? (correct - wrong) : correct;
    const clampedSec = Math.max(0.5, Math.min(sprint.time_limit_sec, Number(elapsedSec) || 1));
    const qpm = Number(((correct / clampedSec) * 60.0).toFixed(1));
    const acc = attempted > 0 ? Number(((100 * correct) / attempted).toFixed(1)) : 0;
    const benchmark = (qpm >= 10 && acc >= 90)
      ? "Prop-Desk Ready Pace (>= 10 q/min)"
      : (qpm >= 7 && acc >= 85)
        ? "Solid Passing Pace (>= 7 q/min)"
        : "Keep Drilling — Focus on Accuracy + Rhythm";

    return {
      mode: sprint.mode,
      penalty_mode: sprint.penalty_mode,
      total_questions: sprint.total_questions,
      attempted,
      correct,
      wrong,
      net_score: netScore,
      accuracy_pct: acc,
      elapsed_sec: Number(clampedSec.toFixed(1)),
      qpm,
      benchmark,
      total_missed: missed.length,
      missed: missed.slice(0, 20),
    };
  }

  return {
    SCENARIOS,
    PERSONAS,
    TOPICS,
    SPRINT_MODES,
    createMMSession,
    computeBayesianFair,
    computeSharkConditionalState,
    submitMMQuote,
    exactDieRerollEV,
    parseNumericAnswer,
    generateDrill,
    checkDrillAnswer,
    generateSprint,
    gradeSprint,
  };
});
