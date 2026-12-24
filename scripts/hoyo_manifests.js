'use strict';
// Generates the HoYoverse manifests (Sophon / chunk based): hk4e_global, hkrpg_global, nap_global, bh3_global.
// Usage: node scripts/hoyo_manifests.js [append]
//   append  merge the newest version into the existing manifest found in scripts/generated/ (workflow mode)
const {mkdirSync} = require('fs');
const {join} = require('path');
const {saveManifest} = require('./lib/save_manifest');
const {cmpVersion} = require('./lib/versions');
const {gamesToRun} = require('./lib/games');
const {OUT_DIR, loadExisting, mergeManifest} = require('./lib/manifest');
const {fetchGameState, fetchRegionalState} = require('./lib/hoyo_sophon');

const GAMES = require('../config/games.json');
const LANG_KEY = l => l.replace('-', '_'); // "en-us" -> "en_us" (used by diff_list_url)

// ---- Shared shapes ------------------------------------------------------------------------------------------------
// Key order is part of the output (the files are compared and published byte for byte), so keep it when editing.
const fileFields = c => ({file_url: c.file_url, compressed_size: String(c.compressed), decompressed_size: String(c.decompressed), file_hash: c.file_hash});
const fullItem = (c, region) => ({...fileFields(c), file_path: c.chunk_prefix, region_code: region});
const diffItem = (c, original) => ({...fileFields(c), file_path: c.diff_prefix, diff_type: 'ldiff', original_version: original});
const gameDiffItem = (c, original) => ({...diffItem(c, original), delete_files: []});

const findCategory = (categories, field) => categories.find(c => c.field === field);
const newestFirst = patches => [...patches].sort((a, b) => cmpVersion(b.original, a.original));
const biggestFirst = categories => [...categories].sort((a, b) => Number(b.decompressed) - Number(a.decompressed));
const MINI_OR_BASE = f => f === 'game' || /^mini-/.test(f);
const extraCategories = (cats, cfg) => cfg.include_extra_categories
    ? cats.filter(c => !MINI_OR_BASE(c.field) && !cfg.audio_languages.includes(c.field)) : [];
const emptyDiffList = () => ({game: '', en_us: '', zh_cn: '', ja_jp: '', ko_kr: ''});

const buildMetadata = (versionedName, version, resListUrl, diffList) => ({
    versioned_name: versionedName, version, download_mode: 'DOWNLOAD_MODE_CHUNK', game_hash: '', index_file: '',
    res_list_url: resListUrl, diff_list_url: diffList,
});

// The part of an entry that a live version and a preload describe the same way. `audioFullItem` is the one difference:
// the published files order the keys of a full audio pack differently in each.
function buildContent(cfg, build, patches, {what, audioFullItem}) {
    let game = findCategory(build.categories, 'game');
    if (!game) throw new Error(`${what} has no "game" category`);
    let langs = cfg.audio_languages;
    let patchesDesc = newestFirst(patches);

    // diff_list_url mirrors the newest patch
    let diffList = {game: '', ...Object.fromEntries(langs.map(l => [LANG_KEY(l), '']))};
    if (patchesDesc[0]) for (let f of ['game', ...langs]) {
        let c = findCategory(patchesDesc[0].categories, f);
        if (c) diffList[f === 'game' ? 'game' : LANG_KEY(f)] = c.diff_prefix;
    }

    let gameDiff = [], audioDiff = [];
    for (let p of patchesDesc) {
        // extra categories (nap_global) first, then game; same order as upstream
        for (let c of extraCategories(p.categories, cfg)) gameDiff.push(gameDiffItem(c, p.original));
        let g = findCategory(p.categories, 'game');
        if (g) gameDiff.push(gameDiffItem(g, p.original));
        for (let l of langs) {
            let a = findCategory(p.categories, l);
            if (a) audioDiff.push({...diffItem(a, p.original), language: l});
        }
    }

    return {
        resListUrl: game.chunk_prefix,
        diffList,
        game: {full: [...extraCategories(build.categories, cfg), game].map(c => fullItem(c, '')), diff: gameDiff},
        audio: {full: langs.map(l => findCategory(build.categories, l)).filter(Boolean).map(audioFullItem), diff: audioDiff},
    };
}

