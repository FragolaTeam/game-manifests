'use strict';
// Validates the portal files and writes catalog.json, the index of games the launcher reads first.
// Usage: node scripts/tools/build_catalog.js          write catalog.json (after adding, changing or retiring a game)
//        node scripts/tools/build_catalog.js --check  validate only; exit 1 when a file is invalid or catalog.json is stale
// Adding a game = a new games/<id>/ folder (game.json + its images) and one run of this tool. See docs/GAME_FORMAT.md.
const {readFileSync, readdirSync, existsSync, writeFileSync} = require('fs');
const {join} = require('path');
const {createHash} = require('crypto');
const {validateGame, validateVocabulary, portalFilePaths, buildCatalog} = require('../lib/portal');

const ROOT = join(__dirname, '..', '..');
const text = value => JSON.stringify(value, null, 2) + '\n';

// Fingerprint of a file's bytes: the first 16 hex digits of its SHA-256. Short on purpose (it is a change detector the launcher
// compares for equality, not a security measure) and stable across platforms because it hashes bytes, never text.
const revisionOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

// Everything the portal consists of, loaded from `root`; returns {portal, games, errors, catalog}.
function loadPortal(root = ROOT) {
    let read = p => JSON.parse(readFileSync(join(root, p), 'utf8'));
    let portal = read('config/portal.json');
    let tags = read(portal.vocabulary.tags), audio = read(portal.vocabulary.audio_languages);
    let ctx = {
        base_url: portal.base_url, manifests_base_url: portal.manifests_base_url, languages: portal.languages, tags: tags.tags, audio_languages: audio,
        common_settings: read(portal.common_settings), exists: p => existsSync(join(root, p)), manifests: read('repository.json').manifests,
    };
    let errors = validateVocabulary(tags, audio, portal.languages).map(e => `vocabulary: ${e}`);
    let games = [];
    let folders = readdirSync(join(root, 'games'), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
    for (let folder of folders) {
        let game;
        try { game = read(`games/${folder}/game.json`); } catch (e) { errors.push(`games/${folder}/game.json: ${e.message}`); continue; }
        for (let e of validateGame(game, folder, ctx)) errors.push(`games/${folder}/game.json: ${e}`);
        games.push(game);
    }
    for (let [what, pick] of [['id', g => g.id], ['library.folder_name', g => g.library?.folder_name], ['source.biz', g => g.source?.biz]]) {
        let seen = new Set();
        for (let g of games) { let v = pick(g); if (seen.has(v)) errors.push(`${what} "${v}" is used by more than one game`); seen.add(v); }
    }
    // A file that is missing or unreadable is already an error above (validateGame checks that images exist); it just gets no revision.
    let revisions = {};
    for (let path of portalFilePaths(portal, games, tags.tags)) {
        try { revisions[path] = revisionOf(readFileSync(join(root, path))); } catch { errors.push(`${path}: cannot be read to compute its revision`); }
    }
    return {portal, games, errors, catalog: buildCatalog(portal, games, revisions)};
}

function main(argv, root = ROOT) {
    let {errors, catalog} = loadPortal(root);
    if (errors.length) { console.error(errors.join('\n')); return 1; }
    let current = existsSync(join(root, 'catalog.json')) ? readFileSync(join(root, 'catalog.json'), 'utf8') : null;
    if (argv.includes('--check')) {
        if (current !== text(catalog)) { console.error('catalog.json is stale: run `node scripts/tools/build_catalog.js`'); return 1; }
        return 0;
    }
    if (current !== text(catalog)) writeFileSync(join(root, 'catalog.json'), text(catalog));
    console.log(`catalog.json: ${catalog.games.length} games`);
    return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = {loadPortal, main, revisionOf};
