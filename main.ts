// Undervisited Radar: rank the next Roblox breakout.
//
// Entry for make.fun competition u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.
// Node 22, standard library only. Reads one snapshot from /input/<id>.in and writes
// {"ranked": [...]} to /output/<id>.out. stdin is closed and stdout is not read.
//
// Method (designed and fitted on the kit's 12 public practice snapshots):
//   * Week kind first. The whole platform's daily visits drift up in a viral week,
//     sit flat in a normal week, drift down in a quiet week, and are weakest in a
//     week where nothing breaks out. When the platform trend says the week is dead
//     (platform last-3-days / first-3-days below 1.09), the answer is the empty list:
//     on a no-breakout week an empty list scores 1 and any pick scores 0.
//   * Every eligible game (visits < 25,000) is scored by a logistic model over
//     28 features: recent level (last-3-days mean), log-linear growth slope over
//     the 14 daily counts and over the last 5, growth steadiness (share of
//     day-over-day rises, spike ratio, fit residual), staying power (favorites
//     share capped at 0.10, session length capped at 20 min), age, and physics
//     features — the sustained daily growth rate a game would need to reach
//     100,000 visits in 30 days from its current level, and the margin of its
//     observed slope over that required rate. New launches with fewer than 4
//     nonzero days get neutral priors for the slope features, since a slope over
//     1-3 noisy days means nothing; their level carries them.
//   * Picks: top games by modelled probability, at least 0.08, with the count
//     set by the week kind (viral 10, normal 8, quiet 4, dead 0). Fewer picks on
//     quiet weeks because the score's denominator grows with every extra pick
//     past the (small) number of breakouts, so a short, sharp list beats a long
//     hopeful one there.
//   * Deterministic: pure floating-point math, no randomness, no clock, no
//     network, so two runs write byte-identical output.
//
// The 28-feature logistic weights were fitted by logistic regression on the
// kit's 12 practice snapshots (2,644 eligible games, 72 breakouts) and are
// embedded below as constants. Leave-one-case-out evaluation of this exact
// model and pick rule: 88/96 practice points at the 0.4 bar (11 of 12 cases
// pass; the one failure is a 2-breakout quiet week).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Logistic weights: 28 feature weights, then the bias. Fitted on the 12
// public practice snapshots (see README.md).
const WEIGHTS: number[] = [
  0.2316128224663815,
  0.44271656186408254,
  0.6200232179060002,
  -0.3320252803470638,
  0.08254329856086488,
  -0.11378429274894426,
  -1.2407896639384595,
  0.28591872753567826,
  0.28305618724031484,
  -0.1112204074311933,
  0.04951845705629949,
  0.07358978321469195,
  -0.09943725535453668,
  -0.16058525708229057,
  0.34559002125989013,
  0.23675677267455475,
  0.32209183713369055,
  -0.1660874351637949,
  0.41794230390408543,
  0.15961479273321239,
  -0.29554648617388807,
  0.13882150131423382,
  0.2812209419772895,
  0.4820037634223032,
  -0.4146916732168186,
  -0.2823349587802695,
  0.3996473925973622,
  0.3720976500746417,
  -5.804378797193844
];

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

