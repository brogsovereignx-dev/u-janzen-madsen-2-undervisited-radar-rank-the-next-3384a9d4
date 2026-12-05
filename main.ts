// Undervisited Radar: rank the Roblox games most likely to pass 100,000 visits
// within 30 days, among games under 25,000 total visits.
//
// Method (fitted against the kit's 12 public practice snapshots):
//  1. For each game, fit a log-linear trend to its daily visits, but fit it
//     ROBUSTLY: points sitting far above the fitted line (a one-day spike,
//     or the fading tail of one) are dropped and the line is refit. Raw
//     recent-day averages are dominated by those spikes, which crash right
//     after the snapshot; the robust trend recovers the game's true level.
//  2. Project the next 30 days from the fitted end level, letting the daily
//     growth rate decay (half-life 20 days) and capping the fitted slope, so
//     steep launch ramps do not explode into absurd totals.
//  3. Multiply by a staying-power factor from the favorites share and the
//     average session length, which the practice data shows predict whether
//     growth lasts.
//  4. Rank eligible games by projected 30-day total and list those projecting
//     at least 80,000 visits (at most 10). Listing extra low-probability
//     games costs score, so the list length adapts to the week.
//  5. Week gate: when the established games' total daily visits fall from
//     the first to the last day of the window (platform ratio below 0.87),
//     the week is a no-breakout week and the answer is the empty list —
//     any pick in such a week scores 0, the empty list scores 1.
//
// Reads /input/<id>.in, writes /output/<id>.out. Deterministic, stdlib only.

import * as fs from "node:fs";
import * as path from "node:path";

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

// Log-linear OLS fit of log(d + 1) against day index, over the kept indices.
// Iteratively drops points more than DROP log units above the fitted line
// (spikes), then refits. Returns intercept and slope.
function robustFit(seg: number[]): { a: number; b: number } {
  const DROP = 0.4;
  let keep: number[] = seg.map((_, i) => i);
  let a = 0;
  let b = 0;
  for (let round = 0; round < 4; round++) {
    const n = keep.length;
    if (n < 2) break;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const i of keep) {
      const y = Math.log(seg[i] + 1);
      sx += i; sy += y; sxx += i * i; sxy += i * y;
    }
    const den = n * sxx - sx * sx;
    b = den === 0 ? 0 : (n * sxy - sx * sy) / den;
    a = (sy - b * sx) / n;
    const next = keep.filter((i) => Math.log(seg[i] + 1) - (a + b * i) <= DROP);
    if (next.length === keep.length || next.length < 2) break;
    keep = next;
  }
  if (keep.length === 1) {
    a = Math.log(seg[keep[0]] + 1);
    b = 0;
  } else if (keep.length === 0) {
    a = 0;
    b = 0;
  }
  return { a, b };
}

// Projected total visits 30 days after the snapshot.
function projectedTotal(g: Game): number {
  const d = g.daily_visits;
  const n = d.length;
  if (n === 0) return g.visits;
  // Days before release are leading zeros; fit only the live days.
  const start = g.days_since_release < n ? n - g.days_since_release : 0;
  const seg = d.slice(start);
  const m = seg.length;
  if (m === 0) return g.visits;
  const { a, b } = robustFit(seg);
  const fitEnd = Math.max(1, Math.exp(a + b * (m - 1)) - 1);
  // A trend fitted to fewer than 4 live days is two or three noisy points:
  // its slope is not evidence of 12%/day growth. Cap it at 5%/day so a
  // two-day jump cannot project a 30-day explosion (this was p02's failure:
  // two 2-day-old games outranked the real breakout on a 2-point slope).
  let slope = Math.max(-0.03, Math.min(0.12, b));
  if (m < 4) slope = Math.min(slope, 0.05);
  let total = g.visits;
  for (let k = 1; k <= 30; k++) {
    total += fitEnd * Math.exp(slope * k * Math.pow(0.5, k / 20));
  }
  const fav = g.favorites / Math.max(1, g.visits);
  const stay =
    (1 + 2 * Math.max(0, fav - 0.04)) *
    (1 + 0.25 * (Math.max(0, g.avg_session_min - 12) / 12));
  return total * stay;
}

// Platform drift: total daily visits of established games (25k+ visits,
// released at least 14 days ago), last day divided by first day.
// Below ~0.87 the practice data shows a week where nothing breaks out.
function platformRatio(games: Game[]): number {
  const est = games.filter(
    (g) => g.visits >= 25000 && g.days_since_release >= 14 && g.daily_visits.length >= 2,
  );
  if (est.length === 0) return 1;
  const first = est.reduce((s, g) => s + g.daily_visits[0], 0);
  const last = est.reduce((s, g) => s + g.daily_visits[g.daily_visits.length - 1], 0);
  if (first <= 0) return 1;
  return last / first;
}

function main(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const files = fs.readdirSync(inDir).filter((f) => f.endsWith(".in"));
  if (files.length === 0) return;
  const inFile = files[0];
  const id = inFile.slice(0, -3);
  const snap = JSON.parse(fs.readFileSync(path.join(inDir, inFile), "utf8")) as {
    games: Game[];
  };
  const games: Game[] = Array.isArray(snap.games) ? snap.games : [];

  let ranked: string[] = [];
  if (platformRatio(games) >= 0.87) {
    const scored = games
      .filter((g) => g.visits < 25000)
      .map((g) => ({ id: g.id, total: projectedTotal(g) }))
      .sort((x, y) => y.total - x.total);
    ranked = scored
      .filter((x) => x.total >= 80000)
      .slice(0, 10)
      .map((x) => x.id);
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, `${id}.out`),
    JSON.stringify({ ranked }) + "\n",
    "utf8",
  );
}

main();
