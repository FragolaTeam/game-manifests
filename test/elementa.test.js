// Elementa (Silver Palace): the request envelope, the encrypted file list and the published index, offline. The fake
// server below speaks the protocol with its own key pair; the response shapes mirror real getGameDataV7 responses.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const {fetchGameState, normalizeGameData, buildIndex} = require('../scripts/lib/elementa_launcher');
const {generateManifest} = require('../scripts/elementa_manifests');
const {check} = require('../.github/scripts/validate_manifests');

const real = require('../config/games.json').silverpalace_global;
const allow = require('../config/allowed_hosts.json');
const server = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const cfg = {...real, server_public_key: server.publicKey.export({format: 'der', type: 'spki'}).toString('base64')};
const NODE = 'https://sppkgprod.silverpalacegame.com';
const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const file = (path, size, url = `cli/app/build/${md5(path)}/base/${path}`) => ({file_path: path, size, full_md5: md5(path), url});
const FILES = [file('SilverPalaceClient.exe', 5), file('Engine/a+b.pak', 7, 'cli/app/build/x/base/Engine/a%2Bb.pak')];

function encrypted(files) {
    let c = crypto.createCipheriv('aes-192-cbc', Buffer.from(cfg.manifest_key), Buffer.from(cfg.manifest_iv));
    let json = {encryptData: Buffer.concat([c.update(JSON.stringify({version: '1.0.1.0', files})), c.final()]).toString('base64')};
    return {json, md5: md5(JSON.stringify(json))};
}

function fakeHttp({version = '1.0.1.0', files = FILES, data = {}, listMd5, down = []} = {}) {
    let list = encrypted(files), calls = [];
    return {calls,
        async requestJson(url, {method, body, headers}) {
            calls.push(url);
            assert.strictEqual(method, 'POST');
            if (down.includes(new URL(url).hostname)) throw new Error('HTTP 503');
            let client = crypto.createPublicKey({key: Buffer.from(headers['lys-client-pub'], 'base64'), format: 'der', type: 'spki'});
            let key = crypto.createHash('sha256').update(crypto.diffieHellman({privateKey: server.privateKey, publicKey: client})).digest();
            let raw = Buffer.from(body, 'base64');
            let d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
            d.setAuthTag(raw.subarray(raw.length - 16));
            assert.strictEqual(JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()])).appId, 'silver');
            let rsp = {
                version: {current: version}, mainPackageCdnNodes: [`${NODE}/`, 'https://sppkgob.elementagames.com/'],
                fileListManifest: {manifestFileUrl: `glb/${version}/list.json`, manifestFileMd5: (listMd5 || list.md5).toUpperCase()},
                openCdnAuth: false, cdnAuthMap: {[NODE]: false}, ...data,
            };
            let iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
            return {code: 0, ret: Buffer.concat([iv, c.update(JSON.stringify(rsp)), c.final(), c.getAuthTag()]).toString('base64')};
        },
        async getJsonDigest(url) {
            calls.push(url);
            if (down.includes(new URL(url).hostname)) throw new Error('HTTP 503');
            return list;
        },
    };
}

async function run(opts = {}, existing = null) {
    let indexes = {};
    let http = fakeHttp(opts);
    let published = new Map((existing?.game_versions || []).map(v => [v.metadata.version, v.metadata.game_hash]));
    let manifest = await generateManifest('silverpalace_global', {
        existing, fetchState: () => fetchGameState(cfg, http, {published}), writeIndex: (n, t) => { indexes[n] = t; },
    });
    return {manifest, indexes, calls: http.calls};
}

const gate = (prev, next, indexes) => check(prev && JSON.stringify(prev), JSON.stringify(next), {
    allowedHostSuffixes: allow.output_host_suffixes, allowedUrls: allow.static_asset_urls, allowedUrlPrefixes: allow.output_url_prefixes,
    readIndex: n => { if (!(n in indexes)) throw new Error('missing'); return indexes[n]; },
});

