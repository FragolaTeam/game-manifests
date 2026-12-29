// Architectural fitness functions (see docs/decisions/0006-architecture-rules-are-tests.md). Static checks over the
// source text: deterministic, offline, milliseconds. Each failure message says what to do.
const test = require('node:test');
const assert = require('node:assert');
const {sourceFiles, code, localRequires, importedNames} = require('./support/source');
const {join} = require('path');

const FILES = sourceFiles();
const LIB = FILES.filter(f => f.startsWith('scripts/lib/'));

test('no circular requires between source files', () => {
    let graph = new Map(FILES.map(f => [f, localRequires(f).filter(r => r.endsWith('.js'))]));
    let state = new Map(), stack = [];
    const visit = f => {
        if (state.get(f) === 'done') return;
        if (state.get(f) === 'open') assert.fail(`require cycle: ${[...stack.slice(stack.indexOf(f)), f].join(' -> ')}`);
        state.set(f, 'open'); stack.push(f);
        for (let d of graph.get(f) || []) visit(d);
        stack.pop(); state.set(f, 'done');
    };
    FILES.forEach(visit);
});

// [description, pattern, files that may use it]. Confining a capability to one module keeps the security and
// failure-handling guarantees of that module (allowlist, atomic write, validator independence) from being bypassed.
const CONFINED = [
    ['network access (use scripts/lib/safe_fetch.js)', /\bfetch\s*\(|globalThis\.fetch|require\((['"])(node:)?(https?|net|tls|dns)\1\)/, ['scripts/lib/safe_fetch.js']],
    ['child processes', /require\((['"])(node:)?child_process\1\)/, ['.github/scripts/validate_manifests.js']],
    ['manifest writes (use scripts/lib/save_manifest.js)', /\b(writeFile|writeFileSync|appendFile|appendFileSync|renameSync|unlinkSync|rmSync|copyFileSync|createWriteStream)\b/,
        ['scripts/lib/save_manifest.js', '.github/scripts/validate_manifests.js', 'scripts/tools/fix_doubled_diff_ids.js', 'scripts/tools/build_catalog.js']],
    ['process.exit / process.argv in library code (CLI entry points own them)', /process\.(exit|argv)\b/, FILES.filter(f => !f.startsWith('scripts/lib/'))],
    ['process.exitCode (only saveManifest reports failure)', /process\.exitCode/, ['scripts/lib/save_manifest.js']],
];
for (let [what, re, allowed] of CONFINED) {
    test(`confined: ${what}`, () => {
        let offenders = FILES.filter(f => !allowed.includes(f) && re.test(code(f)));
        assert.deepStrictEqual(offenders, [], `${offenders.join(', ')} may not use ${what}`);
    });
}

test('no unused imports', () => {
    let unused = [];
    for (let f of FILES) {
        let src = code(f);
        for (let n of importedNames(f)) {
            if (n.startsWith('_')) continue;
            let uses = src.match(new RegExp(`(?<![\\w$.])${n.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')) || [];
            if (uses.length < 2) unused.push(`${f}: ${n}`); // 1 = the declaration itself
        }
    }
    assert.deepStrictEqual(unused, []);
});

// Public interface: these names may not disappear or be renamed (callers: CI, tests, other tools). Additions are free.
const PUBLIC = {
    'scripts/hoyo_manifests.js': ['generateManifest', 'buildVersionEntry', 'buildRegionalEntry', 'buildPreloadEntry', 'buildRegionalPreloadEntry', 'resolvePreload', 'decidePreload', 'PRELOAD_OUTCOME', 'mergeManifest'],
    'scripts/kuro_manifests.js': ['generateManifest', 'buildVersionEntry', 'mergeManifest'],
    'scripts/elementa_manifests.js': ['generateManifest', 'buildVersionEntry', 'mergeManifest'],
    'scripts/lib/elementa_launcher.js': ['fetchGameState', 'requestGameData', 'normalizeGameData', 'decryptFileList', 'buildIndex', 'isSafePath'],
    'scripts/lib/hoyo_sophon.js': ['loadPreload', 'fetchGameState', 'fetchRegionalState', 'normalizeBuild', 'normalizePatches', 'normalizeAssets', 'LAUNCHER_ID', 'HYP', 'SOPHON'],
    'scripts/lib/kuro_launcher.js': ['fetchGameState', 'normalizeLauncher', 'normalizeBackground', 'totalSize', 'absUrl'],
    'scripts/lib/safe_fetch.js': ['getJson', 'getJsonDigest', 'postJson', 'requestJson', 'assertUrl', 'hostAllowed'],
    'scripts/lib/portal.js': ['SCHEMA', 'FEATURE_NAMES', 'OPTION_KINDS', 'validateGame', 'validateVocabulary', 'portalFilePaths', 'buildCatalog'],
    'scripts/lib/assets.js': ['ASSET_LANGUAGES', 'LOCALIZED_KEYS', 'buildAssets', 'localizedOf'],
    'scripts/lib/manifest.js': ['OUT_DIR', 'loadExisting', 'mergeManifest'],
    'scripts/lib/save_manifest.js': ['saveManifest', 'saveText'],
    'scripts/lib/games.js': ['gamesToRun'],
    'scripts/lib/versions.js': ['cmpVersion'],
    '.github/scripts/validate_manifests.js': ['check', 'checkUrls', 'checkPreload', 'checkIndexes', 'collectUrls'],
};
test('public exports of every module are kept', () => {
    for (let [file, names] of Object.entries(PUBLIC)) {
        let have = Object.keys(require(join(__dirname, '..', file)));
        assert.deepStrictEqual(names.filter(n => !have.includes(n)), [], `${file} lost an export; callers depend on it`);
    }
    // a new module in scripts/lib must be listed here, so its interface is a conscious decision
    assert.deepStrictEqual(LIB.filter(f => !PUBLIC[f]), [], 'add the new module and its exports to PUBLIC in test/fitness.test.js');
});
