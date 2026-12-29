'use strict';
// Client for the Elementa launcher API (Silver Palace). Elementa publishes a "raw" file list like Kuro's, with two
// differences: the list is AES encrypted, and a file's download path (`url`) is not its path on disk (`file_path`).
// The launcher cannot read that, so the generator publishes its own plain index:
//   {resource: [{dest, md5, size, url}]}      Kuro's index shape plus `url`, relative to metadata.res_list_url.
// Every assumption about Elementa's response shapes lives in normalizeGameData() / buildIndex().
const crypto = require('crypto');
const safeFetch = require('./safe_fetch');

const VERSION_RE = /^\d+(\.\d+)*$/;
const MD5_RE = /^[0-9a-f]{32}$/i;

// One request envelope: ephemeral P-256 ECDH -> SHA-256 -> AES-256-GCM, signed with HMAC-SHA256. Built per attempt, so
// a nonce is never sent twice.
function seal(cfg, payload) {
    let server = crypto.createPublicKey({key: Buffer.from(cfg.server_public_key, 'base64'), format: 'der', type: 'spki'});
    let {publicKey, privateKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    let key = crypto.createHash('sha256').update(crypto.diffieHellman({privateKey, publicKey: server})).digest();
    let iv = crypto.randomBytes(12);
    let cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    let sealed = Buffer.concat([iv, cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()]);
    let timestamp = String(Math.floor(Date.now() / 1000)), nonce = crypto.randomUUID();
    let signKey = Buffer.from(Buffer.from(cfg.manifest_key, 'ascii').toString('base64'), 'ascii');
    let signature = crypto.createHmac('sha256', signKey)
        .update(`launch-server\n${timestamp}\n${nonce}\n${crypto.createHash('sha256').update(sealed).digest('hex')}`)
        .digest('hex');
    return {
        key,
        body: sealed.toString('base64'),
        headers: {
            'content-type': 'application/json',
            'lys-service': 'launch-server',
            'lys-client-pub': publicKey.export({format: 'der', type: 'spki'}).toString('base64'),
            'lys-timestamp': timestamp,
            'lys-nonce': nonce,
            'lys-sign': signature,
            'lys-request-base64encoded': 'true',
        },
    };
}

function open(key, encoded) {
    let raw = Buffer.from(encoded, 'base64');
    let decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8'));
}

async function requestGameData(cfg, http = safeFetch) {
    let lastError;
    for (let url of cfg.launch_endpoints) {
        try {
            let {key, body, headers} = seal(cfg, {
                appId: cfg.app_id, baseVersion: '', clientIp: '', env: '', launchPlatform: cfg.launch_platform, region: '',
            });
            let rsp = await http.requestJson(url, {method: 'POST', body, headers, retries: 0});
            if (rsp.code !== 0) throw new Error(`Elementa API: code ${rsp.code}`);
            let encoded = rsp.ret || rsp.data;
            if (!encoded) throw new Error('Elementa API: missing payload');
            return open(key, encoded);
        } catch (e) {
            lastError = e;
        }
    }
    throw lastError;
}

// Raw game data -> {version, cdnNodes, manifestPath, manifestMd5}
function normalizeGameData(raw) {
    let version = raw?.version?.current;
    let list = raw?.fileListManifest;
    let nodes = raw?.mainPackageCdnNodes;
    if (!VERSION_RE.test(version || '')) throw new Error('game data: missing or invalid version.current');
    if (!list?.manifestFileUrl || !MD5_RE.test(list.manifestFileMd5 || '')) throw new Error('game data: missing fileListManifest');
    if (!Array.isArray(nodes) || nodes.length === 0) throw new Error('game data: no mainPackageCdnNodes');
    // Signed CDN URLs would expire inside a published manifest.
    if (raw.openCdnAuth || Object.values(raw.cdnAuthMap || {}).some(Boolean)) throw new Error('game data: the CDN now requires authentication');
    return {
        version,
        cdnNodes: nodes.map(n => String(n).replace(/\/+$/, '')),
        manifestPath: String(list.manifestFileUrl).replace(/^\/+/, ''),
        manifestMd5: list.manifestFileMd5.toLowerCase(),
    };
}

function decryptFileList(cfg, outer) {
    if (typeof outer?.encryptData !== 'string') throw new Error('file list: no "encryptData"');
    let decipher = crypto.createDecipheriv('aes-192-cbc', Buffer.from(cfg.manifest_key, 'ascii'), Buffer.from(cfg.manifest_iv, 'ascii'));
    let plain = Buffer.concat([decipher.update(Buffer.from(outer.encryptData, 'base64')), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
}

// A relative path that stays inside its base, both as a file name and as part of a URL.
const isSafePath = p => typeof p === 'string' && !/[\\?#\0\r\n]|:\/\//.test(p)
    && p.split('/').every(s => s !== '' && s !== '.' && s !== '..');

// Decrypted file list -> {index, size}. Any bad entry rejects the whole version: nothing is published half-way.
function buildIndex(list) {
    if (!Array.isArray(list?.files) || list.files.length === 0) throw new Error('file list: no "files"');
    let seen = new Set(), size = 0;
    let resource = list.files.map(f => {
        if (!isSafePath(f?.file_path) || !isSafePath(f.url) || !MD5_RE.test(f.full_md5 || '') || !Number.isSafeInteger(f.size) || f.size < 0) {
            throw new Error(`file list: malformed entry ${JSON.stringify(f?.file_path)}`);
        }
        if (seen.has(f.file_path)) throw new Error(`file list: repeated file ${f.file_path}`);
        seen.add(f.file_path);
        size += f.size;
        return {dest: f.file_path, md5: f.full_md5.toLowerCase(), size: f.size, url: f.url};
    }).sort((a, b) => (a.dest < b.dest ? -1 : 1)); // stable bytes whatever order the vendor uses
    if (!Number.isSafeInteger(size) || size === 0) throw new Error(`file list: implausible total size ${size}`);
    return {index: {resource}, size};
}

// published: Map version -> upstream manifest MD5 already in our manifest. An unchanged version stops after the (small)
// game data request.
async function fetchGameState(cfg, http = safeFetch, {published = new Map()} = {}) {
    let data = normalizeGameData(await requestGameData(cfg, http));
    if (published.get(data.version) === data.manifestMd5) return {...data, upToDate: true};
    let lastError;
    for (let node of data.cdnNodes) {
        try {
            let {json, md5} = await http.getJsonDigest(`${node}/${data.manifestPath}`);
            if (md5.toLowerCase() !== data.manifestMd5) throw new Error('file list: MD5 mismatch');
            return {...data, cdnNode: node, ...buildIndex(decryptFileList(cfg, json))};
        } catch (e) {
            lastError = e;
        }
    }
    throw lastError;
}

module.exports = {fetchGameState, requestGameData, normalizeGameData, decryptFileList, buildIndex, isSafePath};
