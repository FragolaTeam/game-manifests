'use strict';
// Client for the Kuro Games launcher API (Wuthering Waves, "raw" download mode with krdiff patches).
//
// !! The launcher index shape below is the CURRENT API (since 3.8: {resourcePacks:{common, hd}, config:{functionCode}}),
// !! taken from the way TwintailTeam/game-manifests reads it and from the 3.8.0 manifest they published. It could not be
// !! exercised against the live API when it was written. What IS grounded in real data: the indexFile.json layout
// !! ({resource:[{dest, md5, size, chunkInfos?}]}) and the output structure. All launcher-shape assumptions live in
// !! normalizeLauncher() / normalizeBackground(); if a live run shows a different shape, fix them there only
// !! (see docs/OPERATIONS.md).
const {getJson, getJsonDigest} = require('./safe_fetch');
const {cmpVersion} = require('./versions');
const {ASSET_LANGUAGES} = require('./assets');

const pick = (obj, keys) => {
    for (let k of keys) if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
    return undefined;
};
const need = (v, what) => {
    if (v === undefined) throw new Error(`launcher index: missing ${what} (unexpected response shape)`);
    return v;
};
const VERSION_RE = /^\d+(\.\d+)*$/;

// Absolute URLs pass through untouched, relative paths are joined to the CDN base.
function absUrl(base, path) {
    if (/^https?:\/\//i.test(path)) return path;
    return `${String(base).replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`;
}

// Raw launcher index -> {version, packs:[{name, version, indexFile, indexMd5, baseUrl, patches:[{original, unpacked, baseUrl, indexFile}]}],
// backgroundCode, warnings}. Packs are the ones named in cfg.resource_packs: the first is required and defines the version,
// the others are optional and skipped (with a warning) when missing or on another version.
function normalizeLauncher(raw, cfg) {
    let rp = raw && raw.resourcePacks;
    if (!rp || typeof rp !== 'object') throw new Error('launcher index: no "resourcePacks" section');

    let warnings = [], packs = [];
    for (let name of cfg.resource_packs) {
        let p = rp[name];
        if (!p || typeof p !== 'object') {
            if (packs.length === 0) throw new Error(`launcher index: required pack "${name}" is missing`);
            warnings.push(`pack "${name}" is missing from the launcher index; skipped`);
            continue;
        }
        let version = String(need(pick(p, ['version']), `version (pack "${name}")`));
        if (!VERSION_RE.test(version)) throw new Error(`launcher index: invalid version "${version}" (pack "${name}")`);
        if (packs.length > 0 && version !== packs[0].version) {
            warnings.push(`pack "${name}" is on ${version}, not ${packs[0].version}; skipped`);
            continue;
        }

        let patchList = pick(p, ['patchConfig']) || [];
        if (!Array.isArray(patchList)) throw new Error(`launcher index: pack "${name}" patchConfig is not an array`);
        let patches = patchList.map(e => {
            let original = String(need(pick(e, ['version']), `patchConfig[].version (pack "${name}")`));
            if (!VERSION_RE.test(original)) throw new Error(`launcher index: invalid patch version "${original}" (pack "${name}")`);
            // unCompressSize (size after applying the patch) is announced, not verifiable from the index: used when it is a
            // positive safe integer, else the decompressed size is taken equal to the downloaded one.
            let unpacked = Number.isSafeInteger(e.unCompressSize) && e.unCompressSize > 0 ? e.unCompressSize : undefined;
            return {
                original, unpacked,
                baseUrl: need(pick(e, ['baseUrl']), `patchConfig[${original}].baseUrl (pack "${name}")`),
                indexFile: need(pick(e, ['indexFile']), `patchConfig[${original}].indexFile (pack "${name}")`),
            };
        });

        packs.push({
            name, version, patches,
            indexFile: need(pick(p, ['indexFile']), `indexFile (pack "${name}")`),
            indexMd5: pick(p, ['indexFileMd5']),
            baseUrl: need(pick(p, ['baseUrl']), `baseUrl (pack "${name}")`),
        });
    }

    return {
        version: packs[0].version,
        packs,
        backgroundCode: pick((raw.config && raw.config.functionCode) || {}, ['background']),
        warnings,
    };
}

// Raw indexFile.json -> total size in bytes (sum of every resource's size; compressed == decompressed in raw mode)
function totalSize(index, what) {
    let res = index && index.resource;
    if (!Array.isArray(res) || res.length === 0) throw new Error(`${what}: no "resource" list`);
    let total = 0;
    for (let r of res) {
        if (!r || typeof r.dest !== 'string' || !Number.isSafeInteger(r.size) || r.size < 0) {
            throw new Error(`${what}: malformed resource entry`);
        }
        total += r.size;
    }
    if (!Number.isSafeInteger(total) || total === 0) throw new Error(`${what}: implausible total size ${total}`);
    return total;
}

// Optional launcher background ({firstFrameImage, backgroundFile, backgroundFileType}); every field may be absent.
// backgroundFile is a live (video) background only when backgroundFileType is 2, otherwise it is just an image.
function normalizeBackground(raw) {
    if (!raw || typeof raw !== 'object') return {};
    return {
        game_background: pick(raw, ['firstFrameImage']) || '',
        game_live_background: raw.backgroundFileType === 2 ? (pick(raw, ['backgroundFile']) || '') : '',
    };
}

// One file per language (`<base>/<code>/<lang>.json`; the launcher's language codes are the ASSET_LANGUAGES). A language
// that cannot be read is simply absent from the result: the generator then keeps its previous value, else English.
async function fetchBackgrounds(cfg, code, http) {
    let out = {};
    if (!code) return out;
    for (let lang of ASSET_LANGUAGES) {
        try {
            out[lang] = normalizeBackground(await http.getJson(`${cfg.launcher_background_base}/${encodeURIComponent(code)}/${lang}.json`));
        } catch (e) {
            console.log(`::warning::${cfg.file}: launcher background "${lang}" unavailable (${e.message}); falling back to previous / English / static assets.`);
        }
    }
    return out;
}

// known: Set of versions that are already in the manifest. When the launcher's current version is among them we stop
// right after the (small) launcher index; the large index files are only downloaded for a genuinely new version.
// Any failing index file fails the whole version: nothing is published half-way.
async function fetchGameState(cfg, http = {getJson, getJsonDigest}, {known = new Set()} = {}) {
    let L = normalizeLauncher(await http.getJson(`${cfg.launcher_base_url}/${cfg.launcher_index_path}`), cfg);
    for (let w of L.warnings) console.log(`::warning::${cfg.file}: ${w}`);
    // Up to date: the (small) background files are still read, because they change with events, not with versions.
    if (known.has(L.version)) return {version: L.version, upToDate: true, assets: await fetchBackgrounds(cfg, L.backgroundCode, http)};
    let big = {maxBytes: cfg.index_max_bytes, timeoutMs: cfg.index_timeout_ms};

    // Sequential on purpose: each index is a large file and the CDN should not be hammered.
    let packs = [];
    for (let p of L.packs) {
        let indexUrl = absUrl(cfg.cdn_base_url, p.indexFile);
        let full = await http.getJsonDigest(indexUrl, big);
        // The md5 we record is the one of the bytes we downloaded; a different announced value is worth a look, not a stop.
        if (p.indexMd5 && String(p.indexMd5).toLowerCase() !== String(full.md5).toLowerCase()) {
            console.log(`::warning::${cfg.file}: pack "${p.name}" index md5 is ${full.md5} but the launcher announces ${p.indexMd5}; publishing the verified one.`);
        }
        let patches = [];
        for (let e of [...p.patches].sort((a, b) => cmpVersion(a.original, b.original))) {
            let url = absUrl(cfg.cdn_base_url, e.indexFile);
            let idx = await http.getJsonDigest(url, big);
            patches.push({
                original: e.original,
                file_url: url,
                file_hash: idx.md5,
                size: totalSize(idx.json, `patch index ${p.name}/${e.original}`),
                unpacked_size: e.unpacked,
                file_path: absUrl(cfg.cdn_base_url, e.baseUrl).replace(/\/*$/, '/'),
            });
        }
        packs.push({
            name: p.name,
            indexFile: indexUrl,
            zipBase: absUrl(cfg.cdn_base_url, p.baseUrl).replace(/\/+$/, ''),
            fullSize: totalSize(full.json, `indexFile (pack ${p.name})`),
            fullHash: full.md5,
            patches,
        });
    }

    return {version: L.version, packs, assets: await fetchBackgrounds(cfg, L.backgroundCode, http)};
}

module.exports = {fetchGameState, normalizeLauncher, normalizeBackground, totalSize, absUrl};