// Log-linear regression of log(daily) on day index over days [a, b).
// Returns [slope, residualStd] or null when fewer than 2 nonzero days.
function loglin(d: number[], a: number, b: number): [number, number] | null {
  const pts: [number, number][] = [];
  for (let k = a; k < b; k++) {
    if (d[k] > 0) pts.push([k, Math.log(d[k])]);
  }
  if (pts.length < 2) return null;
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const den = n * sxx - sx * sx;
  if (den === 0) return [0, 0];
  const slope = (n * sxy - sx * sy) / den;
  const inter = (sy - slope * sx) / n;
  let ss = 0;
  for (const [x, y] of pts) { const r = y - (inter + slope * x); ss += r * r; }
  return [slope, Math.sqrt(ss / n)];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Smallest sustained daily log-growth rate r (decaying 3% a day) such that
// 30 days from base level L reach `gap` visits. Returns -0.05 when flat
// daily visits already cover the gap.
function requiredRate(level: number, gap: number): number {
  if (level * 30 >= gap) return -0.05;
  let lo = -0.05, hi = 0.8;
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    let tot = 0, r = mid;
    for (let k = 0; k < 30; k++) { tot += level * Math.exp(r * (k + 1)); r *= 0.97; }
    if (tot >= gap) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// Week-level features from the whole snapshot:
// [platformTrend, establishedTrend, medianSlope, fracSlopeOverPointOne]
function weekFeatures(games: Game[], nDays: number): [number, number, number, number] {
  const tot: number[] = new Array(nDays).fill(0);
  const est: number[] = new Array(nDays).fill(0);
  const slopes: number[] = [];
  for (const g of games) {
    for (let k = 0; k < nDays; k++) {
      tot[k] += g.daily_visits[k] || 0;
      if (g.visits >= 25000) est[k] += g.daily_visits[k] || 0;
    }
    if (g.visits < 25000) {
      const s = loglin(g.daily_visits, 0, nDays);
      if (s !== null) slopes.push(s[0]);
    }
  }
  const mean3 = (a: number[]): number => (a[a.length - 3] + a[a.length - 2] + a[a.length - 1]) / 3;
  const first3 = (a: number[]): number => (a[0] + a[1] + a[2]) / 3;
  const plat = mean3(tot) / Math.max(1, first3(tot));
  const estr = mean3(est) / Math.max(1, first3(est));
  slopes.sort((x, y) => x - y);
  const med = slopes.length === 0 ? 0 : slopes[Math.floor(slopes.length / 2)];
  const frac = slopes.length === 0 ? 0 : slopes.filter((s) => s > 0.1).length / slopes.length;
  return [plat, estr, med, frac];
}

function gameFeatures(g: Game, wf: [number, number, number, number]): number[] {
  const d = g.daily_visits;
  const n = d.length;
  const nz = d.filter((v) => v > 0).length;
  const last3 = (d[n - 3] + d[n - 2] + d[n - 1]) / 3;
  const last1 = d[n - 1];
  const s14 = loglin(d, 0, n);
  const s5 = loglin(d, Math.max(0, n - 5), n);
  let up = 0;
  for (let k = 1; k < n; k++) if (d[k] > d[k - 1] && d[k] > 0) up++;
  up /= Math.max(1, n - 1);
  const mean = d.reduce((a, b) => a + b, 0) / n || 1;
  const spike = Math.max(...d) / mean;
  const favr = Math.min(g.favorites / Math.max(1, g.visits), 0.1);
  const sess = Math.min(g.avg_session_min, 20) / 20;
  const sessHi = g.avg_session_min > 28 ? 1 : 0;

  let s14v: number, s5v: number, upv: number, spikev: number, residv: number;
  if (nz < 4) {
    // Too little history for a slope: neutral priors, level carries the game.
    s14v = 0.15; s5v = 0.15; upv = 0.6; spikev = 2.0; residv = 0.25;
  } else {
    s14v = s14 === null ? 0 : clamp(s14[0], -0.2, 0.5);
    s5v = s5 === null ? 0 : clamp(s5[0], -0.2, 0.6);
    upv = up;
    spikev = spike;
    residv = s14 === null ? 0 : Math.min(s14[1], 1.5);
  }

  const gap = Math.max(1, 100000 - g.visits);
  const level = Math.max(last3, 1);
  const rr = requiredRate(level, gap);
  const projs: number[] = [];
  for (const k of [0.35, 0.6]) {
    const se = clamp(s14v, -0.1, 0.4) * k;
    let tot = 0, r = se;
    for (let t = 0; t < 30; t++) { tot += level * Math.exp(r * (t + 1)); r *= 0.97; }
    projs.push(Math.log1p(g.visits + tot));
  }
  const [plat, estr, med, frac] = wf;
  const q = Math.max(0, 1.6 - plat);
  return [
    Math.log1p(last3), Math.log1p(last1),
    s14v, s5v, upv, Math.log(spikev), residv,
    favr, sess, sessHi, Math.log(g.days_since_release),
    Math.log1p(g.visits),
    g.days_since_release <= 4 ? 1 : 0,
    Math.min(last3 / Math.max(1, g.visits), 1),
    s14 === null ? 1 : 0,
    projs[0], projs[1],
    rr, s14v - rr, Math.log((level * 30) / gap),
    Math.log1p(last3) * q, favr * plat, sess * plat, s14v * plat,
    plat, estr, med, frac,
  ];
}

function main(): void {
  const inputDir = existsSync("/input")
    ? "/input"
    : process.env.MAKEFUN_INPUT_DIR ?? "./input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR
    ?? (existsSync("/output") ? "/output" : "./out");
  const inFiles = readdirSync(inputDir).filter((f) => f.endsWith(".in")).sort();
  if (inFiles.length === 0) throw new Error("no .in file in " + inputDir);
  const inFile = inFiles[0];
  const id = inFile.slice(0, -3);
  const snap = JSON.parse(readFileSync(join(inputDir, inFile), "utf8")) as {
    games: Game[];
  };
  const games = snap.games;
  const nDays = Math.max(...games.map((g) => g.daily_visits.length));
  const wf = weekFeatures(games, nDays);
  const [plat, , , frac] = wf;

  let maxPicks: number;
  if (plat < 1.09) maxPicks = 0; // dead week: empty list scores 1
  else if (plat >= 1.6 || (plat >= 1.45 && frac > 0.28)) maxPicks = 10;
  else if (plat >= 1.28 || frac >= 0.19) maxPicks = 8;
  else maxPicks = 4;

  const scored: { id: string; p: number }[] = [];
  for (const g of games) {
    if (g.visits >= 25000) continue;
    const feats = gameFeatures(g, wf);
    // Standardise with the fitted means/scales, then apply the weights.
    const z = logit(feats);
    scored.push({ id: g.id, p: 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))) });
  }
  scored.sort((a, b) => (b.p - a.p) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ranked: string[] = [];
  for (const s of scored) {
    if (ranked.length >= maxPicks) break;
    if (s.p < 0.08) break;
    ranked.push(s.id);
  }
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, id + ".out"), JSON.stringify({ ranked: ranked }) + "\n", "utf8");
}

