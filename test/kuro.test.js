// NOTE: the launcher index below follows the CURRENT Kuro launcher API as used by TwintailTeam/game-manifests
// ({resourcePacks:{common, hd}, config:{keyFileCheckList, functionCode}}). It could not be exercised against the live API
// from the development sandbox (see scripts/lib/kuro_launcher.js); the indexFile.json layout
// ({resource:[{dest, md5, size, chunkInfos?}]}) is real. These tests prove the pipeline turns that into output that is
// structurally identical to the published wuwa_global.json (test/fixtures/wuwa_reference.json), and that failures
// are fail-closed.
const test = require('node:test');
const assert = require('node:assert');
const {readFileSync} = require('fs');
const {join} = require('path');
const {fetchGameState, normalizeLauncher, normalizeBackground, totalSize, absUrl} = require('../scripts/lib/kuro_launcher');
const {generateManifest, buildVersionEntry} = require('../scripts/kuro_manifests');
const {signature, diffSignatures} = require('../scripts/tools/compare_schema');

const cfg = require('../config/games.json').wuwa_global;
const ref = JSON.parse(readFileSync(join(__dirname, 'fixtures/wuwa_reference.json'), 'utf8'));
const CDN = cfg.cdn_base_url;
const DIR = '/launcher/game/G153/50004';

// One resource pack as the launcher index returns it. API md5 values equal what fakeHttp computes, so no warning by default.
// announced size after applying a patch; patches without it get decompressed_size == compressed_size
const UNPACKED = {'common/1.1.0': 5000, 'hd/1.0.0': 0};
const pack = (name, version, patches, over = {}) => ({
    version, indexFile: `${DIR}/${version}/RND/${name}/indexFile.json`, indexFileMd5: `md5_${name}`,
    baseUrl: `${DIR}/${version}/RND/zip`, size: 1, unCompressSize: 1,
    patchConfig: patches.map(o => ({version: o, baseUrl: `${DIR}/3.7.0/PREV/zip/`, indexFile: `${DIR}/${version}/RND/${name}/${o}/indexFile.json`, indexFileMd5: `md5_${name}/${o}`, ...(UNPACKED[`${name}/${o}`] && {unCompressSize: UNPACKED[`${name}/${o}`]})})),
    ...over,
});
const launcher = (version = '3.8.0', {packs, config} = {}) => ({
    resourcePacks: packs || {common: pack('common', version, ['1.1.0', '1.0.0', '1.0.2']), hd: pack('hd', version, ['1.0.0']), other: pack('other', version, [])},
    config: {keyFileCheckList: ['Client/Binaries/Win64/Client-Win64-Shipping.exe'], functionCode: {background: 'BGCODE'}, ...config},
});
const index = sizes => ({resource: sizes.map((size, i) => ({dest: `f${i}.pak`, md5: 'x', size}))});
const BG = {firstFrameImage: 'https://hw-pcdownload-qcloud.aki-game.net/launcher/clientUpload/bg.webp', backgroundFile: 'https://hw-pcdownload-qcloud.aki-game.net/launcher/clientUpload/bg.mp4', backgroundFileType: 2};
const SIZES = {common: [60, 40], hd: [70, 50], 'common/1.0.0': [90], 'hd/1.0.0': [30]};

// bg: one payload for every language, or {en, es} (a language mapped to null answers 404)
const bgFor = (bg, url) => {
    let lang = /\/(\w+)\.json$/.exec(url)[1];
    let one = bg && (bg.firstFrameImage || bg.backgroundFile ? bg : bg[lang]);
    if (!one) throw new Error('HTTP 404');
    return one;
};

function fakeHttp({version = '3.8.0', packs, bg = BG} = {}) {
    let calls = [];
    return {calls,
        async getJson(url) {
            calls.push(url);
            if (url.endsWith('/index.json')) return launcher(version, {packs});
            if (url.includes('/background/')) return bgFor(bg, url);
            throw new Error('unexpected ' + url);
        },
        async getJsonDigest(url, opts) {
            calls.push(url);
            assert.ok(opts.maxBytes >= 256 * 1024 * 1024, 'index files need the raised size cap');
            let key = /\/RND\/([^/]+(?:\/[^/]+)?)\/indexFile\.json$/.exec(url)[1];
            return {json: index(SIZES[key] || [70, 20]), md5: `md5_${key}`, bytes: 123};
        },
    };
}
const gen = (existing, http = fakeHttp(), known) => generateManifest('wuwa_global', {existing, fetchState: () => fetchGameState(cfg, http, known && {known})});
const captureLog = async fn => { let o = console.log, w = []; console.log = m => w.push(m); try { return {r: await fn(), w}; } finally { console.log = o; } };

