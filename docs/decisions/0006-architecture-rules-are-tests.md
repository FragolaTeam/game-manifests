# 0006 Architecture rules are tests, not prose

**Decision.** Every architectural rule that can be checked from source text or committed data is a `node:test` file run by
`npm test`. There is no separate linter, no extra CI job, no new dependency.

**Why.** `npm test` gates every publishing run (first step of the `update` job), every pull request (`check` job) and every local
change, for humans and agents alike. Static checks over source text take milliseconds and cannot flake. A failure message names the offender and
the fix.

| Rule | Test |
|------|------|
| `config` <- `scripts/lib` <- generators; validator imports no project code | `test/architecture.test.js` |
| No require cycles | `test/fitness.test.js` |
| Network only in `safe_fetch`; child processes only in the validator; file writes only in `save_manifest` (plus the validator and the repair tool); `process.exit`/`argv` not in `scripts/lib`; `process.exitCode` only in `save_manifest` | `test/fitness.test.js` ("confined: ...") |
| No unused imports | `test/fitness.test.js` |
| Public exports are never removed; a new `scripts/lib` module must be registered in `PUBLIC` | `test/fitness.test.js` |
| Committed manifests pass the publishing gate, versions are unique and newest first, sizes are digit strings, they match `config/games.json` | `test/manifests.test.js` |
| Tests never use the real network (`fetch` is replaced by a thrower via `--require`) | `test/support/no_network.js` |
| Preload outcomes = their documentation | `test/preload_outcome.test.js` |
| Docs are reachable, links and paths exist, no dependencies | `test/docs.test.js` |
| Coverage floor on `scripts/**` and the validator (92.9 % lines when set; floor 90 / 83 / 83) | `npm run coverage` (pull request job, see below) |
| The publishing job never runs in pull request pipelines; the pull request jobs never publish | `test/ci.test.js` |

**Consequences.**
- To allow something a rule forbids, change the rule in the same commit and say why in review; do not work around it.
- A rule needs a failing example. When adding one, break the code on purpose once and see it fail.
- `npm run coverage` runs in pull requests as `coverage` with `continue-on-error`, never in the publishing job: its
  `--test-coverage-*` flags were only verified on Node 22, and a broken flag there would stop manifest publishing. Remove
  `continue-on-error` once it has passed on `node:24`; raise the floor when coverage grows.
- The checks are regex-based on comment-stripped source (`test/support/source.js`). If one ever false-positives on a string,
  fix the helper rather than adding an exception list.

**Not done on purpose.** Type checking (needs `tsc` and `@types/node`, see ADR 0005), complexity or file-size limits
(arbitrary thresholds, high false-positive rate), a linter.
