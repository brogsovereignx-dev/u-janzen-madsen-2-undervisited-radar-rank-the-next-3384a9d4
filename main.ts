// Undervisited Radar — rank the next Roblox breakout.
//
// Reads one snapshot from the input directory (MAKEFUN_INPUT_DIR, default
// /input) and writes a ranked list of at most 10 eligible game ids to the
// output directory (MAKEFUN_OUTPUT_DIR, default /output), one <id>.out per
// <id>.in. Standard input is closed and standard output is not read.
//
// Model (fitted against the kit's 12 public practice snapshots, whose
// outcomes are known):
//
// A breakout is a game under 25,000 visits that reaches 100,000 within the
// next 30 days. The future is dominated by growth that is already under
// way, so the ranker scores each eligible game on the shape of its last
// 14 daily counts:
//
//   * sustained growth — the log-linear slope of daily visits in the first
//     half of the window and in the second half; the smaller of the two
//     (minS) is the growth rate the game sustained in both halves. Games
//     that only spiked in one half do not count as growers. The score
//     clips minS at 0.28/day, because the fastest apparent growers in the
//     practice data were one-day spikes that faded, not breakouts.
//   * smoothness — the R^2 of the log-linear fit over the whole window.
//     Steady exponential growers fit a straight line in log space; spiky
//     or noisy games do not, and they rarely break out.
//   * level — the log of the mean of the last 3 days: a growing game still
//     needs a base of daily visits to reach 100,000 in 30 days.
//   * staying power — the share of visits that became favorites, plus a
//     small term for average session length, both noisy but positive
//     signals in the practice data.
//   * spike penalty — for established games (8+ days of history), if the
//     biggest of the last 3 days is far above the median of the earlier
//     days, the recent "growth" is a spike that fades within days, so the
//     score is cut.
//
// List length adapts to the week. The score's denominator grows with the
// number of picks, so a long list fails quiet weeks even with the right
// games at the top. The number of games that look like sustained growers
// (minS >= 0.10 and R^2 >= 0.5) tracks the week's breakout count: about
// twice as many candidates as breakouts in the practice data, and zero in
// weeks where nothing broke out. So the list takes half the candidate
// count (at least 2, at most 10), and is empty when there are no
// candidates — an empty list is the only way to pass a no-breakout week.
//
// Node 22, standard library only, deterministic: no randomness, no clock,
// no network. Runs in well under a second on a 340-game snapshot.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// Least-squares fit of y against x = 0..n-1; returns slope and R^2.
function linFit(ys: number[]): { slope: number; r2: number } {
  const n = ys.length;
  if (n < 2) return { slope: 0, r2: 0 };
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += ys[i];
    sxx += i * i;
    sxy += i * ys[i];
  }
  const den = n * sxx - sx * sx;
  if (den === 0) return { slope: 0, r2: 0 };
  const slope = (n * sxy - sx * sy) / den;
  const icept = (sy - slope * sx) / n;
  const my = sy / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - my) * (ys[i] - my);
    const r = ys[i] - (icept + slope * i);
    ssRes += r * r;
  }
  return { slope, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

type Scored = { id: string; score: number; minS: number; r2: number };

function scoreGame(g: Game): Scored {
  const d = g.daily_visits;
  const n = d.length;
  const logD = d.map((v) => Math.log(v + 1));
  const half = Math.max(1, Math.floor(n / 2));
  const first = linFit(logD.slice(0, half));
  const second = linFit(logD.slice(half));
  const whole = linFit(logD);
  const minS = Math.min(first.slope, second.slope);
  const last3 = mean(d.slice(-3));
  const fav = g.favorites / Math.max(1, g.visits);

  // Spike check: biggest of the last 3 days vs the median of the days
  // before them. Only for established games; new launches have too
  // little history for a median to mean anything.
  const nz = d.filter((v) => v > 0).length;
  let spike = 0;
  if (nz >= 8 && n > 3) {
    const base = median(d.slice(0, n - 3));
    const peak = Math.max(...d.slice(-3));
    spike = Math.log(Math.max(1, peak) / Math.max(1, base));
  }

  const score =
    Math.log(last3 + 1) +
    5 * Math.min(minS, 0.28) +
    4 * whole.r2 +
    fav +
    0.02 * g.avg_session_min -
    0.8 * Math.max(0, spike - Math.log(6));
  return { id: g.id, score, minS, r2: whole.r2 };
}

function rankSnapshot(text: string): string[] {
  const snap = JSON.parse(text) as { games: Game[] };
  const eligible = (snap.games ?? []).filter((g) => g.visits < 25000);
  const scored = eligible.map(scoreGame);

  // How many games look like sustained growers? About twice the true
  // breakout count in practice, zero in no-breakout weeks.
  const candidates = scored.filter((s) => s.minS >= 0.1 && s.r2 >= 0.5).length;
  if (candidates === 0) return [];
  const k = Math.max(2, Math.min(10, Math.round(candidates * 0.5)));

  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return scored.slice(0, Math.min(k, scored.length)).map((s) => s.id);
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outputDir, { recursive: true });
  for (const name of readdirSync(inputDir)) {
    if (!name.endsWith(".in")) continue;
    const text = readFileSync(join(inputDir, name), "utf8");
    const ranked = rankSnapshot(text);
    writeFileSync(
      join(outputDir, `${name.slice(0, -3)}.out`),
      JSON.stringify({ ranked }) + "\n",
    );
  }
}

main();
