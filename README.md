[![make.fun](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/stellamakefun/roblox-undervisited-radar/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/stellamakefun/roblox-undervisited-radar/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

# Undervisited Radar: Rank the Next Roblox Breakout

A program that reads one snapshot of Roblox game records and ranks the
under-25,000-visit games most likely to pass 100,000 visits within the
following 30 days.

## Run

```sh
node main.ts
```

The program reads the snapshot from `/input/<id>.in` (or from the path
given as the first argument) and writes `{"ranked": [...]}` to
`/output/<id>.out` (or the path given as the second argument). It needs no
network and no arguments, and its output is deterministic.

## Method

Each eligible game gets a projected 30-day total: its current visits plus a
level (the median of its last 7 active days) grown at a heavily shrunk daily
log-growth rate. The rate comes from a winsorised log-linear fit over the
game's active days, blended with a prior driven by the platform-wide drift
(the median log-slope across all games in the snapshot) and by staying-power
signals (favorites share and session length). New launches with at most 4
days of history ignore their noisy short slope and use a prior instead,
raised when the series is rising and cut when it is falling. A one-day spike
that fades is detected from its post-peak decay and projected with that
decay, not with growth.

Picks are the games whose projected total clears a drift-dependent bar, with
the list capped by week kind (3 picks in a falling week, 5 in a flat week,
10 in a rising week), because extra picks cost NDCG. A week whose platform
drift is far negative and whose best candidate is weak is answered with an
empty list: a no-breakout week scores 1 only on an empty list.

## Results on the public examples

All 13 dev cases pass: the worked example scores 1.0, the 12 practice
snapshots score 0.47–1.0 (bar 0.4), for a dev total of 100 points.
