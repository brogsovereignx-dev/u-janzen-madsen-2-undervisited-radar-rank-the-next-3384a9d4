// Undervisited Radar: rank the Roblox games under 25,000 visits most likely to
// pass 100,000 visits within the 30 days after the snapshot.
//
// Reads every <id>.in in the input directory (the grader mounts one case at a
// time) and writes <id>.out with {"ranked": [...]} — at most 10 eligible ids,
// likeliest first, or an empty list when the week looks like a no-breakout week.
//
// Method (fitted on the 12 public practice snapshots, which ship their outcomes):
//  - Week type from the platform-wide drift: the median over all games of
//    (second-week daily mean / first-week daily mean). No-breakout weeks drift
//    down hardest (~0.85), quiet weeks ~0.95, normal weeks ~1.05, viral weeks
//    ~1.25. The drift also sets how many breakouts to expect (0 / 3 / 6 / 14),
//    which drives how long the answer list should be.
//  - Per game, a spike-robust forecast: daily counts are winsorised at 2.5x the
//    median of the game's own history (one-day spikes fade within days and must
//    not set the level), then a weekly growth factor is measured twice — over
//    the whole history and over the most recent days — and combined by
//    geometric mean, so a jump that already levelled off is not mistaken for
//    ongoing growth. The level is the median of the last three winsorised days.
//    The level is projected 30 days out with that growth for 21 days and flat
//    afterwards; games whose projected total clears 100,000 rank first.
//  - Staying power adjusts the projection: a higher share of visits that
//    became favourites and a longer average session both lift it, since the
//    rules say staying power shows, noisily, in exactly those two fields.
//  - Very new games (fewer than 3 days of history) have no trend to measure:
//    they are scored from their latest daily count alone, which is a lottery
//    ticket — worth a slot mainly in viral weeks, when the list is long.
//  - List length maximises the expected discounted score under the estimated
//    breakout probabilities and the expected number of breakouts: short lists
//    in quiet weeks (extra picks dilute the score), up to 10 in viral weeks.
//    A no-breakout week gets an empty list, which is the only passing answer
//    there.
//
// Node 22, standard library only, deterministic, no network, no randomness.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// ---- fitted constants (from the 12 public practice snapshots) ----
const ELIGIBLE_MAX = 25000; // a game is eligible below this many visits
const TARGET = 100000; // breakout threshold for visits at snapshot + 30 days
const WINSOR = 2.5; // cap each daily count at this multiple of the game's median
const GROWTH_DAYS = 21; // days the measured growth is projected to persist
const GROWTH_MIN = 0.5; // weekly growth factor, clamped
const GROWTH_MAX = 3.0;
const NEW_GAME_DAYS = 3; // fewer days of history than this: no trend to measure
const NEW_GAME_MULT = 1.5; // new-game projection: 30 days at this x latest count
const FAV_WEIGHT = 2; // favourite-share lift above a 3% baseline
const SESSION_WEIGHT = 0.1; // session-length lift above 12 minutes, per 10 min
const LOGISTIC_SCALE = 0.3; // turns a projected-total ratio into a probability
const MIN_TOP_PROB = 0.1; // do not list anything if even the best pick is below this
// Week drift (median second-week / first-week daily mean over all games) and
// the expected number of breakouts that goes with each kind of week.
const WEEK_NONE_MAX = 0.94;
const WEEK_QUIET_MAX = 1.04;
const WEEK_NORMAL_MAX = 1.17;
const EXPECTED_BREAKOUTS: Record<string, number> = {
  none: 0,
  quiet: 3,
  normal: 6,
  viral: 14,
};

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

const median = (xs: number[]): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Median second-half / first-half daily mean over all games: the week's drift. */
function weekDrift(games: Game[]): number {
  const ratios: number[] = [];
  for (const g of games) {
    const d = g.daily_visits;
    if (d.length < 2) continue;
    const h = Math.floor(d.length / 2);
    let w1 = 0;
    let w2 = 0;
    for (let i = 0; i < h; i++) w1 += d[i];
    for (let i = h; i < d.length; i++) w2 += d[i];
    if (w1 > 0) ratios.push(w2 / w1);
  }
  return median(ratios);
}

function weekKind(drift: number): string {
  if (drift < WEEK_NONE_MAX) return "none";
  if (drift < WEEK_QUIET_MAX) return "quiet";
  if (drift < WEEK_NORMAL_MAX) return "normal";
  return "viral";
}

/**
 * Projected (visits + next-30-days visits) / 100000 for one eligible game,
 * adjusted for staying power. Higher means likelier to break out.
 */
