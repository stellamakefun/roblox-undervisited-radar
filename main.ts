// Undervisited Radar: rank the Roblox games most likely to pass 100,000 visits
// within 30 days of the snapshot.
//
// Method (calibrated on the 12 public practice snapshots):
//  - For each eligible game (< 25,000 visits) project its 30-day total as
//    visits + level * sum_{t=1..30} exp(g*t), where level is the median of
//    the last 7 active days and g is a heavily shrunk daily log-growth rate.
//  - g comes from a log-linear fit over the active days, winsorised so one
//    spike day cannot dominate the fit, blended with a prior that depends
//    on the platform-wide drift (the median log-slope over all games) and
//    on staying-power signals (favorites share, session length). New
//    launches (<= 4 active days) ignore their noisy short slope and use a
//    prior instead, raised when the series is rising and cut when falling.
//  - A one-day spike that fades is detected from its post-peak decay and
//    projected with that decay instead of growth.
//  - Picks are the games whose projected total clears a drift-dependent
//    bar; the list is capped by week kind (3 in a falling week, 5 in a
//    flat week, 10 in a rising week), because extra picks cost NDCG.
//  - A week whose platform drift is far negative and whose best candidate
//    is weak is answered with an empty list (a no-breakout week scores 1
//    only on empty, 0 on any pick).
// Deterministic: no randomness, no clock, ties broken by game id.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

const ELIGIBLE = 25000;
const HORIZON = 30;

