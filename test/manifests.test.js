// Data fitness functions: the published manifests (branch `manifests`) must satisfy the pipeline's own invariants, so a
// bad edit fails here, before the next scheduled run. CI copies them in; locally run `npm run data` first.
const test = require('node:test');
const assert = require('node:assert');
const {existsSync} = require('fs');
const {join} = require('path');
const {read} = require('./support/source');
const {check} = require('../.github/scripts/validate_manifests.js');
const {cmpVersion} = require('../scripts/lib/versions');

const allow = JSON.parse(read('config/allowed_hosts.json'));
const games = Object.values(JSON.parse(read('config/games.json')));
const listed = JSON.parse(read('repository.json')).manifests;

test('repository.json lists exactly the manifest file of every game', () => {
    assert.deepStrictEqual([...listed].sort(), games.map(g => g.file).sort());
});

for (let file of listed) {
    if (!existsSync(join(__dirname, '..', file))) {
        test(`${file}: data checks`, {skip: 'not present, run `npm run data`'}, () => {});
        continue;
    }
    let text = read(file), m = JSON.parse(text);
    let game = games.find(g => g.file === file);

    test(`${file}: passes the publishing gate (shape, https, allowlisted hosts, preload)`, () => {
        assert.strictEqual(check(null, text, {allowedHostSuffixes: allow.output_host_suffixes, allowedUrls: allow.static_asset_urls, allowedUrlPrefixes: allow.output_url_prefixes}), null);
    });

    test(`${file}: versions are unique, newest first, and latest_version is the newest`, () => {
        let vs = m.game_versions.map(v => v.metadata.version);
        assert.strictEqual(new Set(vs).size, vs.length);
        assert.deepStrictEqual(vs, [...vs].sort((a, b) => cmpVersion(b, a)));
        assert.strictEqual(m.latest_version, vs[0]);
    });

    test(`${file}: identity matches config, sizes are digit strings (contracts.d.ts)`, () => {
        assert.strictEqual(m.display_name, game.display_name);
        assert.strictEqual(m.version, 1);
        let bad = [];
        (function walk(n, path) {
            if (Array.isArray(n)) n.forEach((x, i) => walk(x, `${path}[${i}]`));
            else if (n && typeof n === 'object') for (let [k, v] of Object.entries(n)) {
                if (/^(compressed|decompressed)_size$/.test(k) && !/^\d+$/.test(String(v))) bad.push(`${path}.${k}=${JSON.stringify(v)}`);
                if (/^(compressed|decompressed)_size$/.test(k) && typeof v !== 'string') bad.push(`${path}.${k} is ${typeof v}`);
                walk(v, `${path}.${k}`);
            }
        })(m, '$');
        assert.deepStrictEqual(bad, []);
    });
}
