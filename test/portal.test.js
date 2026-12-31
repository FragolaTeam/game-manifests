// The "portal" files the launcher reads (catalog.json, games/<id>/game.json, vocabulary, common settings): the real ones
// must be valid, and every validation rule must fail on a mutation of a real game. Format: docs/GAME_FORMAT.md.
const test = require('node:test');
const assert = require('node:assert');
const {readFileSync, existsSync, cpSync, mkdtempSync, rmSync, writeFileSync, readdirSync} = require('fs');
const {join} = require('path');
const {tmpdir} = require('os');
const {loadPortal, main, revisionOf} = require('../scripts/tools/build_catalog');
const {validateGame, buildCatalog, portalFilePaths} = require('../scripts/lib/portal');

const ROOT = join(__dirname, '..');
const real = loadPortal(ROOT);
const byId = id => real.games.find(g => g.id === id);
const clone = o => JSON.parse(JSON.stringify(o));
const ctx = {
    base_url: real.portal.base_url, manifests_base_url: real.portal.manifests_base_url, languages: real.portal.languages, exists: p => existsSync(join(ROOT, p)),
    tags: JSON.parse(readFileSync(join(ROOT, 'vocabulary/tags.json'), 'utf8')).tags,
    audio_languages: JSON.parse(readFileSync(join(ROOT, 'vocabulary/audio_languages.json'), 'utf8')),
    common_settings: JSON.parse(readFileSync(join(ROOT, 'common/settings.json'), 'utf8')),
    manifests: JSON.parse(readFileSync(join(ROOT, 'repository.json'), 'utf8')).manifests,
};
const errorsOf = (game, folder = game.id) => validateGame(game, folder, ctx);
const mutate = (id, fn) => { let g = clone(byId(id)); fn(g); return errorsOf(g, id); };
const has = (errors, text) => assert.ok(errors.some(e => e.includes(text)), `expected an error containing "${text}", got ${JSON.stringify(errors)}`);

test('the real portal is valid and catalog.json is current', () => {
    assert.deepStrictEqual(real.errors, []);
    assert.strictEqual(main(['--check']), 0);
    assert.deepStrictEqual(JSON.parse(readFileSync(join(ROOT, 'catalog.json'), 'utf8')), real.catalog);
});

