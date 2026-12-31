# Portal format: how the launcher discovers games

Two kinds of files, deliberately separate:

| | Download manifests | Portal files (this page) |
| --- | --- | --- |
| Files | `<biz>.json` in the root, listed in `repository.json` | `catalog.json`, `games/<id>/game.json`, `vocabulary/`, `common/` |
| Written by | the generators, every three hours | people, in a pull request (`catalog.json` by a tool) |
| Holds | versions, download URLs, hashes, backgrounds | identity, texts, tags, images, options, capabilities |
| Changes | constantly | rarely |

`game.json` points at its download manifest (`source.manifest`); nothing in the portal files is generated from a vendor
API, and the generators never read them. The existing `<biz>.json` files and their URLs are unchanged, so a launcher
that only knows them keeps working. Inventory that produced this format: [LAUNCHER_ANALYSIS.md](LAUNCHER_ANALYSIS.md).

```
catalog.json                       index, generated: languages, links, one entry per game, revision of every file below
config/portal.json                 raw base URL, languages, where the vocabularies are (hand-written)
common/settings.json               settings every game has (ids, kinds, defaults)
vocabulary/tags.json               tag id -> translated label + icon URL
vocabulary/audio_languages.json    voice language code -> translated label
vocabulary/tag-icons/<id>.svg
games/<id>/game.json               one game
games/<id>/logo.avif poster.avif   library icon (512x512) and store poster (3:4)
```

All references between files are **raw GitHub URLs** (`https://raw.githubusercontent.com/FragolaTeam/game-manifests/main/<path>`),
The one exception in branch is `source.manifest`, which points at the `manifests` branch (`manifests_base_url` in
`config/portal.json`).
so the launcher fetches by URL and never has to know the repository layout. A test checks that every such URL points
at a file that exists.

## The launcher's algorithm

1. `GET catalog.json`. Read `languages`, `default_language`, `games[]` (already in display order) and `revisions`.
2. For each game `GET games[i].manifest` (`game.json`), **only when its revision changed** (see "Request budget"). Show
   it in the library/store using only that file.
3. Use the language of the UI for every `{language: text}` map; fall back to `default_language`.
4. Draw the settings page from `common/settings.json` plus the game's `settings.options`, enabling the capabilities
   in `features`. **Ignore any feature, option kind or key it does not know**: that is how the format grows.
5. Download/updates/backgrounds: follow `source.manifest` (a download manifest, unchanged format).

A game appears when its folder is published and the catalog lists it; it disappears when it is removed. Nothing in
the launcher names a game.

## Request budget: `revisions`

Every file the launcher fetches by URL costs a request, and the host answers `429 Too Many Requests` when a client sends
too many. The portal is built so that an unchanged portal costs the launcher **one** request, whatever the number of
games, images and icons.

`catalog.json` has a `revisions` object: `{"<path in the repository>": "<revision>"}`, one entry for every file the
launcher downloads through the portal (the two vocabularies, `common/settings.json`, every `game.json`, the logo and
poster of every game, every tag icon) and for nothing else: not for `catalog.json` itself and not for the download
manifests, which the pipeline rewrites every run. The revision is the first 16 hex digits of the SHA-256 of the file's
bytes (`revisionOf` in `scripts/tools/build_catalog.js`). It is a change detector compared for equality, not a security
measure.

How a launcher uses it:

- It keeps the revision next to the copy it cached. A file whose revision in the catalog equals the one it holds is not
  requested at all. Only files whose revision changed (or that it does not hold) are downloaded.
- The path is the file's raw URL without `base_url` and the slash after it. A URL outside `base_url` has no revision
  and is revalidated the usual way (`ETag`, `If-None-Match`).
- A catalog without `revisions` (an older one) is valid: the launcher then revalidates each file with its `ETag`.
- `catalog.json` is the one file it must ask for (with `If-None-Match`; a `304` costs no body). It does so at most once
  per hour.

