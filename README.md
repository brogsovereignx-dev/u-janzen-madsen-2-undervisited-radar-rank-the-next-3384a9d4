# Undervisited Radar: Rank the Next Roblox Breakout

A program that reads one snapshot of Roblox game records and writes a ranked
shortlist (at most 10 ids) of the games under 25,000 visits most likely to pass
100,000 visits within the 30 days after the snapshot.

## How it works

The forecaster was fitted on the 12 public practice snapshots, which ship
their outcomes. Three ideas do most of the work:

1. **Read the week, not just the game.** The median drift of daily visits
   across the whole platform separates the kinds of week: no-breakout weeks
   drift down hardest, quiet weeks a little, normal weeks stay flat, viral
   weeks drift up. The kind of week sets how many breakouts to expect, which
   decides how long the answer list should be — short lists in quiet weeks
   (extra picks only dilute the score), up to 10 in viral weeks, and an empty
   list when the week looks like a no-breakout week, where that is the only
   passing answer.
2. **Forecast each game with a spike-robust trend.** Daily counts are
   winsorised at 2.5x the game's own median, because one-day spikes fade
   within days and must not set the level. Growth is measured twice — over
   the whole history and over the most recent days — and combined by
   geometric mean, so a jump that already levelled off is not mistaken for
   ongoing growth. The recent level is projected 30 days out, growing for
   21 days and then flat.
3. **Staying power adjusts the forecast.** A higher share of visits that
   became favourites and a longer average session both lift a game's
   projected total. Very new games (under 3 days of history) have no trend
   to measure, so they are scored from their latest daily count alone.

The list length is chosen to maximise the expected discounted score under
the estimated breakout probabilities and the expected number of breakouts.

## Running it

Node 22, standard library only, deterministic, no network:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=input MAKEFUN_OUTPUT_DIR=out node main.ts
```

In the grader, `/input` holds one `<id>.in` per run and the answer is written
to `/output/<id>.out` as `{"ranked": [...]}`.

## Local grade

From the unpacked kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repository> --driver process
```
