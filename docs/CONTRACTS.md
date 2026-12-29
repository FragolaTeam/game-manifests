# Contracts

Module responsibilities, who may depend on whom, data shapes and error behaviour. The rules marked **(test)** fail
`npm test` when broken (`test/architecture.test.js` and friends).

## 1. Modules and dependency direction

```
config/*.json  <--  scripts/lib/*  <--  scripts/<vendor>_manifests.js  (generators, run by CI as `node <script> append`)
.github/scripts/validate_manifests.js   (independent gate: reads config/allowed_hosts.json and git, nothing else)
```

| Module | Responsibility | May depend on |
|--------|----------------|---------------|
| `scripts/lib/safe_fetch.js` | the only HTTP client: https, allowlist, timeout, retries, size cap | `config/allowed_hosts.json` |
| `scripts/lib/hoyo_sophon.js` | HoYoPlay/Sophon API -> normalized state (no manifest shapes) | `safe_fetch` |
| `scripts/lib/kuro_launcher.js` | Kuro launcher API -> normalized state | `safe_fetch`, `versions` |
| `scripts/lib/elementa_launcher.js` | Elementa launcher API and encrypted file list -> normalized state | `safe_fetch` |
| `scripts/lib/manifest.js` | staged-manifest I/O (`OUT_DIR`, `loadExisting`) and `mergeManifest` | `versions` |
| `scripts/lib/games.js` | which games a generator processes (`status`) | - |
| `scripts/lib/save_manifest.js` | refuses to write anything that is not a manifest; sets exit code 1 | - |
| `scripts/lib/versions.js` | dotted-version comparison | - |
| `scripts/<vendor>_manifests.js` | normalized state -> manifest (pure `build*`), orchestration, CLI | `scripts/lib/*`, `config/*` |
| `validate_manifests.js` | last gate before publishing; **deliberately inline**, no project imports | `config/allowed_hosts.json` |

**(test)** lib modules never import a generator script; generators import only `scripts/lib` and `config`; the validator
imports no project code; `scripts/*.js` contains exactly the generators (CI runs every file there); the validator's inline
`cmpVersion` agrees with `scripts/lib/versions.js`.

## 2. Data contracts

- **Manifest** (output): `scripts/lib/contracts.d.ts` (types only). It was checked against the five real manifests with
  `tsc --noEmit --strict --resolveJsonModule` (a deliberate `string -> number` change in the type is caught). This check is
  not part of `npm test`, because tsc is not a project dependency.
- **Normalized state** (internal, vendor API -> generator). Only `normalize*` functions know raw vendor shapes.
  - HoYo: `{version, build:{tag, categories[]}, patches[{original, categories[]}], assets, preload:{error, data}}`;
    multi-region: `{version, assets, regions[{region_code, tag, build, preload}]}`.
  - Kuro: `{version, upToDate:true}` or `{version, packs[{name, indexFile, zipBase, fullSize, fullHash, patches[{original, file_url, file_hash, size, unpacked_size?, file_path}]}], assets}`; `packs[0]` is the required one.
- **Config**: `config/games.json` (one entry per biz, `status`, `file`, vendor settings), `config/allowed_hosts.json`
  (`api_hosts` = hosts we call, `output_host_suffixes` = hosts allowed inside manifests, `static_asset_urls` = exact exceptions).
  **(test)** `test/config.test.js` keeps games, `repository.json` and allowlists consistent.

## 3. Generator interface

`generateManifest(biz, {append, existing, fetchState, [warn]})` -> `Promise<Manifest>`, or it throws. It never writes files;
the CLI passes the promise to `saveManifest`. Known inconsistencies, kept for compatibility:

- only the HoYo generator accepts `warn`; the Kuro launcher warns through `console.log` directly;
- `fetchState(biz)` receives `biz` in both, the Kuro one ignores it;
- Kuro returns the existing object itself when the version is already known; HoYo always returns a rebuilt one.

## 4. Error contract

| Where | Failure | Behaviour |
|-------|---------|-----------|
| `safe_fetch` | non-https, host not allowed, 4xx, too large, redirect on POST | fatal, no retry; message never contains the query string |
| `safe_fetch` | 429, 5xx, network, timeout | retried with backoff, then one `Error("<METHOD> <url without query> failed: <cause>")` |
| `hoyo_sophon` | `retcode != 0` | `Error("<call>: retcode=<n> message=<m>")` |
| `hoyo_sophon` | malformed payload | `Error("<call>: unexpected response shape (<cause>)")`, never a bare `TypeError` **(test)** |
| generator | any thrown error | `saveManifest` prints `Not writing <path>: <message>`, keeps the old file (atomic write), resolves `false`, exit code 1 |
| preload | any failure | never aborts the run; see `docs/STATE_MACHINES.md` |
| CI | generator failed / manifest rejected | exit 42 (passed with warnings) / exit 1 |

## 5. Validation rules (who owns what)

| Rule | Owner |
|------|-------|
| URLs fetched are https on `api_hosts` | `safe_fetch` |
| output is a manifest (non-null, `biz`, non-empty `game_versions`) | `saveManifest` |
| nothing is dropped, `biz` unchanged, new URLs on `output_host_suffixes`, preload well-formed | validator (last gate, restores HEAD) |
| preload newer than live and has `game.full` | `validatePreload` (generator), then `checkPreload` (validator) again, on purpose |
