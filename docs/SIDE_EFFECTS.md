# Side effects and concurrency

This repository is a batch pipeline, not a long-running app: every generator is a short-lived `node` process run
sequentially by CI. The inventory below says where each side effect lives, who owns it, and what protects it.

## Inventory

| Kind | Where | Scope / owner | Protection |
|------|-------|---------------|------------|
| Network (GET, read-only POST `getPatchBuild`) | `scripts/lib/safe_fetch.js` only | one request at a time, awaited | https + host allowlist on every hop, 20 s timeout per fetch, 3 retries with backoff (429/5xx/network), size cap. POST is retried, so **only read-only POSTs may use it** |
| Response bodies | `safe_fetch.js` | released by the client | read to the cap, or cancelled when discarded (5xx, 4xx, redirect hop) (test) |
| Timers | `AbortSignal.timeout` per fetch, `sleep` between retries | per request | nothing outlives the request; no `setInterval` |
| File writes | `scripts/lib/save_manifest.js` only (generators: manifests and `indexes/`), validator (`git checkout`, `unlink`) | staging dir `scripts/generated/` (git-ignored) | temp file + rename: a failed write never truncates or replaces the previous manifest (test) |
| Process state | `process.exitCode = 1` in `saveManifest` | the one place a generator reports failure | documented; `saveManifest` also resolves `true`/`false` |
| Publishing | `.github/workflows/update-manifests.yml` (`git push`, pull request) | CI job | `concurrency` serialises runs; fetch + rebase + non-force push, so a concurrent push fails the job instead of being overwritten |
| Persistence of state between runs | the manifests themselves (`loadExisting`) | read once per game, before the network calls | one writer at a time (above); no other cache or store |

## Not present (verified by search, so nothing to clean up)

Event listeners, subscriptions, `setInterval`, module-level mutable state, caches, `Promise.all`/parallel requests, long-lived
connections, import-time side effects (generators run only under `require.main === module`, tested).

## Concurrency model

- Within a run everything is sequential (`for ... await`): games one after another, requests one after another. There is no
  shared mutable state to race on, and logs of different games never interleave.
- Different games write different files (`config/games.json` keeps one `file` per game), so even a manual parallel run
  cannot write the same path.
- Across runs, the `auto-update-manifests` concurrency group queues runs. A push that loses a race is rejected by git, which
  fails the job; the next schedule recomputes from the new HEAD.
- Stale data: `existing` is read before the network calls and merged after. That is safe only because of the single-writer
  rule above; do not run two generators for the same game at once.
- Cancellation: there is none inside a process (the job `timeout-minutes: 30` kills it). A killed job loses only the
  staging directory, because nothing is moved to the manifests checkout or pushed before every generator has finished.

## Worst-case time (derived from the code, not measured against the real APIs)

One request that always times out costs 4 attempts x 20 s + 3.5 s backoff = about 84 s (more only if the vendor keeps
redirecting). A game stops at its first failed required request, so one hung vendor cannot consume the 30 minute budget
by itself; preload failures are caught per game and add at most the same cost each.

## Deliberately left as is

- **No in-run cache.** HoYo `getGames` is requested once per game and `getAllGameBasicInfo` once per game and launcher language (`ASSET_LANGUAGES`); Kuro reads one background file per language, also when the version is already published. A cache would couple games to
  each other's failures and the saving is unmeasured; revisit only with numbers.
- **`allowed_hosts.json` is read on every request** (small synchronous read). Not measured as a cost; caching it would
  only add staleness.
- **Validator edge cases** (`git show` failure treated as "new file", `unlink` errors ignored): only reachable with a broken
  git or file permissions inside CI, and the job fails earlier in those cases. Not changed.
- **Duplicate error line**: a failed request is logged by `safe_fetch` and again by `saveManifest` (observable output).
