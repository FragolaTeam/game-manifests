// The preload lifecycle (docs/STATE_MACHINES.md) has exactly five outcomes. This pins every transition by name, so a
// new branch in decidePreload cannot appear without a test and a docs row.
const test = require('node:test');
const assert = require('node:assert');
const {decidePreload, resolvePreload, PRELOAD_OUTCOME: O} = require('../scripts/hoyo_manifests');

const CFG = {file: 'x.json', name_prefix: 'X', name_suffix: '(Global)', audio_languages: []};
const game = {id: '1', field: 'game', file_url: 'https://e.hoyoverse.com/m', file_hash: 'h', chunk_prefix: 'https://e.hoyoverse.com/c', compressed: 1, decompressed: 2};
const data = tag => ({tag, build: {categories: [game]}, patches: []});
const old = {metadata: {version: '7.2.0'}, game: {full: [{}]}};
const run = (state, existing = null, latest = '7.1.0') => {
    let warnings = [];
    let r = decidePreload(CFG, state, existing, latest, m => warnings.push(m));
    return {...r, warnings};
};

test('fresh: valid pre_download published', () => {
    let r = run({preload: {data: data('7.2.0'), error: null}});
    assert.strictEqual(r.outcome, O.FRESH);
    assert.strictEqual(r.preload.metadata.version, '7.2.0');
    assert.deepStrictEqual(r.warnings, []);
});

test('absent: pre_download is null -> {} without warning', () => {
    let r = run({preload: {data: null, error: null}});
    assert.deepStrictEqual([r.outcome, r.preload, r.warnings], [O.ABSENT, {}, []]);
});

test('rejected: built but not newer than the live version -> {} + warning', () => {
    let r = run({preload: {data: data('7.1.0'), error: null}});
    assert.deepStrictEqual([r.outcome, r.preload], [O.REJECTED, {}]);
    assert.match(r.warnings[0], /not newer/);
});

test('kept-previous: failure while the old preload is still newer than live', () => {
    let r = run({preload: {data: null, error: 'HTTP 500'}}, {extra: {preload: old}});
    assert.strictEqual(r.outcome, O.KEPT_PREVIOUS);
    assert.strictEqual(r.preload, old);
    assert.match(r.warnings[0], /keeping the previous one/);
});

test('dropped: failure and nothing usable to keep (none, or no longer newer than live)', () => {
    for (let [existing, latest] of [[null, '7.1.0'], [{extra: {preload: old}}, '7.2.0']]) {
        let r = run({preload: {data: null, error: 'HTTP 500'}}, existing, latest);
        assert.deepStrictEqual([r.outcome, r.preload], [O.DROPPED, {}]);
        assert.match(r.warnings[0], /publishing none/);
    }
});

test('a build that throws (no game category) is a failure, not a crash', () => {
    let r = run({preload: {data: {tag: '7.2.0', build: {categories: []}, patches: []}, error: null}});
    assert.strictEqual(r.outcome, O.DROPPED);
});

test('resolvePreload is the value-only view of decidePreload', () => {
    let state = {preload: {data: data('7.2.0'), error: null}};
    assert.deepStrictEqual(resolvePreload(CFG, state, null, '7.1.0', () => {}), run(state).preload);
});

test('docs/STATE_MACHINES.md lists exactly the PRELOAD_OUTCOME values (docs cannot drift from code)', () => {
    const {readFileSync} = require('fs');
    const {join} = require('path');
    let doc = readFileSync(join(__dirname, '..', 'docs', 'STATE_MACHINES.md'), 'utf8');
    let section = doc.split('## 1. Preload lifecycle')[1].split('\n## ')[0];
    let documented = [...section.matchAll(/^\| `([a-z-]+)` \|/gm)].map(m => m[1]);
    assert.deepStrictEqual([...documented].sort(), Object.values(O).sort());
});