function buildVersionEntry(cfg, state) {
    let {version, build, patches, assets} = state;
    let content = buildContent(cfg, build, patches, {
        what: 'build',
        audioFullItem: a => ({...fileFields(a), file_path: a.chunk_prefix, language: a.field, region_code: ''}),
    });
    return {
        metadata: buildMetadata(`${cfg.name_prefix} ${version} ${cfg.name_suffix}`, version, content.resListUrl, content.diffList),
        assets,
        game: content.game,
        audio: content.audio,
    };
}

// Multi-region layout (bh3_global): no diffs, no audio packs. Every manifest of every region's build is one
// `game.full` entry tagged with its region_code, regions in config order, biggest manifest first inside a region
// (this is the order of the published bh3_global.json).
function buildRegionalEntry(cfg, state) {
    let {version, assets, regions} = state;
    let full = regions.flatMap(r => {
        if (r.build.categories.length === 0) throw new Error(`region ${r.region_code}: build has no manifests`);
        return biggestFirst(r.build.categories).map(c => fullItem(c, r.region_code));
    });
    return {
        metadata: buildMetadata(`${cfg.name_prefix} ${version} ${cfg.name_suffix}`, version, full[0].file_path, emptyDiffList()),
        assets,
        game: {full, diff: []},
        audio: {full: [], diff: []},
    };
}

// ---- Preload (extra.preload) --------------------------------------------------------------------------------------
// Same logic as TwintailTeam/game-manifests formatPreload(): the pre_download branch is described like a version
// (metadata / game / audio) but lives in `extra.preload`, not in game_versions. `{}` means "no preload published".
function buildPreloadEntry(cfg, pre) {
    let {tag, build, patches} = pre;
    let content = buildContent(cfg, build, patches, {
        what: 'preload build',
        audioFullItem: a => ({...fullItem(a, ''), language: a.field}),
    });
    return {
        metadata: buildMetadata(`${cfg.name_prefix} ${tag} Preload ${cfg.name_suffix}`, tag, content.resListUrl, content.diffList),
        game: content.game,
        audio: content.audio,
    };
}

// Multi-region preload (bh3_global): `game.full` holds every region's manifests (same order as the main entry), diffs
// come from the primary region only (as upstream, which reads branches[0]). A region whose preload tag differs from the
// primary region's is left out with a warning.
function buildRegionalPreloadEntry(cfg, regions, warn) {
    let withPre = regions.filter(r => r.preload && r.preload.data);
    if (withPre.length === 0) return null;
    let primary = regions[0].preload && regions[0].preload.data;
    if (!primary) throw new Error(`primary region ${regions[0].region_code} has no preload`);
    let full = [];
    for (let r of withPre) {
        if (r.preload.data.tag !== primary.tag) { warn(`${cfg.file}: preload of region ${r.region_code} (${r.preload.data.tag}) differs from primary (${primary.tag}); skipped`); continue; }
        full.push(...biggestFirst(r.preload.data.build.categories).map(c => fullItem(c, r.region_code)));
    }
    let diff = [];
    for (let p of newestFirst(primary.patches)) {
        let g = findCategory(p.categories, 'game');
        if (g) diff.push(gameDiffItem(g, p.original));
    }
    return {
        metadata: buildMetadata(`${cfg.name_prefix} ${primary.tag} Preload ${cfg.name_suffix}`, primary.tag, full[0].file_path, emptyDiffList()),
        game: {full, diff},
        audio: {full: [], diff: []},
    };
}

// Sanity rules before a preload is published. A preload must be a *future* version and carry a downloadable game
// package; anything else is dropped (`{}`), never published.
function validatePreload(entry, latest) {
    if (!entry.game.full.length) return 'preload has no game.full entry';
    if (cmpVersion(entry.metadata.version, latest) <= 0) return `preload version ${entry.metadata.version} is not newer than latest ${latest}`;
    return null;
}