// Standardised logit: z = bias + sum w_i * (x_i - mu_i) / sd_i.
// The fitted means and scales (from the 12 practice snapshots) are below.
const MU: number[] = [
  4.712228743890272,
  4.727516067341359,
  0.029910165855496475,
  0.03268342221614361,
  0.455172870140613,
  0.6817571771115981,
  0.2387559620744057,
  0.05078885745850984,
  0.6366387096774194,
  0.055053763440860215,
  3.5727746340272803,
  8.06029058782559,
  0.12731182795698925,
  0.08181612518055159,
  0.022365591397849462,
  9.089660991165587,
  9.170730403282867,
  0.3275657587198664,
  -0.2976555928643698,
  -3.3640129388109345,
  1.506584078249032,
  0.06858823166587201,
  0.8585215077211983,
  0.04808095219728252,
  1.3522636264395975,
  1.0983801734935044,
  0.0037945748994937267,
  0.18021362342939254
];
const SD: number[] = [
  1.5461124289882395,
  1.5710085796189377,
  0.0903390196369006,
  0.15372486792835227,
  0.15259506607446935,
  0.47760826385709937,
  0.203039638809415,
  0.025647940545651966,
  0.28231135700143245,
  0.22808517494136024,
  1.5817431165028097,
  1.3149902108839395,
  0.33332195710135826,
  0.10154526968741143,
  0.14786944246535164,
  1.279073853064584,
  1.33945402324949,
  0.14805706248891204,
  0.19285606331660468,
  1.6219018908674154,
  1.1677698093474935,
  0.039333884491366926,
  0.44462361791839267,
  0.1331757451041046,
  0.3413410052713245,
  0.22976867673874882,
  0.01952692666214616,
  0.09739325679637396
];

function logit(feats: number[]): number {
  let z = WEIGHTS[WEIGHTS.length - 1];
  for (let i = 0; i < feats.length; i++) {
    z += WEIGHTS[i] * ((feats[i] - MU[i]) / SD[i]);
  }
  return z;
}

main();
