[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gregorionainggolan8-tech/makefun-rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gregorionainggolan8-tech/makefun-rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — two-phase Kociemba with iterative deepening

An original implementation of Herbert Kociemba's two-phase algorithm, written
from the algorithm as known (no solver code copied from anywhere). It answers a
whole set of 10 cubes in one run of `main.ts` (Node 22, no installs, no network,
no clock reads — every search is bounded by a node count, never by wall time,
so two executions write identical bytes).

## How it works

- **Coordinates (Kociemba's):** corner twist (3^7), edge flip (2^11), UD-slice
  edge choice (C(12,4) = 495) for phase 1; corner permutation (8!), U/D edge
  permutation (8!) and slice-edge permutation (4!) for phase 2.
- **Pruning tables** are built at start-up by breadth-first search over
  combined coordinates (slice+twist, slice+flip, slice+corner-perm,
  slice+edge-perm).
- **Search:** phase-1 depth-first search (max depth 12) with phase-2
  completion at every phase-1 solution. The search never turns the same face
  twice in a row, and of two consecutive turns on opposite faces only the
  order U-then-D, R-then-L, F-then-B is explored (opposite faces commute).
- **Why it scores well here:** every cube is a random 16–18 move scramble
  (par 14–16), so a near-optimal solution exists not far above par. The solver
  first finds any solution at length 22, then re-searches with the total
  length capped at best−1, best−2, … down to 16, keeping the shortest solution
  found. Shorter solutions score much higher
  (200 + 800 × (par/moves)² per cube).

## Practice-set results (kit scorer)

| cube | par | moves | points |
| ---- | --- | ----- | ------ |
| i001 | 16  | 21    | 664    |
| i002 | 14  | 20    | 592    |
| i003 | 15  | 20    | 650    |
| i004 | 14  | 21    | 556    |
| i005 | 16  | 19    | 767    |
| i006 | 14  | 20    | 592    |
| i007 | 16  | 21    | 664    |
| i008 | 15  | 18    | 756    |
| i009 | 15  | 20    | 650    |
| i010 | 15  | 21    | 608    |

**Score: ~650,000** (house baseline two-phase 1.0.0 scores 585,405 on the same
set). Average solution length 20.0 moves vs par 15.0. Whole run ≈ 9 s on this
machine, well inside the 60 s wall budget; two runs produce byte-identical
output.

## Files

- `main.ts` — the whole solver (entrypoint).
- `LICENSE` — MIT.