test('publishes a raw-mode entry whose index carries each download path', async () => {
    let {manifest, indexes} = await run();
    let v = manifest.game_versions[0], [name] = Object.keys(indexes);
    assert.strictEqual(manifest.latest_version, '1.0.1.0');
    assert.strictEqual(v.metadata.download_mode, 'DOWNLOAD_MODE_RAW');
    assert.strictEqual(v.metadata.res_list_url, NODE);
    assert.strictEqual(v.metadata.index_file, `${cfg.index_base_url}/${name}`);
    assert.deepStrictEqual(v.game.full[0], {file_url: v.metadata.index_file, compressed_size: '12', decompressed_size: '12', file_hash: md5(indexes[name]), file_path: NODE, region_code: ''});
    assert.deepStrictEqual(JSON.parse(indexes[name]).resource.map(r => [r.dest, r.url]), [
        ['Engine/a+b.pak', 'cli/app/build/x/base/Engine/a%2Bb.pak'], ['SilverPalaceClient.exe', FILES[0].url],
    ]);
    assert.strictEqual(v.assets.en.game_background, v.assets.es.game_background);
    assert.strictEqual(gate(null, manifest, indexes), null);
});

test('an unchanged release costs one request; a new file list or version adds an index and keeps history', async () => {
    let first = await run();
    let again = await run({}, first.manifest);
    assert.strictEqual(again.manifest, first.manifest);
    assert.strictEqual(again.calls.length, 1);

    let republished = await run({files: [...FILES, file('new.pak', 1)]}, first.manifest);
    assert.strictEqual(republished.manifest.game_versions.length, 1);
    assert.notStrictEqual(republished.manifest.game_versions[0].metadata.index_file, first.manifest.game_versions[0].metadata.index_file);
    assert.strictEqual(gate(first.manifest, republished.manifest, republished.indexes), null);

    let next = await run({version: '1.1.0.0'}, first.manifest);
    assert.deepStrictEqual(next.manifest.game_versions.map(v => v.metadata.version), ['1.1.0.0', '1.0.1.0']);
    assert.strictEqual(gate(first.manifest, next.manifest, next.indexes), null);
});

test('falls back to the second endpoint and CDN node', async () => {
    let {manifest, calls} = await run({down: ['launch-server-ob.silverpalacegame.com', 'sppkgprod.silverpalacegame.com']});
    assert.strictEqual(manifest.game_versions[0].metadata.res_list_url, 'https://sppkgob.elementagames.com');
    assert.strictEqual(calls.length, 4);
});

test('fails closed on bad vendor data', async () => {
    await assert.rejects(run({listMd5: md5('other')}), /MD5 mismatch/);
    await assert.rejects(run({data: {openCdnAuth: true}}), /authentication/);
    await assert.rejects(run({files: []}), /no "files"/);
    for (let bad of [file('../x', 1), file('a', -1), file('a', 1, 'https://evil.example/a'), {...file('a', 1), full_md5: 'no'}]) {
        await assert.rejects(run({files: [bad]}), /malformed entry/);
    }
    assert.throws(() => buildIndex({files: [file('a', 1), file('a', 1)]}), /repeated/);
    assert.throws(() => normalizeGameData({}), /version/);
});

test('the publishing gate rejects a missing or tampered index and a foreign index or CDN URL', async () => {
    let {manifest, indexes} = await run();
    let [name] = Object.keys(indexes);
    assert.match(gate(null, manifest, {}), /missing or not valid/);
    assert.match(gate(null, manifest, {[name]: JSON.stringify({resource: [{dest: '../x', url: 'a', md5: md5('a'), size: 1}]})}), /malformed/);
    let tampered = edit => { let m = structuredClone(manifest); edit(m.game_versions[0].metadata); return gate(null, m, indexes); };
    assert.match(tampered(m => { m.res_list_url = 'https://evil.example'; }), /not on the allowlist/);
    assert.match(tampered(m => { m.index_file = `${cfg.index_base_url}/../../main/x.json`; }), /not on the allowlist/);
});

test('every endpoint in config is on the API allowlist', () => {
    const {hostAllowed} = require('../scripts/lib/safe_fetch');
    for (let u of real.launch_endpoints) assert.ok(hostAllowed(new URL(u).hostname, allow.api_hosts), u);
});