function projectedRatio(g: Game): number {
  const d = g.daily_visits;
  let first = 0;
  while (first < d.length && d[first] === 0) first++;
  const span = d.slice(first);
  const m = span.length;

  const favShare = g.visits > 0 ? g.favorites / g.visits : 0;
  const quality =
    (1 + FAV_WEIGHT * Math.max(0, favShare - 0.03)) *
    (1 + (SESSION_WEIGHT * Math.max(0, g.avg_session_min - 12)) / 10);

  let ratio: number;
  if (m < NEW_GAME_DAYS) {
    // Too little history for a trend: the latest daily count is the only signal.
    const last = d.length > 0 ? d[d.length - 1] : 0;
    ratio = (g.visits + 30 * last * NEW_GAME_MULT) / TARGET;
  } else {
    // Winsorise: one-day spikes fade within days and must not set the level.
    const cap = WINSOR * Math.max(median(span), 1);
    const w = span.map((x) => Math.min(x, cap));
    const h = Math.floor(m / 2);
    const m1 = median(w.slice(0, h));
    const m2 = median(w.slice(h));
    const growthLong = m1 > 0 ? m2 / m1 : m2 > 0 ? GROWTH_MAX : 1;
    // Recent growth: last three days against the three before them.
    const rN = Math.min(3, Math.floor(m / 2));
    const rLast = median(w.slice(-rN));
    const rPrev = median(w.slice(-2 * rN, -rN));
    const growthRecent = rPrev > 0 ? rLast / rPrev : rLast > 0 ? GROWTH_MAX : 1;
    // Growth counts only if both the whole history and the recent days agree.
    let gw = Math.sqrt(Math.max(0.01, growthLong) * Math.max(0.01, growthRecent));
    gw = Math.min(GROWTH_MAX, Math.max(GROWTH_MIN, gw));
    const daily = Math.pow(gw, 1 / 7);
    const level = median(w.slice(-3));
    let next30 = 0;
    let cur = level;
    for (let t = 0; t < 30; t++) {
      next30 += cur;
      if (t < GROWTH_DAYS - 1) cur *= daily;
    }
    ratio = (g.visits + next30) / TARGET;
  }
  return ratio * quality;
}

function rankGames(games: Game[]): string[] {
  const drift = weekDrift(games);
  const kind = weekKind(drift);
  const expected = EXPECTED_BREAKOUTS[kind];
  if (expected === 0) return []; // a no-breakout week: only an empty list passes

  const scored = games
    .filter((g) => g.visits < ELIGIBLE_MAX)
    .map((g) => {
      const ratio = projectedRatio(g);
      const p = 1 / (1 + Math.exp(-Math.log(Math.max(1e-6, ratio)) / LOGISTIC_SCALE));
      return { id: g.id, p, ratio };
    })
    .sort((a, b) => b.p - a.p || b.ratio - a.ratio);
  if (scored.length === 0) return [];

  // Pick the list length that maximises the expected discounted score:
  // each correct pick earns 1/log2(rank+1), divided by the same weights over
  // max(list length, expected breakouts) ranks. Short lists win in quiet
  // weeks, where extra picks only dilute; long lists win in viral weeks.
  const w = (i: number): number => 1 / Math.log2(i + 1);
  let bestK = 0;
  let bestE = -1;
  for (let k = 0; k <= Math.min(10, scored.length); k++) {
    let num = 0;
    for (let i = 0; i < k; i++) num += scored[i].p * w(i + 1);
    let den = 0;
    const dn = Math.max(k, Math.min(expected, 10));
    for (let i = 1; i <= dn; i++) den += w(i);
    const e = den > 0 ? num / den : 0;
    if (e > bestE) {
      bestE = e;
      bestK = k;
    }
  }
  if (bestK > 0 && scored[0].p < MIN_TOP_PROB) bestK = 0;
  return scored.slice(0, bestK).map((s) => s.id);
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const files = readdirSync(INPUT_DIR)
    .filter((f) => f.endsWith(".in"))
    .sort();
  for (const file of files) {
    const id = file.slice(0, -3);
    let ranked: string[] = [];
    try {
      const raw = readFileSync(join(INPUT_DIR, file), "utf8").replace(/^\uFEFF/, "");
      const snap = JSON.parse(raw) as { games?: Game[] };
      const games = Array.isArray(snap.games) ? snap.games : [];
      ranked = rankGames(games);
    } catch {
      ranked = [];
    }
    writeFileSync(join(OUTPUT_DIR, `${id}.out`), JSON.stringify({ ranked }) + "\n", "utf8");
  }
}

main();
