# 0003 Preload lives in `extra.preload`, refreshed every run

**Decision.** The pre-download package is not a `game_versions` entry. It is rebuilt on every run, also when no new version
was added, and is `{}` when none is announced.

**Why.** It appears, changes and disappears independently of the live version, and must never be able to delete or
corrupt version history. A failing preload call keeps the previous preload only while it is still newer than live.

**Consequence.** Preload logic must not touch `game_versions`. Every outcome is named and documented.

**Enforced by.** `test/preload_outcome.test.js` (each outcome, and docs table equals `PRELOAD_OUTCOME`), validator
`checkPreload`.