test('generated wuwa manifest has the same structure as the published one', async () => {
    let m = await gen(null);
    assert.deepStrictEqual(diffSignatures(signature(ref), signature(m)), []);
    assert.deepStrictEqual(Object.keys(m), ['version', 'display_name', 'biz', 'latest_version', 'game_versions']);
    let e = m.game_versions[0];
    assert.strictEqual(e.metadata.versioned_name, 'WutheringWaves 3.8.0 (Global)');
    assert.strictEqual(e.metadata.download_mode, 'DOWNLOAD_MODE_RAW');
    assert.strictEqual(e.metadata.index_file, `${CDN}${DIR}/3.8.0/RND/common/indexFile.json`); // the first pack defines the version
    assert.strictEqual(e.metadata.res_list_url, `${CDN}${DIR}/3.8.0/RND/zip`); // no trailing slash, like the published file
});

test('game.full has one entry per configured pack (common, hd), with the verified index md5 and the resource base; unknown packs are ignored', async () => {
    let e = (await gen(null)).game_versions[0];
    assert.deepStrictEqual(e.game.full, [
        {file_url: `${CDN}${DIR}/3.8.0/RND/common/indexFile.json`, compressed_size: '100', decompressed_size: '100', file_hash: 'md5_common', file_path: `${CDN}${DIR}/3.8.0/RND/zip`, region_code: ''},
        {file_url: `${CDN}${DIR}/3.8.0/RND/hd/indexFile.json`, compressed_size: '120', decompressed_size: '120', file_hash: 'md5_hd', file_path: `${CDN}${DIR}/3.8.0/RND/zip`, region_code: ''},
    ]);
});

test('every URL is built on the configured CDN (cdn_base_url), whatever else the launcher index says', async () => {
    let e = (await gen(null)).game_versions[0];
    let urls = [e.metadata.index_file, e.metadata.res_list_url, ...e.game.full.flatMap(x => [x.file_url, x.file_path]), ...e.game.diff.flatMap(x => [x.file_url, x.file_path])];
    assert.ok(urls.every(u => u.startsWith(CDN + '/')), urls.join('\n'));
});

test('diffs: grouped by pack, oldest original first inside a pack, md5 of the index, summed size, krdiff, file_path with trailing slash', async () => {
    let d = (await gen(null)).game_versions[0].game.diff;
    assert.deepStrictEqual(d.map(x => x.original_version), ['1.0.0', '1.0.2', '1.1.0', '1.0.0']);
    assert.deepStrictEqual(d.map(x => x.file_hash), ['md5_common/1.0.0', 'md5_common/1.0.2', 'md5_common/1.1.0', 'md5_hd/1.0.0']);
    assert.deepStrictEqual(d.map(x => x.compressed_size), ['90', '90', '90', '30']);
    assert.deepStrictEqual(d.map(x => x.decompressed_size), ['90', '90', '5000', '30']); // announced unCompressSize when valid (0 is not)
    assert.ok(d.every(x => x.diff_type === 'krdiff' && Array.isArray(x.delete_files) && x.file_path === `${CDN}${DIR}/3.7.0/PREV/zip/`));
    assert.strictEqual(d[0].file_url, `${CDN}${DIR}/3.8.0/RND/common/1.0.0/indexFile.json`);
    assert.strictEqual(d[3].file_url, `${CDN}${DIR}/3.8.0/RND/hd/1.0.0/indexFile.json`); // same original version, other pack
});

const NO_LANG = {game_background: '', game_live_background: '', background_overlay: ''};

test('assets: icon is the reviewed static one; background and live background (type 2 = video) are read per language', async () => {
    let live = (await gen(null)).game_versions[0].assets;
    assert.deepStrictEqual(Object.keys(live), ['game_icon', 'en', 'es']);
    assert.strictEqual(live.game_icon, cfg.static_assets.game_icon);
    let es = {firstFrameImage: 'https://hw-pcdownload-qcloud.aki-game.net/launcher/clientUpload/es.webp', backgroundFileType: 1};
    let split = (await gen(null, fakeHttp({bg: {en: BG, es}}))).game_versions[0].assets;
    assert.match(split.en.game_background, /bg\.webp$/);
    assert.match(split.en.game_live_background, /bg\.mp4$/);
    assert.match(split.es.game_background, /es\.webp$/);
    assert.strictEqual(split.es.game_live_background, '');
    assert.strictEqual(split.en.background_overlay, ''); // Kuro has no overlay: empty, not missing
});

