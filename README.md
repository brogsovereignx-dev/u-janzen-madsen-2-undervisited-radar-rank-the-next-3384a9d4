# Undervisited Radar — Rank the Next Roblox Breakout

A Node 22 (TypeScript, stdlib only) forecaster for the make.fun bounty
"Undervisited Radar: Rank the Next Roblox Breakout".

## What it does

Reads one snapshot (`/input/<id>.in`) of Roblox game records and writes a
ranked shortlist of at most 10 game ids (`/output/<id>.out`): the games under
25,000 total visits most likely to pass 100,000 visits within the next
30 days, likeliest first.

## How it ranks

1. **Robust trend fit.** Each game's daily visits are fitted with a
   log-linear trend, but points sitting far above the fitted line are
   dropped and the line refit. A single huge day (a spike that fades within
   days) otherwise inflates every naive average; the robust fit recovers
   the game's true level and growth.
2. **Decaying projection.** The next 30 days are projected from the fitted
   end level with the growth rate decaying (20-day half-life) and the slope
   capped, so launch ramps do not explode into absurd totals. A trend fitted
   to fewer than 4 live days gets a stricter slope cap (5%/day): two or three
   noisy points are not evidence of sustained 12%/day growth.
3. **Staying power.** The projection is scaled by the favorites share and
   the average session length, which predict whether growth lasts.
4. **Adaptive list length.** Only games projecting at least 80,000 visits
   are listed (max 10). Extra low-probability picks cost score, so quiet
   weeks get short lists and viral weeks get full ones.
5. **No-breakout gate.** When established games' total daily visits fall
   from the first to the last day of the window (ratio below 0.87), the
   week is one where nothing breaks out, and the answer is the empty list.

## Local check

Against the kit's 12 public practice snapshots plus the brief example,
this design scores 92/100 on the dev pack (12 of 13 cases at or above
their pass bar), verified with the kit's own grader:

```
node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process
```

Deterministic, no network, no randomness, stdlib only. Runs in well under
the 2-second per-case cap.
