# Faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/kinoy-1/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/kinoy-1/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Bounty: [diff-speed-01-run-20261126 on make.fun](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for `makefun-diff` 1.0.0: `solve.js` returns, for every
input `{ old, new }`, exactly the patch makefun-diff returns — as one JSON
string — but with less CPU time.

## How it wins

100% identical to makefun-diff on every case AND faster than the baseline,
through optimizations that do not change the semantics:

- every line is interned to an integer id, so the diff compares integers,
  never strings;
- Myers's search runs on integer arrays with its V-vectors in `Int32Array`s
  (one per edit depth, kept for exact backtracking);
- fast paths for identical texts and for the common line prefix/suffix;
- the patch string is built as an array joined once, never by concatenation
  in a hot loop.

The search itself is the reference search, unchanged: furthest-into-old
wins per diagonal, deletion wins ties, no move past either text's end, no
edge-diagonal pruning, every run of equal lines followed as far as it goes,
first path to both ends is the script. Hunks, context (3 lines), `%` markers
for lines without a trailing newline, and the `makefun-diff/1` header are
all reproduced exactly.

## Layout

- `solve.js` — the entry: dependency-free ES module, `run(input)`.
- `main.ts` — the harness driver: reads `/input/cases.json`, answers each
  case with `run`, writes `/output/answers.json`.
- `vendor/makefun-diff/` — the house reference (makefun-diff 1.0.0, MIT)
  kept for comparison, with its LICENSE, NOTICE and SOURCE.txt unchanged.

## License

MIT — see `LICENSE`.
