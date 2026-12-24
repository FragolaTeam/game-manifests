# 0004 Sequential generators, no in-run cache

**Decision.** Games and requests run one at a time; nothing is cached or parallelised.

**Why.** Gentler on the vendor APIs, logs never interleave, each game fails on its own. A cache would couple games to each
other's failures, and its benefit has not been measured. Worst-case time is derived in `docs/SIDE_EFFECTS.md`.

**Consequence.** Before adding concurrency or a cache, measure and update `docs/SIDE_EFFECTS.md`. One writer per manifest
file at a time (the "stale `existing`" rule there).

**Enforced by.** Nothing automatic; `test/config.test.js` only guarantees one file per game.
