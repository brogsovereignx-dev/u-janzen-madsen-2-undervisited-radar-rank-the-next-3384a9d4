# Undervisited Radar — Rank the Next Roblox Breakout

Entry for `u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4`
(make.fun, $500, 15 paid places).

One program, `main.ts`, Node 22, standard library only. It reads a snapshot of
Roblox game records from `/input/<id>.in` and writes a ranked shortlist of at
most 10 game ids to `/output/<id>.out` — the games under 25,000 total visits
most likely to pass 100,000 visits within the following 30 days.

## Method

Written from scratch in this session. The hidden snapshots are simulated, so
the model was designed and fitted on the kit's 12 public practice snapshots
(2,644 eligible games, 72 breakouts) plus the brief's example:

1. **Week kind first.** The whole platform's daily visits drift up in a viral
   week, sit flat in a normal week, drift down in a quiet week, and are
   weakest in a week where nothing breaks out. The platform trend
   (last-3-days / first-3-days of total daily visits) separates the
   no-breakout practice weeks cleanly (≤ 1.05) from every breakout week
   (≥ 1.14). When the trend says the week is dead, the answer is the empty
   list: on a no-breakout week an empty list scores 1 and any pick scores 0.
2. **Per-game score.** A logistic model over 28 features per eligible game:
   recent level (last-3-days mean), log-linear growth slope over the 14 daily
   counts and over the last 5, growth steadiness (share of day-over-day
   rises, spike ratio, fit residual), staying power (favorites share capped
   at 0.10, session length capped at 20 min — both saturate in the data),
   age, and physics features: the sustained daily growth rate a game would
   need to reach 100,000 visits in 30 days from its current level, and the
   margin of its observed slope over that required rate. Pure exponential
   extrapolation overestimates the future ~10x (most growth spurts fade), so
   the model learns persistence from steadiness and staying power instead of
   trusting the slope alone.
3. **New launches.** Games with fewer than 4 nonzero days get neutral priors
   for the slope features — a slope over 1–3 noisy days means nothing — and
   are carried by their launch level.
4. **Pick count by week kind.** Viral 10, normal 8, quiet 4, dead 0, and only
   games with modelled probability ≥ 0.08. The score's denominator grows with
   every extra pick past the number of breakouts, so on quiet weeks (2–4
   breakouts) a short, sharp list beats a long hopeful one.

Deterministic: pure floating-point math, no randomness, no clock, no network,
so two runs write byte-identical output. About 170 ms per case locally,
far under the 2-second cap.

## Results on the public examples

Scored with the kit's own checker (`examples/reference/checker/pack/main.ts`):

| case | kind | score | bar | result |
|------|------|-------|-----|--------|
| ex1  | example | 1.0000 | 1.0 | pass |
| p01  | quiet | 0.2463 | 0.4 | fail |
| p02  | quiet | 0.4415 | 0.4 | pass |
| p03  | quiet | 0.7654 | 0.4 | pass |
| p04  | normal | 0.4923 | 0.4 | pass |
| p05  | normal | 0.4884 | 0.4 | pass |
| p06  | normal | 0.4974 | 0.4 | pass |
| p07  | viral | 0.7027 | 0.4 | pass |
| p08  | viral | 0.8701 | 0.4 | pass |
| p09  | viral | 0.7850 | 0.4 | pass |
| p10  | none | 1.0000 | 0.4 | pass |
| p11  | none | 1.0000 | 0.4 | pass |
| p12  | none | 1.0000 | 0.4 | pass |

92 / 100 dev points. Leave-one-case-out evaluation of the same model and
pick rule (each case scored by a model trained on the other 11): 88 / 96
practice points — the model generalises across weeks, it is not fitted to
any single snapshot. The one weak spot is 2-breakout quiet weeks (p01),
where both breakouts are near-invisible: a declining 3-day launch and a
near-cap game with a low favorites share.

## Local check

```sh
mkdir -p /tmp/in /tmp/out
cp <kit>/examples/input/p07.in /tmp/in/
MAKEFUN_INPUT_DIR=/tmp/in MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
node <kit>/examples/reference/checker/pack/main.ts \
  <kit>/examples/input/p07.in <kit>/examples/reference/p07.out /tmp/out/p07.out
```

Or the kit's own grade:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
