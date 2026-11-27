# diff-speed-20261127

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/helloworld-x3/diff-speed-20261127/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/helloworld-x3/diff-speed-20261127/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` returns, for every `{ old, new }` input, exactly the patch makefun-diff 1.0.0 returns, and `main.ts` answers every case in `/input/cases.json` into `/output/answers.json`.

How it is faster: every line is numbered once, so the search compares small integers instead of re-reading lines, and the Myers search keeps one number per cell — the furthest old line reached on each diagonal at each depth — in a flat Int32Array, rebuilding the winning script from those numbers afterwards instead of keeping a linked list of edit components behind every path it tries. Same search order, same tie-break, same patch.

Verified against makefun-diff 1.0.0 on the kit's practice set and on 170 generated and hand-built cases (CRLF texts, texts with no final newline, empty and identical texts, repeated and moved lines): byte-identical answers throughout. On the practice set it runs about 5x faster than the house baseline.
