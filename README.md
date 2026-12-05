# Undervisited Radar: Rank the Next Roblox Breakout

Entry for the make.fun bounty
`u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4` ($500).

## What it does

`main.ts` reads one snapshot of Roblox game records from the input
directory (`MAKEFUN_INPUT_DIR`, default `/input`) and writes a ranked list
of at most 10 eligible game ids — games under 25,000 total visits — to the
output directory (`MAKEFUN_OUTPUT_DIR`, default `/output`). The list is the
set of games the program expects to pass 100,000 visits within the 30 days
after the snapshot, likeliest first.

## How it ranks

A breakout is driven by growth that is already under way, so each game is
scored on the shape of its last 14 daily visit counts:

- **Sustained growth.** The log-linear slope of daily visits in the first
  half of the window and in the second half; the smaller of the two is the
  growth rate the game sustained in both halves. Games that only spiked in
  one half do not count as growers. The score clips this slope at 0.28/day:
  the fastest apparent growers in the practice data were one-day spikes
  that faded, not breakouts.
- **Smoothness.** The R² of the log-linear fit over the whole window.
  Steady exponential growers fit a straight line in log space; spiky or
  noisy games do not, and they rarely break out.
- **Level.** The log of the mean of the last 3 days — a growing game still
  needs a base of daily visits to reach 100,000 in 30 days.
- **Staying power.** The share of visits that became favorites, plus a
  small term for average session length.
- **Spike penalty.** For established games (8+ days of history), if the
  biggest of the last 3 days is far above the median of the earlier days,
  the recent "growth" is a spike that fades within days, so the score is
  cut.

## How long the list is

The list length adapts to the week, because the score's denominator grows
with the number of picks: a long list fails quiet weeks even with the
right games at the top. The number of games that look like sustained
growers (sustained slope ≥ 0.10 and R² ≥ 0.5) tracks the week's breakout
count — about twice as many candidates as breakouts in the practice data,
and zero in weeks where nothing broke out. The list therefore takes half
the candidate count (at least 2, at most 10), and is empty when there are
no candidates: an empty list is the only way to pass a week where nothing
broke out.

## Local result

Graded with the kit's own local grader on the 13 public examples
(`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process`):
all 13 pass — the brief example plus all 12 practice snapshots (3 quiet, 3
normal, 3 viral, 3 no-breakout) at the 0.4 bar, total DCG 8.27 across the
12 practice snapshots.

## Running it

Node 22, standard library only, deterministic (no randomness, no clock, no
network). One run per snapshot, well under the 2-second time cap.

```sh
MAKEFUN_INPUT_DIR=examples/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```