test('assets: a language that cannot be read keeps its previous value, else the English one, else the static config', async () => {
    let live = (await gen(null, fakeHttp({bg: {en: BG, es: {firstFrameImage: 'https://hw-pcdownload-qcloud.aki-game.net/launcher/clientUpload/es.webp'}}}))).game_versions[0].assets;
    let prev = () => JSON.parse(JSON.stringify({version: 1, biz: 'wuwa_global', game_versions: [{metadata: {version: '3.7.1'}, assets: live}]}));
    // es is down: the previous es value survives, English is the live one
    let {r: next, w} = await captureLog(() => gen(prev(), fakeHttp({version: '3.9.0', bg: {en: BG, es: null}})));
    assert.deepStrictEqual(next.game_versions[0].assets.es, live.es);
    assert.ok(w.some(m => /background "es" unavailable/.test(m)));
    // nothing before and es is down: English content, never nothing
    let fresh = (await captureLog(() => gen(null, fakeHttp({bg: {en: BG, es: null}})))).r.game_versions[0].assets;
    assert.deepStrictEqual(fresh.es, fresh.en);
    // everything is down and nothing was published before: empty strings (the static config has no background)
    let none = (await captureLog(() => gen(null, fakeHttp({bg: null})))).r.game_versions[0].assets;
    assert.deepStrictEqual([none.en, none.es], [NO_LANG, NO_LANG]);
    let bare = buildVersionEntry(cfg, {version: '1.0.0', packs: [{name: 'common', indexFile: 'i', zipBase: 'z', fullSize: 1, fullHash: 'h', patches: []}], assets: {}});
    assert.deepStrictEqual([bare.assets.en, bare.assets.es], [NO_LANG, NO_LANG]);
    assert.deepStrictEqual(normalizeBackground({firstFrameImage: 'a.webp', backgroundFile: 'b.png', backgroundFileType: 1}), {game_background: 'a.webp', game_live_background: ''});
});

test('a published version still gets its backgrounds refreshed (no index file is downloaded); older versions and unchanged assets are left alone', async () => {
    let first = await gen(null, fakeHttp({version: '3.7.0'}));
    let second = await gen(first, fakeHttp({version: '3.8.0'}));
    let newBg = {...BG, firstFrameImage: 'https://hw-pcdownload-qcloud.aki-game.net/launcher/clientUpload/new.webp'};
    let http = fakeHttp({version: '3.8.0', bg: newBg});
    let refreshed = await gen(second, http, new Set(['3.8.0', '3.7.0']));
    assert.ok(http.calls.every(u => !/indexFile\.json/.test(u)), 'only the launcher index and the background files');
    assert.match(refreshed.game_versions[0].assets.en.game_background, /new\.webp$/);
    assert.match(refreshed.game_versions[0].assets.es.game_background, /new\.webp$/);
    assert.deepStrictEqual(refreshed.game_versions[1], second.game_versions[1]); // history is not rewritten
    assert.deepStrictEqual(refreshed.game_versions[0].game, second.game_versions[0].game);
});

test('an entry written before the language keys (flat background fields) becomes the English assets, and es follows English', async () => {
    let flat = {game_icon: cfg.static_assets.game_icon, game_background: 'https://hw-pcdownload-qcloud.aki-game.net/old.webp', game_live_background: ''};
    let old = {version: 1, display_name: cfg.display_name, biz: 'wuwa_global', latest_version: '3.8.0', game_versions: [{metadata: {version: '3.8.0'}, assets: flat}]};
    let m = await gen(old, fakeHttp({version: '3.8.0', bg: null}), new Set(['3.8.0']));
    assert.deepStrictEqual(m.game_versions[0].assets, {
        game_icon: flat.game_icon,
        en: {...NO_LANG, game_background: flat.game_background},
        es: {...NO_LANG, game_background: flat.game_background},
    });
});

test('append keeps older versions and is idempotent', async () => {
    let st = v => fakeHttp({version: v});
    let first = await gen(null, st('3.7.0'));
    let second = await gen(first, st('3.8.0'));
    assert.deepStrictEqual(second.game_versions.map(v => v.metadata.version), ['3.8.0', '3.7.0']);
    assert.strictEqual(second.latest_version, '3.8.0');
    assert.deepStrictEqual(await gen(second, st('3.8.0')), second);
    // up to date: only the small launcher index is read, none of the large index files
    let http = fakeHttp({version: '3.8.0'});
    let again = await gen(second, http, new Set(['3.8.0', '3.7.0']));
    assert.deepStrictEqual(again, second);
    assert.ok(http.calls.every(u => !/indexFile\.json/.test(u)));
});

test('a 3.8.0 entry is added on top of existing old-format entries without touching them', async () => {
    let oldEntry = JSON.parse(JSON.stringify(ref.game_versions[0]));
    oldEntry.metadata.version = '3.7.1';
    let m = await gen({version: 1, display_name: cfg.display_name, biz: 'wuwa_global', latest_version: '3.7.1', game_versions: [oldEntry]});
    assert.deepStrictEqual(m.game_versions.map(v => v.metadata.version), ['3.8.0', '3.7.1']);
    assert.deepStrictEqual(m.game_versions[1], oldEntry);
    assert.strictEqual(m.latest_version, '3.8.0');
});