The download manifests (`<biz>.json`) are not part of this: the pipeline rewrites them every three hours. A launcher keeps
one copy of each, asks for it with `If-None-Match`, and trusts it for 30 minutes in background checks (artwork, "is there
an update"); when the person starts an install, an update or a repair it always asks. Nothing in the repository has to
change for that.

On `429 Too Many Requests` a launcher does not retry: it stops asking for as long as `Retry-After` says (a minute, doubling,
when it does not) and keeps using its copy. That is why the portal is built to need so few requests.

For the repository this means: **a change to any portal file, image included, changes `catalog.json`**.
`node scripts/tools/build_catalog.js` rewrites it and `--check` (part of `npm test`) fails while it is stale, so a merge
request cannot publish a changed image whose revision the launchers would never notice.

## `games/<id>/game.json` (schema 1)

```jsonc
{
  "schema": 1,
  "id": "genshin-impact",              // = folder name; names the prefix, resources dir and <id>.log
  "order": 10,                         // position in the catalog (then by id)
  "name": {"en": "...", "es": "..."},  // every language of config/portal.json is required
  "developer": "miHoYo", "publisher": "HoYoverse",
  "description": {"en": "...", "es": "..."},   // plain text; "\n\n" separates paragraphs
  "tags": ["action", "rpg"],                   // ids of vocabulary/tags.json, display order
  "media": {
    "logo": "<raw url>", "poster": "<raw url>",                  // files under games/<id>/
    "store": {"provider": "google-play", "id": "com.example"}    // where promotional images are fetched from
  },
  "library": {"folder_name": "Genshin Impact"},                  // folder under the games directory
  "source": {"vendor": "hoyoverse|kuro|elementa", "biz": "hk4e_global", "game_id": "...", "manifest": "<raw url of <biz>.json>"},
  "install": {"executables": ["GenshinImpact.exe"], "executable_subdirs": [], "discovery_hints": ["genshin"]},
  "launch": {"compat_config": "noxalia", "steam_game_id": "0"},   // optional keys: disabled_dlls, launcher_ticket
  "features": { ... },                 // capabilities, see below; {} for none
  "settings": {"overrides": {}, "options": []}
}
```

### Download capabilities

The launcher never looks at `source.vendor` (the generators of this repository do). It decides from data:

| Data | Meaning |
| --- | --- |
| `metadata.download_mode` of the download manifest | `DOWNLOAD_MODE_CHUNK`: chunk manifests (`game.full`), with LDiff patches in `game.diff`. `DOWNLOAD_MODE_RAW`: a file index (`index_file` + `res_list_url`). |
| `source.live` (optional) | The vendor is asked for the live version and files. `{"protocol": "branch-build", "branches_url": "https://...{game_id}", "build_url": "https://..."}`; needs `source.game_id`. Without it, the download manifest alone is used, and a chunk game must publish one `game.full` entry per region. |
| `launch.disabled_dlls` (optional) | Programs or DLLs of the game Wine must not run, e.g. `["KRSDKExternal.exe"]`. |
| `install.version_file` (optional) | A `.ini` file written in the game folder after an install: `{"path": "config.ini", "template": "...{version}..."}`. |
| `features.voice_packs.installed_markers` (optional) | `{language code: file name}`: the file an installed voice pack leaves in the game folder, so updates keep the installed languages. |

`source.game_id` is required for `hoyoverse` and forbidden otherwise. `discovery_hints` are lowercase words that mark
a folder of another launcher as likely to hold this game.

### Launcher ticket (`launch.launcher_ticket`, optional)

Some games quit on their own (exit code 0, usually at the first logo) unless their official launcher started them. This
block describes what that launcher hands over, so the launcher can do the same for any game that works this way. The
launcher starts `executable`, adds `args`, and puts `payload` (as JSON, encrypted with `cipher`, then base64) in a named
shared-memory mapping that stays open while the game runs.

| Field | Meaning |
| --- | --- |
| `protocol` | `shared-memory`, the only one today. A launcher ignores a block whose protocol it does not know |
| `executable` | the program to start instead of `install.executables` (which still detects the installation), relative to the game folder, with `/` |
| `drive` | optional letter `d`-`y`: a drive of the Wine prefix that points at the game folder, for games that fail on long paths |
| `mapping_prefix`, `mapping_size` | the mapping is named `<prefix><32 random hex digits>`; its size in bytes |
| `cipher` | `{"algorithm": "aes-cbc", "key": "...", "iv": "..."}`: key of 16, 24 or 32 bytes of text, iv of 16; PKCS#7 padding |
| `args` | arguments placed right after the executable, before those of the options |
| `payload` | any JSON object; its texts may use placeholders |

Placeholders, in `args` and `payload`:

| Placeholder | Value |
| --- | --- |
| `{key}` | the mapping name, encrypted with `cipher`, base64 |
| `{game_dir}` | the game folder as the game sees it: `G:` with a drive, otherwise the full `Z:\...` path |
| `{device_id}` | random id, made once per game and installation |
| `{datetime}` | local time, `YYYY-MM-DD HH:MM:SS.000` |
| `{timestamp}` | Unix time in seconds; a payload value that is exactly `"{timestamp}"` becomes a number |
| `{cipher_key_base64}` | `cipher.key` in base64 |

The key and iv are constants of the game's own launcher, published by
[an-anime-team/game-integrations](https://github.com/an-anime-team/game-integrations) (GPL-3.0-or-later), where the
Silver Palace values come from: they are not secrets of this project.

### Features (capabilities with their own data)

| Feature | Meaning | Fields |
| --- | --- | --- |
| `fps_unlock` | ichigo-unlock can raise the frame rate | `unlocker_id`, `presets[]` (ascending, shown in the list), `custom{min,max}`, `default`, `uses_delays` (shows refresh/init delays), `vsync_toggle` (optional, default `false`: shows the `vsync` setting; `vsync` = `false` means the launcher asks ichigo-unlock to disable VSync, `true`, the default, leaves it untouched), `game_dir` (`executable_dir` or `install_root`: where the unlocker runs), `registry` (`null` or `{key, prefix, fields[]}`: Wine registry values that must carry the FPS first) |
| `wish_history` | export of the in-game history link | `biz_prefix` (`hk4e`), `screen_label` (translated name of the in-game screen) |
| `voice_packs` | separate voice-over downloads | `languages[]` (codes of `vocabulary/audio_languages.json`), `default[]` |

A game without `fps_unlock` shows no FPS group at all (Zenless Zone Zero has its own "Unlimited" option). A new
capability is a new key here plus launcher code that understands it; launchers that do not know it skip it.

### Settings: common versus specific

*Common* settings (`common/settings.json`) exist for every game and belong to the launcher, labels included.
A game may:

- `settings.overrides`: change the default of a common setting marked `"overridable": true`
  (`{"gamemode": true}`); the value must be valid for its kind.
- `settings.options[]`: add its own options. Fields: `id` (not a common id), `kind` (`choice`, `toggle`, `number`,
  `text`), `group` (`graphics`, `compatibility`, `advanced`... the settings group it belongs to), `default`, `label` and
  `description` (translated), `choices[{value, label, launch_args?}]` for `choice`, `ui` (`settings` by default, or
  `environment`: no widget, the user sets it through `environment_key`), `report` (printed in diagnostics),
  `constraints[]`.
- A constraint disables another setting while an option has a value:
  `{"when": {"option": "graphics_api", "equals": "dx12"}, "disable": "dxvk_hud", "hint": {...}}`. `disable` may
  name a common setting or another option; the hint is the translated reason shown to the user.

`launch_args` of the selected choice are appended after the executable, before the user's own arguments.
Example: Wuthering Waves' DirectX 12/11 switch (`-dx12`/`-dx11`) and resource tier (`-krqlv=uhd`).

## Vocabularies

`vocabulary/tags.json`: `{"tags": {"<id>": {"label": {<language>: text}, "icon": "<raw url of an svg>"}}}`. A new tag
is one entry plus its svg; every game using it validates against it. The icons are symbolic (single colour), meant to
be recoloured by the theme.

`vocabulary/audio_languages.json`: `{"languages": {"<code>": {<language>: text}}}`, the HoYoverse language codes
(`en-us`, `ja-jp`...) that are also the `language` of the download manifests' audio entries.

## Adding, changing and retiring a game

1. Add: create `games/<id>/` with `game.json`, `logo.avif`, `poster.avif`. Use an existing game as the template.
   Add a `<biz>.json` entry to `config/games.json` and `repository.json` if the pipeline should generate its download
   manifest ([OPERATIONS.md](OPERATIONS.md#adding-another-game-later)).
2. `node scripts/tools/build_catalog.js` (validates everything and rewrites `catalog.json`).
3. `npm test`. The same checks run in every pull request pipeline.
4. Retire: delete `games/<id>/`, run the tool. Keep or remove its download manifest separately: installs that already
   exist may still need it.
5. New language: add it to `config/portal.json`; the validator then lists every missing translation.

## What is validated (test/portal.test.js, scripts/lib/portal.js)

Identity (`id` = folder, unique ids, folder names and `biz`), a text for every language, tags in the vocabulary, images
that exist (and are AVIF), `source.biz` listed in `repository.json` and `config/games.json`, executable names that
are plain file names, features with consistent numbers (presets ascending and inside `custom`), overrides that respect
`common/settings.json`, options that do not collide with common settings, defaults that are real choices, constraints
that resolve, a `launcher_ticket` with only known keys and placeholders, and `catalog.json` being up to date, revisions included. Every rule has a test that breaks a real game on purpose.