test('every game folder is in the catalog, in display order, and every entry points at a game.json that exists', () => {
    let folders = readdirSync(join(ROOT, 'games'), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
    assert.deepStrictEqual(real.catalog.games.map(g => g.id).sort(), folders);
    let orders = real.catalog.games.map(g => g.order);
    assert.deepStrictEqual(orders, [...orders].sort((a, b) => a - b));
    for (let g of real.catalog.games) assert.ok(existsSync(join(ROOT, g.manifest.slice(real.portal.base_url.length + 1))), g.manifest);
});

test('every game publishes real images (AVIF) and its download manifest is one the pipeline maintains', () => {
    for (let g of real.games) {
        for (let k of ['logo', 'poster']) {
            let bytes = readFileSync(join(ROOT, g.media[k].slice(real.portal.base_url.length + 1)));
            assert.strictEqual(bytes.subarray(4, 12).toString('latin1'), 'ftypavif', `${g.id} ${k} is not an AVIF file`);
        }
        let games = JSON.parse(readFileSync(join(ROOT, 'config/games.json'), 'utf8'));
        assert.ok(games[g.source.biz], `${g.id}: ${g.source.biz} is not in config/games.json`);
        assert.strictEqual(games[g.source.biz].file, `${g.source.biz}.json`);
    }
});

test('the launcher games and their specifics are all described (what used to be hardcoded in the launcher)', () => {
    let ids = real.games.map(g => g.id);
    assert.deepStrictEqual(ids.sort(), ['genshin-impact', 'honkai-impact-3rd', 'honkai-star-rail', 'petit-planet', 'silver-palace', 'wuthering-waves', 'zenless-zone-zero']);
    assert.deepStrictEqual(byId('silver-palace').features, {}); // no FPS unlocker
    assert.deepStrictEqual(byId('silver-palace').settings.options, byId('wuthering-waves').settings.options.filter(o => o.id === 'graphics_api'));
    let feature = (id, f) => byId(id).features[f];
    assert.deepStrictEqual(feature('genshin-impact', 'fps_unlock').presets, [75, 90, 100, 120, 144, 165, 240]);
    assert.strictEqual(feature('genshin-impact', 'fps_unlock').uses_delays, true);
    assert.deepStrictEqual(feature('honkai-star-rail', 'fps_unlock').presets, [75, 90, 100, 120]);
    assert.strictEqual(feature('zenless-zone-zero', 'fps_unlock'), undefined); // it has its own "Unlimited" option
    assert.strictEqual(feature('wuthering-waves', 'fps_unlock').game_dir, 'install_root');
    assert.deepStrictEqual(byId('wuthering-waves').settings.options.find(o => o.id === 'graphics_api').choices.map(c => c.launch_args[0]), ['-dx12', '-dx11']);
    assert.deepStrictEqual(Object.keys(byId('honkai-impact-3rd').features), ['fps_unlock']);
    assert.deepStrictEqual(feature('petit-planet', 'voice_packs').languages, ['en-us', 'ja-jp', 'ko-kr', 'zh-cn']);
    assert.strictEqual(byId('petit-planet').library.folder_name, 'Petit Planet');
});

test('the VSync switch is offered only where ichigo-unlock is meant to control it', () => {
    let offered = real.games.filter(g => g.features.fps_unlock?.vsync_toggle).map(g => g.source.biz).sort();
    assert.deepStrictEqual(offered, ['hk4e_global', 'hyg_global']);
    let spec = ctx.common_settings.settings.find(s => s.id === 'vsync');
    assert.strictEqual(spec.default, true); // on = the unlocker is not asked to change anything
    assert.strictEqual(spec.requires_flag, 'features.fps_unlock.vsync_toggle');
});

test('every game\'s library folder is its English name (no exceptions)', () => {
    for (let g of real.games) assert.strictEqual(g.library.folder_name, g.name.en, g.id);
});

test('a minimal new game (no features, no options) is valid: adding one needs no schema change', () => {
    let g = clone(byId('petit-planet'));
    g.id = 'tiny-game'; g.features = {}; g.settings = {overrides: {}, options: []};
    g.media.logo = g.media.logo.replace('petit-planet', 'tiny-game'); g.media.poster = g.media.poster.replace('petit-planet', 'tiny-game');
    let c = {...ctx, exists: p => p.startsWith('games/tiny-game/') || ctx.exists(p)};
    assert.deepStrictEqual(validateGame(g, 'tiny-game', c), []);
});

test('identity, translations, tags and images are enforced', () => {
    has(mutate('petit-planet', g => { g.id = 'other'; }), 'must equal its folder name');
    has(mutate('petit-planet', g => { delete g.description.es; }), 'description.es: missing');
    has(mutate('petit-planet', g => { g.name.fr = 'x'; }), 'name.fr: language is not in config/portal.json');
    has(mutate('petit-planet', g => { g.tags.push('nope'); }), '"nope" is not in vocabulary');
    has(mutate('petit-planet', g => { g.tags.push(g.tags[0]); }), 'without repeats');
    has(mutate('petit-planet', g => { g.media.poster = g.media.poster.replace('poster', 'missing'); }), 'does not exist');
    has(mutate('petit-planet', g => { g.media.logo = 'https://example.org/logo.avif'; }), 'must be a raw URL under');
    has(mutate('petit-planet', g => { g.media.logo = g.media.logo.replace('petit-planet', 'genshin-impact'); }), 'media.logo');
    has(mutate('petit-planet', g => { g.library.folder_name = '../x'; }), 'library.folder_name');
});

test('source, install and launch are enforced', () => {
    has(mutate('petit-planet', g => { g.source.biz = 'zzz_global'; }), 'is not listed in repository.json');
    has(mutate('petit-planet', g => { delete g.source.game_id; }), 'game_id: required');
    has(mutate('wuthering-waves', g => { g.source.game_id = 'x'; }), 'only hoyoverse');
    has(mutate('petit-planet', g => { g.source.vendor = 'nope'; }), 'source.vendor');
    has(mutate('petit-planet', g => { g.install.executables = []; }), 'install.executables');
    has(mutate('petit-planet', g => { g.install.executable_subdirs = ['../x']; }), 'executable_subdirs');
    has(mutate('petit-planet', g => { g.launch.steam_game_id = 'abc'; }), 'launch:');
});

test('optional capabilities: live catalogue, version file and installed voice markers are enforced', () => {
    has(mutate('petit-planet', g => { g.source.live.protocol = 'x'; }), 'source.live.protocol');
    has(mutate('petit-planet', g => { g.source.live.branches_url = 'https://a.example/x'; }), 'branches_url');
    has(mutate('petit-planet', g => { g.source.live.build_url = 'http://a.example/x'; }), 'build_url');
    has(mutate('petit-planet', g => { g.install.version_file.path = '../config.ini'; }), 'version_file.path');
    has(mutate('petit-planet', g => { g.install.version_file.path = 'game.exe'; }), 'version_file.path');
    has(mutate('petit-planet', g => { g.install.version_file.template = 'x'; }), 'version_file.template');
    has(mutate('genshin-impact', g => { g.features.voice_packs.installed_markers['xx-xx'] = 'a'; }), 'installed_markers');
    has(mutate('wuthering-waves', g => { g.launch.disabled_dlls = ['a;b=n']; }), 'disabled_dlls');
});

test('launcher ticket: every field is enforced, typos included', () => {
    const ticket = fn => mutate('silver-palace', g => fn(g.launch.launcher_ticket));
    has(mutate('silver-palace', g => { g.launch.launcher_ticket = null; }), 'launcher_ticket: must be an object');
    has(ticket(t => { t.driv = 'g'; }), 'driv: unknown key');
    has(ticket(t => { t.protocol = 'pipe'; }), 'protocol');
    for (let path of ['../x.exe', '/x.exe', 'c:/x.exe', 'a\\x.exe', '.hidden/x.exe', undefined]) has(ticket(t => { t.executable = path; }), 'executable');
    for (let drive of ['c', 'z', 'G', 'gg']) has(ticket(t => { t.drive = drive; }), 'drive');
    has(ticket(t => { t.mapping_prefix = 'a b'; }), 'mapping_prefix');
    has(ticket(t => { t.mapping_size = 16; }), 'mapping_size');
    has(ticket(t => { t.cipher.algorithm = 'rot13'; }), 'cipher');
    has(ticket(t => { t.cipher.key = 'short'; }), 'cipher');
    has(ticket(t => { t.cipher.iv = 'short'; }), 'cipher');
    has(ticket(t => { t.args = '-Key'; }), 'args');
    has(ticket(t => { t.payload = []; }), 'payload');
    has(ticket(t => { t.args.push('{nope}'); }), 'unknown placeholder {nope}');
    has(ticket(t => { t.payload.nested = {deeper: ['{gamedir}']}; }), 'unknown placeholder {gamedir}');
    assert.deepStrictEqual(ticket(t => { delete t.drive; }), []); // the drive is optional
});

test('features: unknown ones and malformed fps / wish / voice data are rejected', () => {
    has(mutate('petit-planet', g => { g.features.teleport = {}; }), 'unknown feature');
    has(mutate('genshin-impact', g => { g.features.fps_unlock.presets = [90, 75]; }), 'strictly ascending');
    has(mutate('genshin-impact', g => { g.features.fps_unlock.presets.push(999); }), 'within custom.min..custom.max');
    has(mutate('genshin-impact', g => { g.features.fps_unlock.default = 5; }), 'fps_unlock.default');
    has(mutate('genshin-impact', g => { g.features.fps_unlock.game_dir = 'x'; }), 'game_dir');
    has(mutate('honkai-star-rail', g => { g.features.fps_unlock.registry = {key: 'k'}; }), 'registry');
    has(mutate('genshin-impact', g => { g.features.fps_unlock.vsync_toggle = 'yes'; }), 'vsync_toggle');
    has(mutate('genshin-impact', g => { delete g.features.wish_history.screen_label.es; }), 'screen_label.es');
    has(mutate('genshin-impact', g => { g.features.voice_packs.languages.push('xx-xx'); }), 'voice_packs.languages');
    has(mutate('genshin-impact', g => { g.features.voice_packs.default = ['fr-fr']; }), 'voice_packs.default');
});

test('settings: overrides only touch overridable common settings; options cannot collide and constraints must resolve', () => {
    has(mutate('petit-planet', g => { g.settings.overrides.runner = 'x'; }), 'cannot be overridden');
    has(mutate('petit-planet', g => { g.settings.overrides.nothing = 1; }), 'not a common setting');
    has(mutate('petit-planet', g => { g.settings.overrides.dxvk_hud = 'loud'; }), 'invalid value');
    assert.deepStrictEqual(mutate('petit-planet', g => { g.settings.overrides.gamemode = true; }), []);
    has(mutate('wuthering-waves', g => { g.settings.options[0].id = 'fsr'; }), 'collides with a common setting');
    has(mutate('wuthering-waves', g => { g.settings.options[0].default = 'dx9'; }), 'default: must be one of the choices');
    has(mutate('wuthering-waves', g => { g.settings.options[0].kind = 'slider'; }), 'kind');
    has(mutate('wuthering-waves', g => { delete g.settings.options[0].label.es; }), 'label.es');
    has(mutate('wuthering-waves', g => { g.settings.options[0].constraints[0].disable = 'nope'; }), 'neither a common setting nor an option');
    has(mutate('wuthering-waves', g => { g.settings.options[0].constraints[0].when.equals = 'dx9'; }), 'is not a choice');
    has(mutate('wuthering-waves', g => { g.settings.options[1].environment_key = ''; }), 'environment_key');
    has(mutate('wuthering-waves', g => { g.settings.options[0].choices[0].launch_args = 'x'; }), 'launch_args');
});

test('loadPortal: duplicate folder names, a broken game.json and a stale catalog are reported', () => {
    let dir = mkdtempSync(join(tmpdir(), 'portal-'));
    try {
        for (let p of ['config', 'common', 'vocabulary', 'games', 'repository.json', 'catalog.json']) cpSync(join(ROOT, p), join(dir, p), {recursive: true});
        assert.deepStrictEqual(loadPortal(dir).errors, []);
        let g = clone(byId('petit-planet'));
        cpSync(join(dir, 'games/petit-planet'), join(dir, 'games/twin'), {recursive: true});
        g.id = 'twin'; g.media.logo = g.media.logo.replace('petit-planet', 'twin'); g.media.poster = g.media.poster.replace('petit-planet', 'twin');
        writeFileSync(join(dir, 'games/twin/game.json'), JSON.stringify(g));
        let errors = loadPortal(dir).errors;
        has(errors, 'library.folder_name "Petit Planet" is used by more than one game');
        has(errors, 'source.biz "hyg_global" is used by more than one game');
        writeFileSync(join(dir, 'games/twin/game.json'), '{nope');
        has(loadPortal(dir).errors, 'games/twin/game.json');
        rmSync(join(dir, 'games/twin'), {recursive: true});
        writeFileSync(join(dir, 'catalog.json'), '{}\n');
        assert.strictEqual(main(['--check'], dir), 1);
        assert.strictEqual(main([], dir), 0); // writing repairs it
        assert.strictEqual(main(['--check'], dir), 0);
    } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('buildCatalog orders by `order`, then id', () => {
    let portal = {base_url: 'B', default_language: 'en', languages: ['en'], vocabulary: {tags: 't', audio_languages: 'a'}, common_settings: 'c'};
    let games = [{id: 'b', order: 1, name: {}}, {id: 'a', order: 1, name: {}}, {id: 'c', order: 0, name: {}}];
    assert.deepStrictEqual(buildCatalog(portal, games).games.map(g => g.id), ['c', 'a', 'b']);
});

// The launcher skips every request whose revision it already holds (docs/GAME_FORMAT.md, "Request budget"), so a wrong,
// missing or stale revision is a bug that either hides an update or wastes requests: each of those is a test below.
test('catalog.json carries a revision for every file the launcher downloads, and for nothing else', () => {
    let tags = JSON.parse(readFileSync(join(ROOT, 'vocabulary/tags.json'), 'utf8')).tags;
    let expected = portalFilePaths(real.portal, real.games, tags);
    assert.deepStrictEqual(Object.keys(real.catalog.revisions), expected);
    for (let g of real.games) for (let p of [`games/${g.id}/game.json`, `games/${g.id}/logo.avif`, `games/${g.id}/poster.avif`]) assert.ok(expected.includes(p), p);
    for (let t of Object.values(tags)) assert.ok(expected.includes(t.icon.slice(real.portal.base_url.length + 1)), t.icon);
    for (let p of [real.portal.vocabulary.tags, real.portal.vocabulary.audio_languages, real.portal.common_settings]) assert.ok(expected.includes(p), p);
    assert.ok(!expected.includes('catalog.json'), 'catalog.json cannot carry its own revision');
    assert.ok(!expected.some(p => p.endsWith('_global.json')), 'download manifests change every run and are not part of the portal');
});

test('every revision is the fingerprint of the bytes in the repository', () => {
    for (let [path, revision] of Object.entries(real.catalog.revisions)) {
        assert.match(revision, /^[0-9a-f]{16}$/, path);
        assert.strictEqual(revision, revisionOf(readFileSync(join(ROOT, path))), path);
    }
    assert.strictEqual(revisionOf(Buffer.from('abc')), 'ba7816bf8f01cfea'); // SHA-256("abc") starts with ba7816bf8f01cfea
});

test('changing one byte of one portal file changes its revision and no other', () => {
    let dir = mkdtempSync(join(tmpdir(), 'portal-rev-'));
    try {
        for (let p of ['config', 'common', 'vocabulary', 'games', 'repository.json', 'catalog.json']) cpSync(join(ROOT, p), join(dir, p), {recursive: true});
        let before = loadPortal(dir).catalog.revisions;
        assert.deepStrictEqual(before, real.catalog.revisions); // deterministic: same bytes, same fingerprints
        let logo = join(dir, 'games/petit-planet/logo.avif');
        let bytes = readFileSync(logo);
        bytes[bytes.length - 1] ^= 0xff;
        writeFileSync(logo, bytes);
        let after = loadPortal(dir);
        assert.deepStrictEqual(after.errors, []);
        let changed = Object.keys(before).filter(k => before[k] !== after.catalog.revisions[k]);
        assert.deepStrictEqual(changed, ['games/petit-planet/logo.avif']);
        assert.strictEqual(main(['--check'], dir), 1, 'a changed image makes catalog.json stale until it is rebuilt');
        assert.strictEqual(main([], dir), 0);
        assert.strictEqual(main(['--check'], dir), 0);
    } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('buildCatalog sorts the revisions and portalFilePaths ignores URLs outside the repository', () => {
    let portal = {base_url: 'B', default_language: 'en', languages: ['en'], vocabulary: {tags: 'v/t.json', audio_languages: 'v/a.json'}, common_settings: 'c.json'};
    assert.deepStrictEqual(Object.keys(buildCatalog(portal, [], {'z.json': '1', 'a.json': '2'}).revisions), ['a.json', 'z.json']);
    assert.deepStrictEqual(buildCatalog(portal, []).revisions, {});
    let games = [{id: 'g', media: {logo: 'B/games/g/logo.avif', poster: 'https://elsewhere/poster.avif'}}];
    let tags = {rpg: {icon: 'B/v/i/rpg.svg'}, odd: {icon: 'https://elsewhere/x.svg'}, bare: {}};
    assert.deepStrictEqual(portalFilePaths(portal, games, tags), ['c.json', 'games/g/game.json', 'games/g/logo.avif', 'v/a.json', 'v/i/rpg.svg', 'v/t.json']);
});
