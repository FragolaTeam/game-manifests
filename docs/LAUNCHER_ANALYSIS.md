# What Ichigo hardcodes per game

Input to the portal format ([GAME_FORMAT.md](GAME_FORMAT.md)): an inventory of everything the launcher
knows about a *specific* game, where it lives today, and where it goes in the new
manifests. Nothing was changed in the launcher to produce it. Paths are inside that repository.

## Per-game data (goes into `games/<id>/game.json`)

| Data | Where it is hardcoded today | New home |
| --- | --- | --- |
| id, title, library folder name, `poster` / `logo` resource names, Google Play id, vendor (`GameSource::Hoyo{game_id, biz}` / `Kuro`) | `ichigo-games/src/catalog.rs` (`GAMES`, `game!`) | `id`, `name`, `library.folder_name`, `media.*`, `source.*` |
| Poster and library icon | `src/resources/catalog/<id>/{poster,logo}.avif` (compiled in) | `games/<id>/{poster,logo}.avif`, referenced by raw URL in `media` |
| Description, translated | `catalog-<id>` in `ichigo-locale/i18n/{en,es}/*.ftl` | `description.{en,es}` |
| Developer, publisher | `developer()` / `publisher()` (`wuthering-waves` is the only exception) | `developer`, `publisher` |
| Tags, in display order | `GameTag` enum + `tags()`; labels `tag-*` in the `.ftl`; icons `tag-*-symbolic.svg` (`ichigo-ui/src/game_details.rs::tag_icon`) | `tags` (ids) + shared `vocabulary/tags.json` (labels, icon URL) |
| Executable names, subfolders where it normally sits, install-root derivation | `executable_candidates()`, `executable_subdirs()`, `install_root_of()` | `install.executables`, `install.executable_subdirs` |
| Keywords that identify the game's folders in other launchers | `LAUNCHER_HINTS` in `ichigo-games/src/discovery.rs` | `install.discovery_hints` |
| Manifest to download from | `manifest_biz()`; `WUWA_BIZ` in `ichigo-downloads/src/sources/kuro.rs`; `unlocker_game_id()` | `source.biz`, `source.manifest` |
| Compatibility flags and Steam id | `compat_config()` (`noopwr,noxalia` for Wuthering Waves), `steam_game_id()` (`3513350`) in `ichigo-launcher/src/env.rs` | `launch.compat_config`, `launch.steam_game_id` |
| Voice-over packs offered | `voice_packs()` (by `biz`), `VOICE_PACKS`, labels `voice-pack-*` | `features.voice_packs` + `vocabulary/audio_languages.json` |
| FPS unlocker: support, presets, maximums, delays, ichigo-unlock id, registry keys, where it runs | `fps_unlock()`, `FPS_PRESETS`, `FPS_CUSTOM_MIN` (`catalog.rs`); `unlocker_game_id()`, `registry_fps()`, `unlocker_game_dir()` (`fps_unlock.rs`) | `features.fps_unlock` |
| Wish-history export: `game_biz` prefix, name of the in-game screen | `wish_history()`, `wish-screen-*` | `features.wish_history` |
| Graphics API choice (DirectX 12 / 11), its launch switch, the rule "DXVK HUD only with DX11" | `GraphicsApi` (`library.rs`), `game_args()`, `dxvk_hud_supported` (`ichigo-launcher/src/{env,lib}.rs`), a dropdown built only for `wuthering-waves` in `ichigo-ui/src/game_settings.rs` | `settings.options[graphics_api]` with `launch_args` and a `constraints` entry |
| Resource tier `-krqlv=sd|hd|uhd` (environment override `ICHIGO_KRQLV`) | `wuwa_resource_tier()`, `game_args()` | `settings.options[resource_tier]` (`ui: "environment"`) |
| Which settings the diagnostics report prints | `report.rs` (`if game.id == "wuthering-waves"`) | `report: true` on the option |

## Common to every game (stays in the launcher, listed in `common/settings.json`)

Runner, sync mode, GameMode, Wayland, run-on-host, dedicated GPU, DXVK HUD, FSR and its quality, gamescope group,
launch arguments, command prefix, environment variables, Proton log (`GameSettings` in `ichigo-games/src/library.rs`).
Their labels are the launcher's own strings: they are identical for every game, so the manifest does not repeat them.
A game can only change a default (`settings.overrides`) or disable one (a constraint). The FPS settings appear only
for games that declare `features.fps_unlock`.

Also common and therefore *not* in a game manifest: the on-disk layout (`<id>` names the prefix, the resources folder
and `<id>.log`), screenshot folders (named after the game's name), Sophon/Kuro download logic (driven by the download
manifest), backgrounds (read from the download manifest's `assets`), the game-agnostic wish-link extraction.

## Findings that shaped the design

- Most "per game" behaviour is a `match game.id` with one or two arms. They are options and capabilities, not code:
  a launcher that reads them needs no change per game. Only genuinely new *kinds* of behaviour need launcher code.
- The FPS unlocker is the one capability with a rich shape (presets, limits, registry keys), so it is a named
  feature with its own block rather than a generic option.
- Two things look per-game but are launcher policy: the unlocker's `refresh/init` delay defaults and the DXVK HUD
  value list. They stay common.
- Not found anywhere (so not modelled): per-game colours, fonts or layout. Every game page is the same template.
- The launcher already reads `assets.<language>` of the download manifests (`ichigo-media/src/backgrounds.rs`);
  that part needs no change and is untouched.