function median(xs) {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Least-squares slope of log(value) against day index.
function logSlope(a) {
  const m = a.length;
  if (m < 2) return 0;
  let sx = 0, sy = 0;
  const ys = new Array(m);
  for (let i = 0; i < m; i++) {
    ys[i] = Math.log(Math.max(a[i], 1));
    sx += i;
    sy += ys[i];
  }
  const mx = sx / m, my = sy / m;
  let num = 0, den = 0;
  for (let i = 0; i < m; i++) {
    num += (i - mx) * (ys[i] - my);
    den += (i - mx) * (i - mx);
  }
  return den === 0 ? 0 : num / den;
}

// Replace a day that towers over both neighbours with their geometric mean.
function winsorise(a) {
  const b = [...a];
  for (let i = 1; i < a.length - 1; i++) {
    const gm = Math.sqrt(Math.max(a[i - 1], 1) * Math.max(a[i + 1], 1));
    if (a[i] > 3 * gm) b[i] = gm;
  }
  return b;
}

// sum_{t=1..30} exp(g*t); works for g <= 0 too.
function expSum(g) {
  if (g === 0) return HORIZON;
  const e = Math.exp(g);
  if (g > 0) return (e * (Math.pow(e, HORIZON) - 1)) / (e - 1);
  return (e * (1 - Math.pow(e, HORIZON))) / (1 - e);
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function main() {
  // Locate the case: explicit paths, else the mounted input directory
  // (MAKEFUN_INPUT_DIR in the sandbox; /input in the container), else
  // ./input for local runs.
  let inPath = process.argv[2];
  let outPath = process.argv[3];
  if (!inPath) {
    const inDir =
      process.env.MAKEFUN_INPUT_DIR ||
      (existsSync("/input") ? "/input" : "./input");
    const outDir =
      process.env.MAKEFUN_OUTPUT_DIR || "/output";
    const files = readdirSync(inDir)
      .filter((f) => f.endsWith(".in"))
      .sort();
    if (files.length === 0) {
      process.stderr.write("no .in file under " + inDir + "\n");
      process.exit(1);
    }
    inPath = join(inDir, files[0]);
    outPath = join(outDir, basename(files[0]).replace(/\.in$/, "") + ".out");
  }
  if (!outPath) outPath = inPath.replace(/\.in$/, "") + ".out";

  const snap = JSON.parse(readFileSync(inPath, "utf8"));
  const games = Array.isArray(snap.games) ? snap.games : [];

  // Platform drift: median log-slope over games with >= 7 active days.
  const slopes = [];
  for (const g of games) {
    const d = Array.isArray(g.daily_visits) ? g.daily_visits : [];
    let first = d.length;
    for (let i = 0; i < d.length; i++) {
      if (d[i] > 0) { first = i; break; }
    }
    const a = d.slice(first);
    if (a.length >= 7) slopes.push(logSlope(a));
  }
  const drift = median(slopes);

  const scored = [];
  for (const g of games) {
    const visits = Number(g.visits) || 0;
    if (!(visits < ELIGIBLE)) continue;
    const id = String(g.id);
    const d = Array.isArray(g.daily_visits) ? g.daily_visits : [];
    let first = d.length;
    for (let i = 0; i < d.length; i++) {
      if (d[i] > 0) { first = i; break; }
    }
    const a = d.slice(first);
    const m = a.length;
    if (m === 0) continue;
    const last7 = a.slice(-7);
    const level = median(last7);
    const last3 = a.slice(-3);
    const last3Mean = last3.reduce((s, x) => s + x, 0) / last3.length;
    const fav = visits > 0 ? (Number(g.favorites) || 0) / visits : 0;
    const sess = Number(g.avg_session_min) || 10;

    // Fading spike: peak inside the last 10 days, then a steady fall.
    let decay = null;
    if (m >= 5) {
      const seg = a.slice(-10);
      let pk = -1, pi = -1;
      for (let i = 0; i < seg.length; i++) {
        if (seg[i] > pk) { pk = seg[i]; pi = i; }
      }
      if (pi >= 0 && pi < seg.length - 1 && pk > 0) {
        const post = seg.slice(pi);
        if (post.length >= 3) {
          const ps = (Math.log(Math.max(post[post.length - 1], 1)) - Math.log(Math.max(post[0], 1))) / (post.length - 1);
          if (ps < -0.15 && a[a.length - 1] < 0.7 * pk) decay = ps;
        }
      }
    }
    if (decay !== null) {
      scored.push([visits + last3Mean * expSum(Math.max(-0.6, decay)), id]);
      continue;
    }

    let gg;
    if (m <= 4) {
      // New launch: the 2-4 day slope is noise; use a prior from the week
      // drift, staying-power signals and the series' own direction.
      gg = 0.04 + 2.5 * drift;
      if (fav > 0.055) gg += 0.02;
      if (sess > 18) gg += 0.02;
      if (fav < 0.035 && sess < 12) gg -= 0.02;
      if (m >= 2 && a[0] > 0) {
        const trend = a[a.length - 1] / a[0];
        if (trend > 1.25) gg += 0.02;
        else if (trend < 0.8) gg -= 0.03;
      }
      gg = clamp(gg, 0, 0.19);
    } else {
      const slope = logSlope(winsorise(a));
      const rel = m / (m + 3);
      const prior = 0.06 + 1.5 * drift;
      const qf = clamp(fav / 0.06, 0.4, 1.6);
      const qs = clamp(sess / 15, 0.5, 1.4);
      const q = 0.5 + 0.25 * qf + 0.25 * qs;
      gg = rel * slope * q + (1 - rel) * prior * q + 2 * drift;
      gg = clamp(gg, 0, 0.22);
    }
    scored.push([visits + level * expSum(gg), id]);
  }

  scored.sort((x, y) => (y[0] - x[0]) || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));

  const threshold = 90000 + 600000 * drift;
  let picks = [];
  const top = scored.length ? scored[0][0] : 0;
  if (!(drift < -0.0145 && top < 160000)) {
    const maxPicks = drift < 0 ? 3 : drift < 0.01 ? 5 : 10;
    for (const [proj, id] of scored) {
      if (proj >= threshold && picks.length < maxPicks) picks.push(id);
    }
  }

  const outDir = outPath.slice(0, outPath.lastIndexOf("/"));
  if (outDir) mkdirSync(outDir, { recursive: true });
  writeFileSync(outPath, JSON.stringify({ ranked: picks }) + "\n", "utf8");
}

main();
