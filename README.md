# game-manifests

Organization-owned game manifests for our launcher, generated **automatically** and **safely** from the
official vendor APIs. This project re-creates the way the public
`TwintailTeam/game-manifests` project works (scheduled
CI job -> per-vendor generator scripts -> manifest JSON files on the `manifests` branch), without mirroring
its files, and includes the hardening from its pull request
#181 ("Stop the bot from pushing broken manifests to
main (+ Node 24)").

## Scope

Exactly these games, nothing else:

| Game                  | `biz`          | Manifest file       | Vendor / mode                              | Generator status                  |
|-----------------------|----------------|---------------------|--------------------------------------------|-----------------------------------|
| Genshin Impact        | `hk4e_global`  | `hk4e_global.json`  | HoYoverse / Sophon chunks                  | implemented (live API verified) |
| Honkai: Star Rail     | `hkrpg_global` | `hkrpg_global.json` | HoYoverse / Sophon chunks                  | implemented (live API verified) |
| Zenless Zone Zero     | `nap_global`   | `nap_global.json`   | HoYoverse / Sophon chunks                  | implemented (live API verified) |
| Honkai Impact 3rd     | `bh3_global`   | `bh3_global.json`   | HoYoverse / Sophon chunks, 5 regions       | implemented (live API verified) |
| Petit Planet          | `hyg_global`   | `hyg_global.json`   | HoYoverse / Sophon chunks, no diffs yet    | implemented (live API verified) |
| Wuthering Waves       | `wuwa_global`  | `wuwa_global.json`  | Kuro / raw index file + krdiff patches     | implemented (live API verified) |
| Silver Palace         | `silverpalace_global` | `silverpalace_global.json` | Elementa / raw, own file index | implemented (checked against archived API data, not live) |

## The launcher portal

Besides the download manifests, the repository publishes everything the launcher needs to *discover and show* a game:
[`catalog.json`](catalog.json) (index), `games/<id>/game.json` (texts in English and Spanish, tags, images, options,
capabilities) and the games' icons and posters, all referenced by raw GitHub URLs. Adding or retiring a game is adding
or removing its folder, without touching the launcher. Format: [`docs/GAME_FORMAT.md`](docs/GAME_FORMAT.md).

## How it works (short version)

```
cron (every 3h) ──> stage existing manifests ──> run scripts/*.js (one per vendor, "append" mode)
                         ──> validate (.github/scripts/validate_manifests.js)
                              ├─ valid & additive  ──> push to the manifests branch (or open a pull request, see PUSH_MODE)
                              └─ broken / lossy    ──> restored to HEAD + run turns red
```

Working on the code (humans and AI agents): start with [`AGENTS.md`](AGENTS.md). Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Security model: [`docs/SECURITY.md`](docs/SECURITY.md).
Day-to-day usage and first-run checklist: [`docs/OPERATIONS.md`](docs/OPERATIONS.md). CI setup (repository settings): [`docs/CI.md`](docs/CI.md).
The `<biz>.json` download manifests are **not** on `main`: they live on the
[`manifests`](https://github.com/FragolaTeam/game-manifests/tree/manifests) branch, written only by GitHub Actions.
To have them locally (needed for the data tests): `npm run data`.

Repository: <https://github.com/FragolaTeam/game-manifests>. Launcher: <https://github.com/FragolaTeam/Ichigo>.

## Preload (pre-download)

For every HoYoverse game the generator also publishes the **pre-download package** announced by HoYoPlay, in
`extra.preload` of the manifest, with the same shape Twintail uses (`metadata`, `game.full/diff`, `audio.full/diff`).
`extra.preload` is `{}` when no pre-download is available. It is **not** a `game_versions` entry, it is refreshed on
every run, and it disappears by itself once that version goes live. See `docs/ARCHITECTURE.md` ("Preload").

## Layout

```
.github/workflows/                    scheduled publishing and pull request checks, see docs/CI.md
.github/scripts/validate_manifests.js gate between generators and push
config/games.json                     per-game settings and implementation status
config/allowed_hosts.json             fail-closed host allowlists (API hosts / output URL hosts)
scripts/hoyo_manifests.js             HoYoverse generator (Sophon / chunk mode, single- and multi-region layouts)
scripts/kuro_manifests.js             Kuro generator (raw mode + krdiff)
scripts/elementa_manifests.js         Elementa generator (decrypted file list -> own index on the manifests branch)
scripts/lib/                          shared modules, see docs/CONTRACTS.md
scripts/tools/compare_schema.js       structural diff between two manifests
scripts/tools/fix_doubled_diff_ids.js one-off repair of diff URLs written by older generator versions
test/                                 zero dependencies (node:test); `npm test`
repository.json                       list of published manifests (single source of truth)
```

## Quick start

```bash
node --version        # >= 24 (tests also pass on 22)
npm test              # no dependencies to install
```
