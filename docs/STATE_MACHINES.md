# State machines

Inventory of the places where behaviour depends on a "state" that is not a type but a combination of flags, nulls
and `if` order. Each row says where the states live, what is pinned by tests, and whether it is explicit in code.

| # | Machine | States / outcomes | Where | Explicit? |
|---|---------|-------------------|-------|-----------|
| 1 | **Preload lifecycle** (per game, every run) | `fresh`, `absent`, `rejected`, `kept-previous`, `dropped` | `decidePreload` in `scripts/hoyo_manifests.js` | **Yes** (`PRELOAD_OUTCOME`, `test/preload_outcome.test.js`) |
| 2 | Preload fetch result | none (`data`/`error` both null), ok (`data`), failed (`error`) | `loadPreload` callers in `scripts/lib/hoyo_sophon.js` | No: two nullable fields instead of one tag |
| 3 | Region loading (`bh3_global`) | primary pending -> primary loaded -> each optional region `loaded` / `skipped` (failed or other version) | `fetchRegionalState` | No: state is `primary === null` plus `r.required` |
| 4 | Kuro update check | `up-to-date` (stop after launcher index and background files; the entry's assets are refreshed) / `new version` (download index files) | `fetchGameState` + `generateManifest` in `scripts/lib/kuro_launcher.js`, `scripts/kuro_manifests.js` | No: sentinel `{upToDate: true}`, then `known.has()` checked a second time |
| 5 | Generator outcome per game | `skipped` (status != implemented), `written`, `failed` (exit code 1, old file kept) | `gamesToRun` in `scripts/lib/games.js`, `saveManifest` | Partly (`status` in `config/games.json`) |
| 6 | Validator verdict per manifest | `ok`, `rejected -> restored to HEAD`, `rejected -> deleted` (new file) | `.github/scripts/validate_manifests.js` | Partly (return value `null` = ok, string = reason) |
| 7 | Publishing run result | green (generator failures are warnings), red (manifest rejected) | `.github/workflows/update-manifests.yml`: `changed`, `rejected`, `PUSH_MODE` | No: step outputs |
| 8 | HTTP request | `attempt n` -> `redirect hop` -> `done` / `retry` (429, 5xx, network) / `fatal` (4xx, host, size) | `requestJson` in `scripts/lib/safe_fetch.js` | No: retry vs fatal is a `fatal` property set on `Error` |

## 1. Preload lifecycle (explicit)

| Outcome | Trigger | `extra.preload` | Warning |
|---------|---------|-----------------|---------|
| `fresh` | `pre_download` published, built and valid (newer than live, has `game.full`) | new entry | no |
| `absent` | `pre_download` is `null` | `{}` | no |
| `rejected` | built, but not newer than live or without `game.full` | `{}` | `...; publishing none` |
| `kept-previous` | API/payload/build failure and the old preload is still newer than live | the old one | `...keeping the previous one` |
| `dropped` | same failure, nothing usable to keep | `{}` | `...publishing none` |

`decidePreload` returns `{outcome, preload}`; `resolvePreload` is the value-only view that `generateManifest` uses.
Manifest output and warning texts are unchanged from before the refactor. The validator re-checks the result
independently (`checkPreload`), on purpose.

## Cleanups done

- Kuro `mergeManifest` keeps unknown top-level keys, like the HoYoverse one (`test/kuro.test.js`).
- The `status` skip rule lives once in `scripts/lib/games.js` (`gamesToRun`, `test/games.test.js`); the notice text is unchanged.
- The never-read `tag` field of the preload fetch result was removed (`{error, data}` only).

## Rule for new states

If a new branch adds an outcome to machine 1, add it to `PRELOAD_OUTCOME`, to the table above and to
`test/preload_outcome.test.js` in the same change. For the other machines, prefer the same step (named outcomes +
a test per transition) over introducing a state-machine library.
