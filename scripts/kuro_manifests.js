'use strict';
// Generates the Kuro Games manifests (raw download mode + krdiff): wuwa_global.
// Usage: node scripts/kuro_manifests.js [append]
//   append  merge the newest version into the existing manifest found in scripts/generated/ (workflow mode)
const {mkdirSync} = require('fs');
const {join} = require('path');
const {saveManifest} = require('./lib/save_manifest');
const {gamesToRun} = require('./lib/games');
const {OUT_DIR, loadExisting, mergeManifest} = require('./lib/manifest');
const {fetchGameState} = require('./lib/kuro_launcher');
const {ASSET_LANGUAGES, LOCALIZED_KEYS, buildAssets, localizedOf} = require('./lib/assets');

const GAMES = require('../config/games.json');

const sizeStr = n => String(n);

// Launcher assets change with every event. For each language and key: the live value of that language, else what the
// previous entry had for it, else the reviewed static value from config/games.json. Only a language that has neither a
// live file nor a previous entry (a new language, e.g. "es" on a manifest written before it existed) borrows the English
// values (live, else previous). A language whose file WAS read is believed: an image-only Spanish background does not
// borrow the English video. Kuro publishes no overlay, so that key stays "" unless a launcher file ever provides one.
function buildAssetsFor(cfg, live = {}, previousAssets = {}) {
    let st = cfg.static_assets || {};
    let english = {...localizedOf(previousAssets, 'en'), ...Object.fromEntries(Object.entries(live.en || {}).filter(([, v]) => v))};
    let byLanguage = {};
    for (let lang of ASSET_LANGUAGES) {
        let now = live[lang] || {}, before = localizedOf(previousAssets, lang);
        let borrowed = lang !== 'en' && !live[lang] && Object.keys(before).length === 0 ? english : {};
        byLanguage[lang] = Object.fromEntries(LOCALIZED_KEYS.map(k => [k, now[k] || before[k] || borrowed[k] || st[k] || '']));
    }
    return buildAssets(st.game_icon || previousAssets.game_icon || '', byLanguage);
}

function buildVersionEntry(cfg, state, previousAssets = {}) {
    let main = state.packs[0]; // the first pack defines index_file / res_list_url, like the published files
    return {
        metadata: {
            versioned_name: `${cfg.name_prefix} ${state.version} ${cfg.name_suffix}`,
            version: state.version,
            download_mode: 'DOWNLOAD_MODE_RAW',
            game_hash: '',
            index_file: main.indexFile,
            res_list_url: main.zipBase,
            diff_list_url: {game: '', en_us: '', zh_cn: '', ja_jp: '', ko_kr: ''},
        },
        assets: buildAssetsFor(cfg, state.assets, previousAssets),
        game: {
            // one entry per resource pack (common, hd), in config order
            full: state.packs.map(p => ({
                file_url: p.indexFile, compressed_size: sizeStr(p.fullSize), decompressed_size: sizeStr(p.fullSize),
                file_hash: p.fullHash, file_path: p.zipBase, region_code: '',
            })),
            // grouped by pack, oldest original version first inside a pack
            diff: state.packs.flatMap(pk => pk.patches.map(p => ({
                file_url: p.file_url, compressed_size: sizeStr(p.size), decompressed_size: sizeStr(p.unpacked_size ?? p.size),
                file_hash: p.file_hash, file_path: p.file_path, diff_type: 'krdiff', original_version: p.original, delete_files: [],
            }))),
        },
        audio: {full: [], diff: []},
    };
}

async function generateManifest(biz, {append = false, fetchState, existing} = {}) {
    let cfg = GAMES[biz];
    if (!cfg || cfg.vendor !== 'kuro') throw new Error(`unknown kuro biz ${biz}`);
    let current = existing !== undefined ? existing : (append ? loadExisting(cfg) : null);
    let versions = (current && Array.isArray(current.game_versions)) ? current.game_versions : [];
    let known = new Set(versions.map(v => v?.metadata?.version));
    fetchState = fetchState || (() => fetchGameState(cfg, undefined, {known}));
    let state = await fetchState(biz);
    if (known.has(state.version)) {
        // Already published: no index file was downloaded, but the backgrounds follow events, not versions, so only the
        // assets of THAT entry are refreshed (older versions are history). Nothing changed -> the manifest is returned as is.
        let entry = versions.find(v => v?.metadata?.version === state.version);
        let assets = buildAssetsFor(cfg, state.assets, entry?.assets);
        if (!entry || JSON.stringify(assets) === JSON.stringify(entry.assets)) return current;
        return {...current, game_versions: versions.map(v => v === entry ? {...v, assets} : v)};
    }
    let previousAssets = versions[0]?.assets || {};
    return mergeManifest(current, buildVersionEntry(cfg, state, previousAssets), biz, cfg);
}

if (require.main === module) {
    (async () => {
        let append = process.argv.includes('append');
        mkdirSync(OUT_DIR, {recursive: true});
        for (let [biz, cfg] of gamesToRun(GAMES, 'kuro')) {
            await saveManifest(join(OUT_DIR, cfg.file), generateManifest(biz, {append}));
        }
    })();
}

module.exports = {generateManifest, buildVersionEntry, mergeManifest};
