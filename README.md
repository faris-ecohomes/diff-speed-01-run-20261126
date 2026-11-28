# diff-speed-20261126

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/faris-ecohomes/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/faris-ecohomes/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every `{ old, new }`
case with exactly the patch makefun-diff returns, and `main.ts` is the program
the harness runs (reads `/input/cases.json`, writes `/output/answers.json`).

Speed comes from representation, not a different algorithm: lines are interned
to small integers once, and the greedy Myers search — same diagonals, same
deletion-preferred tie-break, same snakes — runs over one flat `Int32Array` of
furthest-reaching points instead of a linked list of path objects per step.
The winning script is rebuilt by walking that table backwards, so the output
is the reference's script, not merely an equally short one. No heuristic, no
pruning, no shortcut that could change the chosen script.