// Decide what `extra.preload` becomes for this run:
//  - preload published and valid      -> the fresh entry
//  - no preload published             -> {} (the pre-download ended or has not started)
//  - preload rejected by the rules    -> {} + warning
//  - API / payload error              -> keep the previous preload (never wipe it because of a transient failure) + warning,
//                                        but only while it is still newer than the live version
// The preload lifecycle is a state machine with exactly these outcomes per run (table in docs/STATE_MACHINES.md).
const PRELOAD_OUTCOME = Object.freeze({
    FRESH: 'fresh',                 // pre_download published and valid       -> new entry
    ABSENT: 'absent',               // pre_download is null                   -> {}
    REJECTED: 'rejected',           // built, but failed validatePreload      -> {} + warning
    KEPT_PREVIOUS: 'kept-previous', // fetch/build failed, old one still newer -> old entry + warning
    DROPPED: 'dropped',             // fetch/build failed, nothing to keep    -> {} + warning
});

function decidePreload(cfg, state, existing, latest, warn) {
    let O = PRELOAD_OUTCOME;
    let keepOld = reason => {
        let old = existing && existing.extra && existing.extra.preload;
        let usable = old && old.metadata && cmpVersion(old.metadata.version, latest) > 0;
        warn(`${cfg.file}: preload not refreshed (${reason}); ${usable ? 'keeping the previous one' : 'publishing none'}`);
        return usable ? {outcome: O.KEPT_PREVIOUS, preload: old} : {outcome: O.DROPPED, preload: {}};
    };
    let build;
    try {
        if (state.regions) {
            let errs = state.regions.map(r => r.preload && r.preload.error).filter(Boolean);
            if (errs.length) return keepOld(errs[0]);
            build = buildRegionalPreloadEntry(cfg, state.regions, warn);
        } else {
            let pre = state.preload || {};
            if (pre.error) return keepOld(pre.error);
            build = pre.data ? buildPreloadEntry(cfg, pre.data) : null;
        }
    } catch (e) { return keepOld(e.message); }
    if (!build) return {outcome: O.ABSENT, preload: {}};
    let bad = validatePreload(build, latest);
    if (bad) { warn(`${cfg.file}: ${bad}; publishing none`); return {outcome: O.REJECTED, preload: {}}; }
    return {outcome: O.FRESH, preload: build};
}

// Value-only view of decidePreload (what generateManifest and existing callers need).
const resolvePreload = (...args) => decidePreload(...args).preload;

function applyPreload(manifest, preload, cfg) {
    return {...manifest, extra: {...(cfg.extra || {}), ...((manifest.extra) || {}), preload}};
}

async function generateManifest(biz, {append = false, fetchState, existing, warn = m => console.log(`::warning::${m}`)} = {}) {
    let cfg = GAMES[biz];
    if (!cfg) throw new Error(`unknown biz ${biz}`);
    let regional = cfg.layout === 'regions';
    fetchState = fetchState || (regional ? () => fetchRegionalState(cfg) : () => fetchGameState(biz));
    let current = existing !== undefined ? existing : (append ? loadExisting(cfg) : null);
    let state = await fetchState(biz);
    // The live version is rebuilt on every run and replaces its previous entry (like upstream): backgrounds, diff lists and
    // package lists of the CURRENT version can change after its first publication. Older versions are never touched.
    let manifest = mergeManifest(current, regional ? buildRegionalEntry(cfg, state) : buildVersionEntry(cfg, state), biz, cfg);
    // The preload is refreshed on EVERY run, also when no new version was added: it appears, changes and disappears
    // independently of the live version.
    let preload = resolvePreload(cfg, state, current, manifest.latest_version, warn);
    return applyPreload(manifest, preload, cfg);
}

if (require.main === module) {
    (async () => {
        let append = process.argv.includes('append');
        mkdirSync(OUT_DIR, {recursive: true});
        // One game at a time: gentler on the vendor APIs, and logs of different games never interleave.
        for (let [biz, cfg] of gamesToRun(GAMES, 'hoyo')) {
            await saveManifest(join(OUT_DIR, cfg.file), generateManifest(biz, {append}));
        }
    })();
}

module.exports = {generateManifest, buildVersionEntry, buildRegionalEntry, buildPreloadEntry, buildRegionalPreloadEntry, resolvePreload, decidePreload, PRELOAD_OUTCOME, mergeManifest};
