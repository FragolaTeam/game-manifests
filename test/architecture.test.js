// Architecture invariants (docs/CONTRACTS.md). They turn the module boundaries from convention into failing tests.
const test = require('node:test');
const assert = require('node:assert');
const {read, localRequires} = require('./support/source');
const {readdirSync} = require('fs');
const {join} = require('path');

const ROOT = join(__dirname, '..');
const jsIn = dir => readdirSync(join(ROOT, dir)).filter(f => f.endsWith('.js')).map(f => `${dir}/${f}`);

test('scripts/lib modules depend only on other lib modules or config/ (never on a generator script)', () => {
    for (let f of jsIn('scripts/lib')) {
        for (let dep of localRequires(f)) {
            assert.ok(/^(scripts\/lib\/[a-z_]+\.js|config\/[a-z_]+\.json)$/.test(dep), `${f} requires ${dep}`);
        }
    }
});

test('generator scripts depend only on scripts/lib and config/', () => {
    for (let f of jsIn('scripts')) {
        for (let dep of localRequires(f)) {
            assert.ok(/^(scripts\/lib\/[a-z_]+\.js|config\/[a-z_]+\.json)$/.test(dep), `${f} requires ${dep}`);
        }
    }
});

test('the validator gate depends on no project code, only on config/allowed_hosts.json', () => {
    assert.deepStrictEqual(localRequires('.github/scripts/validate_manifests.js'), []);
});

test('every scripts/*.js is run by CI as a generator, so each must expose generateManifest and a CLI entry point', () => {
    assert.deepStrictEqual(jsIn('scripts').sort(), ['scripts/elementa_manifests.js', 'scripts/hoyo_manifests.js', 'scripts/kuro_manifests.js']);
    for (let f of jsIn('scripts')) {
        assert.strictEqual(typeof require(join(ROOT, f)).generateManifest, 'function', f);
        assert.match(read(f), /require\.main === module/, f);
    }
});

test('the validator keeps its own inline cmpVersion: it must agree with scripts/lib/versions.js', () => {
    const {cmpVersion} = require('../scripts/lib/versions');
    let src = read('.github/scripts/validate_manifests.js');
    let inline = new Function(`${src.match(/function cmpVersion[\s\S]*?\n\}\n/)[0]}; return cmpVersion;`)();
    let samples = ['1', '1.0', '1.0.0', '1.0.1', '1.10.0', '1.9.9', '10.0.0', '9.9.9', '7.2.0', '7.10.0', 'x', '1.x'];
    for (let a of samples) for (let b of samples) {
        assert.strictEqual(Math.sign(inline(a, b)), Math.sign(cmpVersion(a, b)), `${a} vs ${b}`);
    }
});
