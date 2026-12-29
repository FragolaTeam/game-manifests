'use strict';
// Generates the Elementa manifest (raw download mode): silverpalace_global, plus the plain file index it points at.
// Usage: node scripts/elementa_manifests.js [append]
//   append  merge the newest version into the existing manifest found in scripts/generated/ (workflow mode)
const {mkdirSync} = require('fs');
const {join} = require('path');
const {createHash} = require('crypto');
const {saveManifest, saveText} = require('./lib/save_manifest');
const {gamesToRun} = require('./lib/games');
const {OUT_DIR, loadExisting, mergeManifest} = require('./lib/manifest');
const {fetchGameState} = require('./lib/elementa_launcher');
const {ASSET_LANGUAGES, buildAssets} = require('./lib/assets');

const GAMES = require('../config/games.json');
const INDEX_DIR = 'indexes';

// Elementa announces no launcher artwork through this API: the reviewed static URLs from config are used for every language.
function buildAssetsFor(cfg) {
    let st = cfg.static_assets || {};
    return buildAssets(st.game_icon, Object.fromEntries(ASSET_LANGUAGES.map(l => [l, st])));
}

// -> {entry, indexName, indexText}. One index file per upstream file list: published indexes never change, so a cached
// manifest can never point at different bytes than the ones it was written with.
function buildVersionEntry(cfg, state) {
    let indexText = JSON.stringify(state.index);
    let indexName = `${cfg.file.replace(/\.json$/, '')}-${state.version}-${state.manifestMd5.slice(0, 8)}.json`;
    let indexUrl = `${cfg.index_base_url}/${indexName}`;
    let size = String(state.size);
    let entry = {
        metadata: {
            versioned_name: `${cfg.name_prefix} ${state.version} ${cfg.name_suffix}`,
            version: state.version,
            download_mode: 'DOWNLOAD_MODE_RAW',
            game_hash: state.manifestMd5, // the vendor's file list: tells whether this entry is still current
            index_file: indexUrl,
            res_list_url: state.cdnNode,
            diff_list_url: {game: '', en_us: '', zh_cn: '', ja_jp: '', ko_kr: ''},
        },
        assets: buildAssetsFor(cfg),
        game: {
            full: [{
                file_url: indexUrl, compressed_size: size, decompressed_size: size,
                file_hash: createHash('md5').update(indexText).digest('hex'), file_path: state.cdnNode, region_code: '',
            }],
            diff: [], // updates compare files against the new index
        },
        audio: {full: [], diff: []},
    };
    return {entry, indexName, indexText};
}

// writeIndex(name, text) stores the index; it runs before the manifest that names it is returned.
async function generateManifest(biz, {append = false, fetchState, existing, writeIndex = () => {}} = {}) {
    let cfg = GAMES[biz];
    if (!cfg || cfg.vendor !== 'elementa') throw new Error(`unknown elementa biz ${biz}`);
    let current = existing !== undefined ? existing : (append ? loadExisting(cfg) : null);
    let versions = Array.isArray(current?.game_versions) ? current.game_versions : [];
    let published = new Map(versions.map(v => [v?.metadata?.version, v?.metadata?.game_hash]));
    fetchState = fetchState || (() => fetchGameState(cfg, undefined, {published}));
    let state = await fetchState(biz);
    if (state.upToDate) {
        let entry = versions.find(v => v.metadata.version === state.version);
        let assets = buildAssetsFor(cfg);
        if (JSON.stringify(assets) === JSON.stringify(entry.assets)) return current;
        return {...current, game_versions: versions.map(v => v === entry ? {...v, assets} : v)};
    }
    let {entry, indexName, indexText} = buildVersionEntry(cfg, state);
    await writeIndex(indexName, indexText);
    return mergeManifest(current, entry, biz, cfg);
}

if (require.main === module) {
    (async () => {
        let append = process.argv.includes('append');
        mkdirSync(OUT_DIR, {recursive: true});
        for (let [biz, cfg] of gamesToRun(GAMES, 'elementa')) {
            let writeIndex = (name, text) => saveText(join(OUT_DIR, INDEX_DIR, name), text);
            await saveManifest(join(OUT_DIR, cfg.file), generateManifest(biz, {append, writeIndex}));
        }
    })();
}

module.exports = {generateManifest, buildVersionEntry, mergeManifest};