test('append preserves extra top-level keys of an existing manifest (paths, extra, ...) like the HoYoverse generator', async () => {
    let first = await gen(null, fakeHttp({version: '3.7.0'}));
    let custom = {...first, paths: {exe_filename: 'Wuthering Waves.exe'}, extra: {switches: {xxmi: true}}};
    let next = await gen(custom);
    assert.deepStrictEqual(next.paths, custom.paths);
    assert.deepStrictEqual(next.extra, custom.extra);
    let plain = await gen(first);
    assert.deepStrictEqual(Object.keys(plain), ['version', 'display_name', 'biz', 'latest_version', 'game_versions']); // no extras added
});

test('optional packs: a missing one or one on another version is skipped with a warning; the first pack is required', async () => {
    let {r: noHd, w} = await captureLog(() => gen(null, fakeHttp({packs: {common: pack('common', '3.8.0', [])}})));
    assert.strictEqual(noHd.game_versions[0].game.full.length, 1);
    assert.ok(w.some(m => /^::warning::wuwa_global\.json: .*pack "hd".*missing/.test(m)), w.join('|'));
    let {r: stale, w: w2} = await captureLog(() => gen(null, fakeHttp({packs: {common: pack('common', '3.8.0', []), hd: pack('hd', '3.7.1', [])}})));
    assert.deepStrictEqual(stale.game_versions[0].game.full.map(x => x.file_url.includes('/hd/')), [false]);
    assert.ok(w2.some(m => /pack "hd".*3\.7\.1.*3\.8\.0/.test(m)), w2.join('|'));
    assert.throws(() => normalizeLauncher(launcher('3.8.0', {packs: {hd: pack('hd', '3.8.0', [])}}), cfg), /required pack "common"/);
});

test('an index md5 that differs from the one the launcher announces is reported, and the verified one is published', async () => {
    let packs = {common: pack('common', '3.8.0', [], {indexFileMd5: 'ANNOUNCED'}), hd: pack('hd', '3.8.0', [], {indexFileMd5: 'MD5_HD'})};
    let {r, w} = await captureLog(() => gen(null, fakeHttp({packs})));
    assert.strictEqual(r.game_versions[0].game.full[0].file_hash, 'md5_common');
    assert.ok(w.some(m => /^::warning::.*common.*md5_common.*ANNOUNCED/.test(m)), w.join('|')); // compared case-insensitively: hd does not warn
    assert.ok(!w.some(m => /hd.*md5/.test(m)));
});

test('fail closed on unexpected launcher shapes and bad index files', async () => {
    assert.throws(() => normalizeLauncher({}, cfg), /no "resourcePacks"/);
    assert.throws(() => normalizeLauncher({resourcePacks: {}}, cfg), /required pack "common"/);
    assert.throws(() => normalizeLauncher(launcher('3.8.0', {packs: {common: pack('common', 'x.y', [])}}), cfg), /invalid version/);
    assert.throws(() => normalizeLauncher(launcher('3.8.0', {packs: {common: pack('common', '3.8.0', [], {indexFile: undefined})}}), cfg), /missing indexFile/);
    assert.throws(() => normalizeLauncher(launcher('3.8.0', {packs: {common: pack('common', '3.8.0', [], {patchConfig: 'x'})}}), cfg), /patchConfig is not an array/);
    assert.throws(() => totalSize({resource: []}, 'idx'), /no "resource"/);
    assert.throws(() => totalSize({resource: [{dest: 'a', size: -1}]}, 'idx'), /malformed/);
    assert.throws(() => totalSize({resource: [{dest: 'a', size: '5'}]}, 'idx'), /malformed/);
    assert.throws(() => totalSize({resource: [{dest: 'a', size: 0}]}, 'idx'), /implausible/);
    let http = fakeHttp(); let orig = http.getJsonDigest;
    http.getJsonDigest = async (url, o) => { if (url.includes('/hd/1.0.0/')) throw new Error('HTTP 503'); return orig(url, o); };
    await assert.rejects(gen(null, http), /HTTP 503/); // one failing index of any pack fails the whole version: nothing half-published
});

test('absUrl joins relative paths and leaves absolute URLs alone', () => {
    assert.strictEqual(absUrl('https://h.example/', '/a/b'), 'https://h.example/a/b');
    assert.strictEqual(absUrl('https://h.example', 'a/b'), 'https://h.example/a/b');
    assert.strictEqual(absUrl('https://h.example', 'https://x.example/a'), 'https://x.example/a');
});
