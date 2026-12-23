# Quant Interview Arena

[![Quant Interview Arena CI](https://github.com/Spookelgoose/quant-interview-arena/actions/workflows/ci.yml/badge.svg)](https://github.com/Spookelgoose/quant-interview-arena/actions/workflows/ci.yml)
&nbsp; [**Play Live on GitHub Pages →**](https://spookelgoose.github.io/quant-interview-arena/)

A **100% static, zero-backend, mobile-friendly prop-trading & quant interview simulator** (SIG, Optiver, IMC, Jane Street, Citadel, Akuna). Runs completely in your browser with zero external CDNs and local progress tracking.

## Four Interactive Modules
1. **Two-Sided Market-Making Arena (`Make-a-Market`):** 8-round mock trading floor across **4 contracts** (*4 Secret Dice*, *4 Cards Without Replacement*, *Hidden Asset + Noisy Signals*, and *5 Secret Coin Flips with Hidden Regime*), hidden **Informed Shark / Balanced / Noisy Retail** counterparties, exact Bayesian fair updates, desk max-spread enforcement, **SIG Desk Rubric (`S`/`A`/`B`/`C`)**, and 1-click scorecard copy.
2. **Parametric Probability, EV & Game-Theory Drills:** Freshly generated problems with exact DP / reduced-rational solvers across **6 topics** (*Die-Reroll DP*, *Bayesian Coin Updating*, *Poker River MDF & Pot-Odds*, *Kelly Criterion*, *Order Statistics & Waiting Times*, *Glosten-Milgrom Bid/Ask Math*), accepting decimals or fractions (`17/4`), plus **30-second spoken interview tips**.
3. **80-in-8 Mental-Math Sprint:** Warmup (`10-in-1`), Focused (`20-in-2`), and Full **`80-in-8` (480s)** with optional **Optiver `-1` wrong-answer penalty**, keyboard-first `Enter` submission, live QPM pace, and missed-question review.
4. **Progress & Readiness Tracker:** Browser-local (`localStorage` with graceful private-mode fallback) mastery bars automatically pinpointing your weakest probability topic with a 1-click drill launcher.

## Run Automated Tests Locally
```bash
node tests/test_engines.cjs
```
