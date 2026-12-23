(() => {
  "use strict";

  const E = window.QuantArenaEngines;
  const $ = (id) => document.getElementById(id);

  const STORAGE_KEY = "quant_interview_arena_v1";
  const TOPIC_LABELS = {
    die_reroll: "Die-Reroll & Optimal Stopping",
    bayes_updating: "Bayesian Coin & Urn Updating",
    poker_ev: "Poker Pot-Odds, MDF & Bluff EV",
    kelly_sizing: "Kelly Criterion & Asymmetric Bets",
    order_stats: "Order Statistics & Waiting Times",
    glosten_milgrom: "Glosten-Milgrom Bid/Ask Quote Math",
  };
  const SPRINT_LABELS = { quick_10: "Warmup 10-in-1", sprint_20: "Focused 20-in-2", optiver_80: "Full 80-in-8" };
  const SCENARIO_LABELS = { dice_sum: "4 Secret Dice", card_sum: "4 Cards (1–10)", coin_etf: "5 Coin Flips ETF", noisy_asset: "Noisy Asset" };
  const fmtTopic = (k) => TOPIC_LABELS[k] || k;
  const fmtSprint = (k) => SPRINT_LABELS[k] || k;
  const fmtScenario = (k) => SCENARIO_LABELS[k] || k;

  // ---------------- Safe localStorage Adapter ----------------
  let memDb = { mm: [], drills: [], sprints: [] };
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.mm) && Array.isArray(parsed.drills) && Array.isArray(parsed.sprints)) {
          memDb = parsed;
        }
      }
    } catch (_) {}
    return memDb;
  }
  function saveStore() {
    memDb.mm = memDb.mm.slice(-50);
    memDb.drills = memDb.drills.slice(-200);
    memDb.sprints = memDb.sprints.slice(-50);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(memDb)); } catch (_) {}
  }
  loadStore();

  // ---------------- Theme ----------------
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $("btn-theme").textContent = t === "dark" ? "Light Mode" : "Dark Mode";
    try { localStorage.setItem("quant_arena_theme", t); } catch (_) {}
  }
  const initTheme = (() => { try { return localStorage.getItem("quant_arena_theme") || "dark"; } catch (_) { return "dark"; } })();
  applyTheme(initTheme);
  $("btn-theme").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(cur === "dark" ? "light" : "dark");
  });

  // ---------------- UI Helpers ----------------
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
  }
  function setError(elId, msg) {
    const el = $(elId);
    if (!msg) { el.textContent = ""; el.classList.add("hidden"); }
    else { el.textContent = msg; el.classList.remove("hidden"); }
  }

  // ---------------- State ----------------
  let mmSession = null;
  let currentDrill = null;
  let drillStartMs = 0;
  let drillTimer = null;
  let sprintRun = null;
  let weakestTopicKey = null;
  let lastFocused = null;

  // ---------------- Tabs ----------------
  const tabs = Array.from(document.querySelectorAll(".tab"));
  function activateTab(key) {
    tabs.forEach((btn) => {
      const match = btn.dataset.tab === key;
      btn.classList.toggle("active", match);
      btn.setAttribute("aria-selected", match ? "true" : "false");
      const panel = $(btn.getAttribute("aria-controls"));
      panel.classList.toggle("active", match);
      panel.hidden = !match;
    });
    if (key === "drills" && !currentDrill) loadNextDrill();
    if (key === "stats") renderAnalytics();
  }
  tabs.forEach((btn) => btn.addEventListener("click", () => activateTab(btn.dataset.tab)));

  // ---------------- Tab 1: Market-Making Arena ----------------
  function renderMM() {
    const s = mmSession;
    if (!s) return;
    $("mm-empty").classList.add("hidden");
    $("mm-active-wrap").classList.remove("hidden");

    $("mm-kpi-round").textContent = s.finished ? `Done (${s.total_rounds}/${s.total_rounds})` : `${s.round_no} / ${s.total_rounds}`;
    $("mm-kpi-inv").textContent = s.inventory > 0 ? `+${s.inventory}` : String(s.inventory);
    $("mm-kpi-inv").className = "kpi-value " + (s.inventory > 0 ? "pos" : (s.inventory < 0 ? "neg" : ""));
    $("mm-kpi-cash").textContent = `$${s.cash.toFixed(2)}`;
    $("mm-kpi-spread").textContent = `≤ ${s.max_spread.toFixed(2)}`;

    $("mm-contract-title").textContent = s.scenario_name;
    $("mm-contract-desc").textContent = s.scenario_description;

    const pill = $("mm-status-pill");
    if (s.finished) { pill.textContent = "Settled"; pill.className = "pill pill-good"; }
    else { pill.textContent = `Live Round ${s.round_no}/${s.total_rounds}`; pill.className = "pill pill-info"; }

    const showHint = $("mm-hint-toggle").checked || s.finished;
    const hintBadge = $("mm-hint-badge");
    if (showHint) {
      hintBadge.textContent = `Bayesian Fair: ${E.computeBayesianFair(s).toFixed(2)}`;
      hintBadge.classList.remove("hidden");
    } else {
      hintBadge.classList.add("hidden");
    }

    const cluesUl = $("mm-clues-list");
    cluesUl.textContent = "";
    if (s.revealed_clues.length === 0) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "None yet — first public clue reveals after Round 2.";
      cluesUl.appendChild(li);
    } else {
      s.revealed_clues.forEach((c) => {
        const li = document.createElement("li");
        li.textContent = c;
        cluesUl.appendChild(li);
      });
    }

    const tape = $("mm-tape");
    tape.textContent = "";
    if (s.history.length === 0) {
      $("mm-flow-summary").textContent = "Waiting for Round 1 quote";
      const d = document.createElement("div");
      d.className = "muted small";
      d.textContent = "Submit your opening two-sided market to see counterparty flow.";
      tape.appendChild(d);
    } else {
      const trades = s.history.filter((h) => h.action !== "PASS").length;
      const rCnt = s.history.length;
      $("mm-flow-summary").textContent = `${rCnt} ${rCnt === 1 ? "round" : "rounds"} • ${trades} ${trades === 1 ? "fill" : "fills"}`;
      [...s.history].reverse().forEach((r) => {
        const item = document.createElement("div");
        item.className = "tape-item";
        const head = document.createElement("div");
        head.className = "tape-item-head";
        const left = document.createElement("span");
        left.textContent = `R${r.round_no}: ${r.bid.toFixed(2)} @ ${r.ask.toFixed(2)} (x${r.size})`;
        const right = document.createElement("strong");
        right.textContent = r.action;
        right.className = r.action === "BUY_ASK" ? "neg" : (r.action === "SELL_BID" ? "pos" : "muted");
        head.append(left, right);
        const body = document.createElement("div");
        body.textContent = r.note;
        item.append(head, body);
        if (r.new_clue) {
          const cl = document.createElement("div");
          cl.className = "small pos";
          cl.style.marginTop = "4px";
          cl.textContent = `★ ${r.new_clue}`;
          item.appendChild(cl);
        }
        tape.appendChild(item);
      });
    }

    $("btn-mm-quote").disabled = s.finished;
    document.querySelectorAll("[data-skew]").forEach((btn) => { btn.disabled = s.finished; });
    $("btn-mm-widen").disabled = s.finished;

    const settleCard = $("mm-settlement-card");
    if (s.finished && s.settlement) {
      const st = s.settlement;
      settleCard.classList.remove("hidden");
      $("mm-settle-sub").textContent = `Hidden Items: [${st.hidden_items.join(", ")}] • Persona: ${st.actual_persona_label}`;
      $("mm-settle-grade").textContent = st.grade;
      $("mm-settle-grade").className = "pill " + (st.desk_score >= 70 ? "pill-good" : "pill-bad");
      $("mm-s-true").textContent = st.true_value.toFixed(2);
      $("mm-s-pnl").textContent = `${st.realized_pnl >= 0 ? "+" : ""}$${st.realized_pnl.toFixed(2)}`;
      $("mm-s-pnl").className = st.realized_pnl >= 0 ? "pos" : "neg";
      $("mm-s-score").textContent = `${st.desk_score} / 100`;
      $("mm-s-edge").textContent = `${st.avg_fill_edge >= 0 ? "+" : ""}${st.avg_fill_edge.toFixed(2)} / unit`;

      const fb = $("mm-settle-feedback");
      fb.textContent = "";
      st.feedback.forEach((line) => {
        const li = document.createElement("li");
        li.textContent = line;
        fb.appendChild(li);
      });
    } else {
      settleCard.classList.add("hidden");
    }
  }

  $("form-mm-start").addEventListener("submit", (e) => {
    e.preventDefault();
    setError("mm-quote-error", "");
    mmSession = E.createMMSession($("mm-scenario").value, $("mm-persona").value);
    const half = mmSession.max_spread / 2;
    $("mm-bid").step = String(mmSession.step);
    $("mm-ask").step = String(mmSession.step);
    $("mm-bid").value = (mmSession.prior_mid - half).toFixed(2);
    $("mm-ask").value = (mmSession.prior_mid + half).toFixed(2);
    $("mm-size").value = "2";
    renderMM();
    showToast("New 8-round Market-Making match started!");
  });

  $("mm-hint-toggle").addEventListener("change", () => { if (mmSession) renderMM(); });

  $("form-mm-quote").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!mmSession || mmSession.finished) return;
    setError("mm-quote-error", "");
    const bid = Number($("mm-bid").value);
    const ask = Number($("mm-ask").value);
    const size = Number($("mm-size").value);
    try {
      E.submitMMQuote(mmSession, bid, ask, size);
      if (mmSession.finished && mmSession.settlement) {
        memDb.mm.push({
          ts: new Date().toISOString(),
          scenario: mmSession.scenario,
          persona: mmSession.actual_persona,
          realized_pnl: mmSession.settlement.realized_pnl,
          desk_score: mmSession.settlement.desk_score,
          grade: mmSession.settlement.grade,
        });
        saveStore();
        showToast("Match settled! Saved to Progress & Readiness.");
      }
      renderMM();
    } catch (err) {
      setError("mm-quote-error", err.message);
    }
  });

  document.querySelectorAll("[data-skew]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = Number(btn.dataset.skew);
      const b = Number($("mm-bid").value), a = Number($("mm-ask").value);
      if (Number.isFinite(b) && Number.isFinite(a)) {
        $("mm-bid").value = (b + d).toFixed(2);
        $("mm-ask").value = (a + d).toFixed(2);
      }
    });
  });

  $("btn-mm-widen").addEventListener("click", () => {
    if (!mmSession) return;
    const b = Number($("mm-bid").value), a = Number($("mm-ask").value);
    if (Number.isFinite(b) && Number.isFinite(a)) {
      const mid = 0.5 * (b + a), half = mmSession.max_spread / 2;
      $("mm-bid").value = (mid - half).toFixed(2);
      $("mm-ask").value = (mid + half).toFixed(2);
    }
  });

  $("btn-copy-scorecard").addEventListener("click", async () => {
    if (!mmSession || !mmSession.settlement) return;
    const st = mmSession.settlement;
    const summary = `Quant Interview Arena — ${fmtScenario(mmSession.scenario)} | Desk Grade: ${st.grade} (${st.desk_score}/100) | PnL: ${st.realized_pnl >= 0 ? "+" : ""}$${st.realized_pnl.toFixed(2)} | Skew: ${st.skew_good}/${st.skew_checks} | Peak |Inv|: ${st.max_abs_inv}`;
    try {
      await navigator.clipboard.writeText(summary);
      showToast("Scorecard copied to clipboard!");
    } catch (_) {
      showToast(summary);
    }
  });

  // ---------------- Tab 2: Probability Drills ----------------
  function stopDrillTimer() { if (drillTimer) { clearInterval(drillTimer); drillTimer = null; } }

  function loadNextDrill(forcedTopic) {
    setError("drill-error", "");
    $("drill-result").classList.add("hidden");
    $("drill-answer").value = "";
    const topic = forcedTopic || $("drill-topic").value;
    if (forcedTopic) $("drill-topic").value = forcedTopic;
    currentDrill = E.generateDrill(topic);
    $("drill-topic-badge").textContent = currentDrill.topic_label;
    $("drill-title").textContent = currentDrill.title;
    $("drill-prompt").textContent = currentDrill.prompt;
    $("drill-unit-hint").textContent = currentDrill.unit_hint;
    $("btn-drill-check").disabled = false;

    stopDrillTimer();
    drillStartMs = Date.now();
    $("drill-timer-pill").textContent = "0.0s";
    drillTimer = setInterval(() => {
      $("drill-timer-pill").textContent = `${((Date.now() - drillStartMs) / 1000).toFixed(1)}s`;
    }, 200);
  }

  $("form-drill-gen").addEventListener("submit", (e) => { e.preventDefault(); loadNextDrill(); });

  $("form-drill-check").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!currentDrill) return;
    setError("drill-error", "");
    const raw = $("drill-answer").value.trim();
    try {
      const res = E.checkDrillAnswer(currentDrill, raw);
      stopDrillTimer();
      const elapsedSec = Math.max(0.1, (Date.now() - drillStartMs) / 1000);
      $("btn-drill-check").disabled = true;
      $("drill-result").classList.remove("hidden");

      const vEl = $("drill-verdict");
      vEl.textContent = res.is_correct ? "CORRECT — Spot On!" : "NOT QUITE — Review Derivation Below";
      vEl.className = res.is_correct ? "pos" : "neg";
      $("drill-exact").textContent = `Exact: ${res.exact_display} | Your value: ${res.user_value}`;

      const stepsEl = $("drill-steps");
      stepsEl.textContent = "";
      res.derivation.forEach((step) => {
        const li = document.createElement("li");
        li.textContent = step;
        stepsEl.appendChild(li);
      });
      $("drill-pitch").textContent = res.interview_pitch;

      memDb.drills.push({
        ts: new Date().toISOString(),
        topic: currentDrill.topic,
        is_correct: res.is_correct,
        elapsed_sec: Number(elapsedSec.toFixed(1)),
      });
      saveStore();
      showToast(res.is_correct ? "Correct! Logged to Progress." : "Logged attempt — review the spoken tip.");
    } catch (err) {
      setError("drill-error", err.message);
    }
  });

  // ---------------- Tab 3: 80-in-8 Speed Math ----------------
  function stopSprintTimer() { if (sprintRun && sprintRun.timer) { clearInterval(sprintRun.timer); sprintRun.timer = null; } }

  function renderSprintQ() {
    if (!sprintRun) return;
    const q = sprintRun.sprint.questions[sprintRun.idx];
    const tot = sprintRun.sprint.total_questions;
    $("sprint-counter").textContent = `Question ${sprintRun.idx + 1} / ${tot}`;
    $("sprint-progress-fill").style.width = `${Math.round((sprintRun.idx / tot) * 100)}%`;
    $("sprint-question-text").textContent = q.prompt;
    $("sprint-input").value = "";
    $("sprint-input").focus();
  }

  function finishSprint() {
    if (!sprintRun) return;
    stopSprintTimer();
    const elapsedSec = Math.max(0.5, (Date.now() - sprintRun.startedMs) / 1000);
    const res = E.gradeSprint(sprintRun.sprint, sprintRun.answers, elapsedSec);

    $("sprint-live-card").classList.add("hidden");
    $("sprint-result-card").classList.remove("hidden");
    $("sprint-clock-pill").textContent = "Finished";
    $("sprint-clock-pill").className = "pill pill-good";

    $("sprint-benchmark").textContent = res.benchmark;
    $("sprint-net-pill").textContent = `Net ${res.net_score} / ${res.total_questions}`;
    $("sprint-net-pill").className = "pill " + (res.net_score > 0 ? "pill-good" : (res.net_score < 0 ? "pill-bad" : "pill-neutral"));
    $("sp-net").textContent = `${res.net_score} (${res.correct}✓ / ${res.wrong}✗)`;
    $("sp-acc").textContent = `${res.accuracy_pct.toFixed(1)}%`;
    $("sp-qpm").textContent = `${res.qpm.toFixed(1)} q/min`;
    $("sp-time").textContent = `${res.elapsed_sec.toFixed(1)}s`;

    const missedWrap = $("sprint-missed-wrap");
    const missedList = $("sprint-missed-list");
    missedList.textContent = "";
    if (res.missed.length > 0) {
      missedWrap.classList.remove("hidden");
      const totalMissed = res.total_missed || res.missed.length;
      if (totalMissed > res.missed.length) {
        const note = document.createElement("div");
        note.className = "muted small";
        note.style.marginBottom = "6px";
        note.textContent = `Showing first ${res.missed.length} of ${totalMissed} missed.`;
        missedList.appendChild(note);
      }
      res.missed.forEach((m) => {
        const row = document.createElement("div");
        row.className = "tape-item";
        row.textContent = `${m.prompt}  →  You entered "${m.given}" | Exact: ${m.expected}`;
        missedList.appendChild(row);
      });
    } else {
      missedWrap.classList.add("hidden");
    }

    memDb.sprints.push({
      ts: new Date().toISOString(),
      mode: res.mode,
      net_score: res.net_score,
      total_questions: res.total_questions,
      correct: res.correct,
      wrong: res.wrong,
      qpm: res.qpm,
    });
    saveStore();
    sprintRun = null;
    showToast("Sprint graded and saved locally!");
  }

  $("form-sprint-start").addEventListener("submit", (e) => {
    e.preventDefault();
    stopSprintTimer();
    const sprint = E.generateSprint($("sprint-mode").value, $("sprint-penalty").checked);
    sprintRun = { sprint, idx: 0, answers: [], startedMs: Date.now(), timer: null };
    $("sprint-result-card").classList.add("hidden");
    $("sprint-live-card").classList.remove("hidden");
    $("sprint-clock-pill").className = "pill pill-info";

    const tick = () => {
      if (!sprintRun) return;
      const left = Math.max(0, sprintRun.sprint.time_limit_sec - Math.floor((Date.now() - sprintRun.startedMs) / 1000));
      $("sprint-clock-pill").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`;
      if (left <= 0) finishSprint();
    };
    tick();
    sprintRun.timer = setInterval(tick, 250);
    renderSprintQ();
  });

  function advanceSprint(skip) {
    if (!sprintRun) return;
    const raw = $("sprint-input").value.trim();
    if (!skip && raw === "") return;
    if (!skip) {
      sprintRun.answers.push({ index: sprintRun.sprint.questions[sprintRun.idx].index, answer: raw });
    }
    sprintRun.idx++;
    if (sprintRun.idx >= sprintRun.sprint.total_questions) finishSprint();
    else renderSprintQ();
  }

  $("form-sprint-answer").addEventListener("submit", (e) => { e.preventDefault(); advanceSprint(false); });
  $("btn-sprint-skip").addEventListener("click", () => advanceSprint(true));
  $("btn-sprint-finish").addEventListener("click", finishSprint);

  // ---------------- Tab 4: Progress & Analytics ----------------
  function renderAnalytics() {
    const mm = memDb.mm;
    const dr = memDb.drills;
    const sp = memDb.sprints;

    const avgScore = mm.length ? (mm.reduce((a, b) => a + b.desk_score, 0) / mm.length).toFixed(1) : "--";
    const avgPnl = mm.length ? (mm.reduce((a, b) => a + b.realized_pnl, 0) / mm.length) : 0;
    const drCorrect = dr.filter((x) => x.is_correct).length;
    const drAcc = dr.length ? (100 * drCorrect) / dr.length : 0;
    const bestQpm = sp.length ? Math.max(...sp.map((x) => x.qpm)) : 0;

    $("st-mm").textContent = mm.length ? `${mm.length} / ${avgScore}` : "0 / --";
    $("st-mm-pnl").textContent = `${avgPnl >= 0 ? "+" : ""}$${avgPnl.toFixed(2)}`;
    $("st-mm-pnl").className = "kpi-value " + (avgPnl >= 0 ? "pos" : "neg");
    $("st-drill").textContent = `${drAcc.toFixed(1)}% (${drCorrect}/${dr.length})`;
    $("st-sprint").textContent = `${bestQpm.toFixed(1)} q/min`;

    // Group drills by topic
    const byTopicMap = new Map();
    dr.forEach((d) => {
      if (!byTopicMap.has(d.topic)) byTopicMap.set(d.topic, { topic: d.topic, total: 0, correct: 0, secSum: 0 });
      const row = byTopicMap.get(d.topic);
      row.total++;
      if (d.is_correct) row.correct++;
      row.secSum += d.elapsed_sec;
    });
    const topicRows = Array.from(byTopicMap.values()).map((r) => ({
      ...r,
      acc: (100 * r.correct) / r.total,
      avgSec: (r.secSum / r.total).toFixed(1),
    })).sort((a, b) => a.acc - b.acc || b.total - a.total);

    const weakCard = $("weakest-topic-card");
    if (topicRows.length > 0) {
      const w = topicRows[0];
      weakestTopicKey = w.topic;
      weakCard.classList.remove("hidden");
      $("weakest-topic-text").textContent = `Lowest accuracy topic: ${fmtTopic(w.topic)} (${w.acc.toFixed(1)}% over ${w.total} ${w.total === 1 ? "attempt" : "attempts"}).`;
    } else {
      weakestTopicKey = null;
      weakCard.classList.add("hidden");
    }

    const bars = $("topic-bars");
    bars.textContent = "";
    if (topicRows.length === 0) {
      const p = document.createElement("p");
      p.className = "muted small";
      p.textContent = "Complete a few Probability & EV drills to unlock per-topic mastery bars.";
      bars.appendChild(p);
    } else {
      topicRows.forEach((t) => {
        const row = document.createElement("div"); row.className = "bar-row";
        const head = document.createElement("div"); head.className = "bar-head";
        const lbl = document.createElement("span"); lbl.textContent = `${fmtTopic(t.topic)} (${t.correct}/${t.total} • ${t.avgSec}s avg)`;
        const pct = document.createElement("strong"); pct.textContent = `${t.acc.toFixed(1)}%`;
        head.append(lbl, pct);
        const track = document.createElement("div"); track.className = "bar-track";
        const fill = document.createElement("div"); fill.className = "bar-fill";
        fill.style.width = `${Math.max(3, Math.min(100, t.acc))}%`;
        track.appendChild(fill);
        row.append(head, track);
        bars.appendChild(row);
      });
    }

    const hist = $("recent-history");
    hist.textContent = "";
    const items = [];
    mm.slice(-6).forEach((m) => items.push({
      ts: m.ts,
      title: `[MM] ${fmtScenario(m.scenario)} (${m.persona})`,
      detail: `PnL ${m.realized_pnl >= 0 ? "+" : ""}$${m.realized_pnl.toFixed(2)} • Score ${m.desk_score}/100 (${m.grade})`,
    }));
    sp.slice(-6).forEach((s) => items.push({
      ts: s.ts,
      title: `[Sprint] ${fmtSprint(s.mode)}`,
      detail: `Net ${s.net_score}/${s.total_questions} (${s.correct}✓/${s.wrong}✗) • ${s.qpm} q/min`,
    }));
    items.sort((a, b) => b.ts.localeCompare(a.ts));

    if (items.length === 0) {
      const p = document.createElement("p"); p.className = "muted small"; p.textContent = "No completed matches or sprints yet.";
      hist.appendChild(p);
    } else {
      items.slice(0, 10).forEach((it) => {
        const d = document.createElement("div"); d.className = "tape-item";
        const h = document.createElement("div"); h.className = "tape-item-head";
        const l = document.createElement("strong"); l.textContent = it.title;
        const r = document.createElement("span"); r.className = "muted"; r.textContent = it.ts.slice(0, 16).replace("T", " ") + " UTC";
        h.append(l, r);
        const b = document.createElement("div"); b.textContent = it.detail;
        d.append(h, b);
        hist.appendChild(d);
      });
    }
  }

  $("btn-drill-weakest").addEventListener("click", () => {
    const target = weakestTopicKey || "mixed";
    activateTab("drills");
    loadNextDrill(target);
  });

  // ---------------- Accessible Reset Modal ----------------
  function openModal() {
    lastFocused = document.activeElement;
    $("reset-modal-backdrop").classList.remove("hidden");
    $("reset-modal").focus();
  }
  function closeModal() {
    $("reset-modal-backdrop").classList.add("hidden");
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }
  $("btn-open-reset").addEventListener("click", openModal);
  $("btn-reset-cancel").addEventListener("click", closeModal);
  $("reset-modal-backdrop").addEventListener("click", (e) => { if (e.target === $("reset-modal-backdrop")) closeModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("reset-modal-backdrop").classList.contains("hidden")) closeModal();
  });
  $("btn-reset-confirm").addEventListener("click", () => {
    memDb = { mm: [], drills: [], sprints: [] };
    saveStore();
    closeModal();
    renderAnalytics();
    showToast("All Quant Arena progress cleared.");
  });
})();
