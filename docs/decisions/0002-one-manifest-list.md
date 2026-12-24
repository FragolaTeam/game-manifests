# 0002 `repository.json` is the only list of manifests

**Decision.** Staging, moving back, change detection, publishing and validation all read `repository.json` (via `jq`).

**Why.** Upstream kept two hand-written lists. They drifted (`sdsgc_global.json` was in one only), a generator started from
an empty file and silently dropped a version (`docs/ARCHITECTURE.md`, "One list, not two").

**Consequence.** Do not add a second list in CI or scripts. A new manifest needs one entry in `repository.json`.

**Enforced by.** `test/config.test.js` (games, `repository.json` and allowlists agree).
