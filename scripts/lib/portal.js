'use strict';
// Validation and indexing of the hand-written "portal" files: games/<id>/game.json, vocabulary/*.json,
// common/settings.json and the generated catalog.json. Pure: nothing here reads a file or the network (`exists` and the
// parsed documents are injected), so every rule is testable. Format reference: docs/GAME_FORMAT.md.
const SCHEMA = 1;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const BIZ_RE = /^[a-z0-9]+_[a-z0-9]+$/;
const FEATURE_NAMES = ['fps_unlock', 'wish_history', 'voice_packs'];
const OPTION_KINDS = ['choice', 'toggle', 'number', 'text'];
const OPTION_UIS = ['settings', 'environment'];
const VENDORS = ['hoyoverse', 'kuro', 'elementa'];
const STORE_PROVIDERS = ['google-play'];
const FPS_GAME_DIRS = ['executable_dir', 'install_root'];
const LIVE_PROTOCOLS = ['branch-build'];
const TICKET_PROTOCOLS = ['shared-memory'];
const TICKET_CIPHERS = ['aes-cbc'];
const TICKET_KEYS = ['protocol', 'executable', 'drive', 'mapping_prefix', 'mapping_size', 'cipher', 'args', 'payload'];
const TICKET_PLACEHOLDERS = ['key', 'game_dir', 'device_id', 'datetime', 'timestamp', 'cipher_key_base64'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = v => typeof v === 'string' && v.trim() !== '';
const isInt = v => Number.isInteger(v) && v > 0;
const safeSegment = s => isStr(s) && !/[\\/]/.test(s) && s !== '.' && s !== '..';
const isHttps = v => isStr(v) && v.startsWith('https://');
const safeSubdir = s => isStr(s) && !s.startsWith('/') && !s.split('/').some(p => p === '' || p === '.' || p === '..');

// A map {language: text} that has a non-empty text for EVERY language of the portal: a missing translation is a
// mistake in the repository, not something the launcher should paper over.
function checkLocalized(value, where, languages, errors) {
    if (!isObj(value)) return void errors.push(`${where}: must be an object {${languages.join(', ')}}`);
    for (let lang of languages) if (!isStr(value[lang])) errors.push(`${where}.${lang}: missing or empty`);
    for (let lang of Object.keys(value)) if (!languages.includes(lang)) errors.push(`${where}.${lang}: language is not in config/portal.json`);
}

// Raw URL of a file of this repository: base_url + "/" + path, and the file must exist.
function checkRepoUrl(url, where, ctx, errors, prefix = '') {
    if (!isStr(url) || !url.startsWith(`${ctx.base_url}/${prefix}`)) return void errors.push(`${where}: must be a raw URL under ${ctx.base_url}/${prefix}`);
    let path = url.slice(ctx.base_url.length + 1);
    if (path.includes('..') || path.includes('?') || path.includes('#')) errors.push(`${where}: unexpected characters in ${path}`);
    else if (!ctx.exists(path)) errors.push(`${where}: ${path} does not exist in the repository`);
}

function commonSettingIds(common) {
    return new Map((common?.settings || []).map(s => [s.id, s]));
}

function checkFeatures(features, ctx, errors) {
    if (!isObj(features)) return void errors.push('features: must be an object (use {} for none)');
    for (let [name, f] of Object.entries(features)) {
        let w = `features.${name}`;
        if (!FEATURE_NAMES.includes(name)) { errors.push(`${w}: unknown feature (known: ${FEATURE_NAMES.join(', ')})`); continue; }
        if (!isObj(f)) { errors.push(`${w}: must be an object`); continue; }
        if (name === 'fps_unlock') {
            if (!isStr(f.unlocker_id)) errors.push(`${w}.unlocker_id: missing`);
            let p = f.presets;
            if (!Array.isArray(p) || p.length === 0 || !p.every(isInt) || p.some((v, i) => i > 0 && v <= p[i - 1])) errors.push(`${w}.presets: must be a non-empty strictly ascending list of positive integers`);
            let c = f.custom;
            if (!isObj(c) || !isInt(c.min) || !isInt(c.max) || c.min > c.max) errors.push(`${w}.custom: must be {min, max} with min <= max`);
            else {
                if (Array.isArray(p) && p.some(v => v < c.min || v > c.max)) errors.push(`${w}.presets: every preset must lie within custom.min..custom.max`);
                if (!isInt(f.default) || f.default < c.min || f.default > c.max) errors.push(`${w}.default: must be an integer within custom.min..custom.max`);
            }
            if (typeof f.uses_delays !== 'boolean') errors.push(`${w}.uses_delays: must be true or false`);
            // optional: absent means the game offers no VSync switch
            if (f.vsync_toggle !== undefined && typeof f.vsync_toggle !== 'boolean') errors.push(`${w}.vsync_toggle: must be true or false`);
            if (!FPS_GAME_DIRS.includes(f.game_dir)) errors.push(`${w}.game_dir: must be one of ${FPS_GAME_DIRS.join(', ')}`);
            let r = f.registry;
            if (r !== null && !(isObj(r) && isStr(r.key) && isStr(r.prefix) && Array.isArray(r.fields) && r.fields.length > 0 && r.fields.every(isStr))) errors.push(`${w}.registry: must be null or {key, prefix, fields[]}`);
        } else if (name === 'wish_history') {
            if (!isStr(f.biz_prefix) || !/^[a-z0-9]+$/.test(f.biz_prefix)) errors.push(`${w}.biz_prefix: missing or not a lowercase word`);
            checkLocalized(f.screen_label, `${w}.screen_label`, ctx.languages, errors);
        } else if (name === 'voice_packs') {
            let known = Object.keys(ctx.audio_languages?.languages || {});
            let langs = f.languages;
            if (!Array.isArray(langs) || langs.length === 0 || new Set(langs).size !== langs.length || !langs.every(l => known.includes(l))) errors.push(`${w}.languages: must be a non-empty list of distinct codes from vocabulary/audio_languages.json`);
            else if (!Array.isArray(f.default) || !f.default.every(l => langs.includes(l))) errors.push(`${w}.default: must be a list of codes from languages`);
            let m = f.installed_markers;
            if (m !== undefined && !(isObj(m) && Object.entries(m).every(([code, file]) => Array.isArray(langs) && langs.includes(code) && safeSegment(file)))) errors.push(`${w}.installed_markers: must map codes from languages to file names`);
        }
    }
}

function checkOptions(settings, ctx, errors) {
    if (!isObj(settings)) return void errors.push('settings: must be {overrides, options}');
    let common = commonSettingIds(ctx.common_settings);
    let overrides = settings.overrides;
    if (!isObj(overrides)) errors.push('settings.overrides: must be an object (use {} for none)');
    else for (let [id, value] of Object.entries(overrides)) {
        let spec = common.get(id), w = `settings.overrides.${id}`;
        if (!spec) errors.push(`${w}: not a common setting`);
        else if (!spec.overridable) errors.push(`${w}: this common setting cannot be overridden`);
        else if (spec.kind === 'toggle' ? typeof value !== 'boolean' : spec.kind === 'choice' ? !spec.values.includes(value) : typeof value !== 'string') errors.push(`${w}: invalid value`);
    }
    let options = settings.options;
    if (!Array.isArray(options)) return void errors.push('settings.options: must be a list (use [] for none)');
    let ids = new Map(options.map(o => [o?.id, o]));
    if (ids.size !== options.length) errors.push('settings.options: duplicate id');
    for (let o of options) {
        let w = `settings.options.${o?.id}`;
        if (!isObj(o) || !ID_RE.test(String(o.id).replace(/_/g, '-'))) { errors.push(`settings.options: bad id ${JSON.stringify(o?.id)}`); continue; }
        if (common.has(o.id)) errors.push(`${w}: collides with a common setting`);
        if (!OPTION_KINDS.includes(o.kind)) { errors.push(`${w}.kind: must be one of ${OPTION_KINDS.join(', ')}`); continue; }
        if (!isStr(o.group)) errors.push(`${w}.group: missing`);
        let ui = o.ui ?? 'settings';
        if (!OPTION_UIS.includes(ui)) errors.push(`${w}.ui: must be one of ${OPTION_UIS.join(', ')}`);
        if (ui === 'environment' && !isStr(o.environment_key)) errors.push(`${w}.environment_key: required when ui is "environment"`);
        if (ui === 'settings') {
            checkLocalized(o.label, `${w}.label`, ctx.languages, errors);
            if (o.description !== undefined) checkLocalized(o.description, `${w}.description`, ctx.languages, errors);
        }
        if (o.kind === 'choice') {
            let ch = o.choices;
            if (!Array.isArray(ch) || ch.length < 2) { errors.push(`${w}.choices: at least two`); continue; }
            let values = ch.map(c => c?.value);
            if (!values.every(isStr) || new Set(values).size !== values.length) errors.push(`${w}.choices: values must be distinct strings`);
            if (!values.includes(o.default)) errors.push(`${w}.default: must be one of the choices`);
            for (let c of ch) {
                if (ui === 'settings') checkLocalized(c.label, `${w}.choices.${c.value}.label`, ctx.languages, errors);
                if (c.launch_args !== undefined && !(Array.isArray(c.launch_args) && c.launch_args.every(isStr))) errors.push(`${w}.choices.${c.value}.launch_args: must be a list of strings`);
            }
        } else if (o.kind === 'toggle' && typeof o.default !== 'boolean') errors.push(`${w}.default: must be true or false`);
        else if (o.kind === 'number' && !Number.isFinite(o.default)) errors.push(`${w}.default: must be a number`);
        else if (o.kind === 'text' && typeof o.default !== 'string') errors.push(`${w}.default: must be a string`);
        for (let c of o.constraints || []) {
            let cw = `${w}.constraints`;
            let target = common.has(c?.disable) || ids.has(c?.disable);
            let source = ids.get(c?.when?.option);
            if (!target) errors.push(`${cw}: disable "${c?.disable}" is neither a common setting nor an option`);
            if (!source) errors.push(`${cw}: when.option "${c?.when?.option}" is not an option of this game`);
            else if (source.kind === 'choice' && !source.choices.some(x => x.value === c.when.equals)) errors.push(`${cw}: when.equals "${c.when.equals}" is not a choice of ${source.id}`);
            checkLocalized(c.hint, `${cw}.hint`, ctx.languages, errors);
        }
    }
}

// Optional capability: the vendor can be asked for the live version and files, instead of only the download manifest.
function checkLive(source, errors) {
    let live = source.live;
    if (live === undefined) return;
    if (!isObj(live) || !LIVE_PROTOCOLS.includes(live.protocol)) return void errors.push(`source.live.protocol: must be one of ${LIVE_PROTOCOLS.join(', ')}`);
    if (!isHttps(live.branches_url) || !live.branches_url.includes('{game_id}')) errors.push('source.live.branches_url: must be an https URL containing {game_id}');
    if (!isHttps(live.build_url)) errors.push('source.live.build_url: must be an https URL');
    if (!isStr(source.game_id)) errors.push('source.game_id: required by source.live');
}

// Optional: a file of the game folder the launcher writes after an install, with {version} replaced.
function checkVersionFile(file, errors) {
    if (file === undefined) return;
    if (!isObj(file) || !safeSegment(file.path) || file.path.startsWith('.') || !file.path.endsWith('.ini')) errors.push('install.version_file.path: must be a plain .ini file name');
    else if (!isStr(file.template) || !file.template.includes('{version}') || file.template.length > 1024) errors.push('install.version_file.template: text of at most 1024 characters containing {version}');
}

// Every text inside a JSON value, however deeply nested.
const textsOf = v => typeof v === 'string' ? [v] : Array.isArray(v) || isObj(v) ? Object.values(v).flatMap(textsOf) : [];

// Optional: what a game expects from its launcher before it will run. Stricter than the launcher (unknown keys and
// placeholders are errors here) because a typo would only show up as a game that quits by itself.
function checkLauncherTicket(ticket, errors) {
    if (ticket === undefined) return;
    let w = 'launch.launcher_ticket';
    if (!isObj(ticket)) return void errors.push(`${w}: must be an object`);
    for (let k of Object.keys(ticket)) if (!TICKET_KEYS.includes(k)) errors.push(`${w}.${k}: unknown key`);
    if (!TICKET_PROTOCOLS.includes(ticket.protocol)) errors.push(`${w}.protocol: must be one of ${TICKET_PROTOCOLS.join(', ')}`);
    // The launcher runs this file: it must stay inside the game folder.
    if (!safeSubdir(ticket.executable) || /[\\:]/.test(ticket.executable) || ticket.executable.split('/').some(p => p.startsWith('.'))) errors.push(`${w}.executable: relative path inside the game folder, with "/" separators`);
    if (ticket.drive !== undefined && !/^[d-y]$/.test(ticket.drive)) errors.push(`${w}.drive: must be one letter from d to y`);
    if (!/^[A-Za-z0-9_]+$/.test(ticket.mapping_prefix || '')) errors.push(`${w}.mapping_prefix: letters, digits and "_" only`);
    if (!isInt(ticket.mapping_size) || ticket.mapping_size < 64 || ticket.mapping_size > 32768) errors.push(`${w}.mapping_size: integer from 64 to 32768`);
    let c = ticket.cipher;
    let bytes = v => typeof v === 'string' ? Buffer.byteLength(v) : 0;
    if (!isObj(c) || !TICKET_CIPHERS.includes(c.algorithm) || ![16, 24, 32].includes(bytes(c.key)) || bytes(c.iv) !== 16) errors.push(`${w}.cipher: must be {algorithm (${TICKET_CIPHERS.join(', ')}), key (16, 24 or 32 bytes), iv (16 bytes)}`);
    if (!Array.isArray(ticket.args) || !ticket.args.every(a => typeof a === 'string')) errors.push(`${w}.args: must be a list of strings`);
    if (!isObj(ticket.payload)) errors.push(`${w}.payload: must be an object`);
    for (let text of textsOf([ticket.args, ticket.payload])) {
        for (let [, name] of text.matchAll(/\{([a-z0-9_]+)\}/g)) if (!TICKET_PLACEHOLDERS.includes(name)) errors.push(`${w}: unknown placeholder {${name}}`);
    }
}

// ctx: {base_url, manifests_base_url, languages, tags (vocabulary map), audio_languages, common_settings, exists(path), manifests (biz files)}
// Returns a list of error strings ([] = valid). `folder` is the directory name under games/.
function validateGame(game, folder, ctx) {
    let errors = [];
    if (!isObj(game)) return ['game.json: must be an object'];
    if (game.schema !== SCHEMA) errors.push(`schema: must be ${SCHEMA}`);
    if (!ID_RE.test(game.id || '')) errors.push('id: must be lowercase words joined by "-"');
    else if (game.id !== folder) errors.push(`id: "${game.id}" must equal its folder name "${folder}"`);
    if (!isInt(game.order)) errors.push('order: must be a positive integer');
    checkLocalized(game.name, 'name', ctx.languages, errors);
    checkLocalized(game.description, 'description', ctx.languages, errors);
    for (let k of ['developer', 'publisher']) if (!isStr(game[k])) errors.push(`${k}: missing`);

    let tags = game.tags;
    if (!Array.isArray(tags) || tags.length === 0 || new Set(tags).size !== tags.length) errors.push('tags: must be a non-empty list without repeats');
    else for (let t of tags) if (!ctx.tags[t]) errors.push(`tags: "${t}" is not in vocabulary/tags.json`);

    let m = game.media;
    if (!isObj(m)) errors.push('media: must be an object');
    else {
        checkRepoUrl(m.logo, 'media.logo', ctx, errors, `games/${folder}/`);
        checkRepoUrl(m.poster, 'media.poster', ctx, errors, `games/${folder}/`);
        if (!isObj(m.store) || !STORE_PROVIDERS.includes(m.store.provider) || !isStr(m.store.id)) errors.push(`media.store: must be {provider (${STORE_PROVIDERS.join(', ')}), id}`);
    }
    if (!isObj(game.library) || !safeSegment(game.library.folder_name)) errors.push('library.folder_name: must be a single folder name');

    let s = game.source;
    if (!isObj(s)) errors.push('source: must be an object');
    else {
        if (!VENDORS.includes(s.vendor)) errors.push(`source.vendor: must be one of ${VENDORS.join(', ')}`);
        if (!BIZ_RE.test(s.biz || '')) errors.push('source.biz: must look like hk4e_global');
        else {
            if (!ctx.manifests.includes(`${s.biz}.json`)) errors.push(`source.biz: ${s.biz}.json is not listed in repository.json`);
            if (s.manifest !== `${ctx.manifests_base_url}/${s.biz}.json`) errors.push(`source.manifest: must be ${ctx.manifests_base_url}/${s.biz}.json`);
        }
        if (s.vendor === 'hoyoverse' && !isStr(s.game_id)) errors.push('source.game_id: required for hoyoverse');
        if (s.vendor !== 'hoyoverse' && s.game_id !== undefined) errors.push('source.game_id: only hoyoverse games have one');
        checkLive(s, errors);
    }

    let i = game.install;
    if (!isObj(i)) errors.push('install: must be an object');
    else {
        if (!Array.isArray(i.executables) || i.executables.length === 0 || !i.executables.every(safeSegment)) errors.push('install.executables: non-empty list of file names (no folders)');
        if (!Array.isArray(i.executable_subdirs) || !i.executable_subdirs.every(safeSubdir)) errors.push('install.executable_subdirs: list of relative folders (use [] for none)');
        if (!Array.isArray(i.discovery_hints) || !i.discovery_hints.every(h => isStr(h) && h === h.toLowerCase())) errors.push('install.discovery_hints: list of lowercase words (use [] for none)');
        checkVersionFile(i.version_file, errors);
    }
    let l = game.launch;
    if (!isObj(l) || !isStr(l.compat_config) || !/^\d+$/.test(l.steam_game_id || '')) errors.push('launch: must be {compat_config, steam_game_id (digits)}');
    let dlls = l?.disabled_dlls;
    if (dlls !== undefined && !(Array.isArray(dlls) && dlls.every(n => safeSegment(n) && !/[;=, ]/.test(n)))) errors.push('launch.disabled_dlls: list of program or DLL names');
    checkLauncherTicket(l?.launcher_ticket, errors);

    checkFeatures(game.features, ctx, errors);
    checkOptions(game.settings, ctx, errors);
    return errors;
}

function validateVocabulary(tags, audio, languages) {
    let errors = [];
    for (let [id, t] of Object.entries(tags?.tags || {})) {
        if (!ID_RE.test(id)) errors.push(`tags.${id}: bad id`);
        checkLocalized(t.label, `tags.${id}.label`, languages, errors);
        if (!isStr(t.icon)) errors.push(`tags.${id}.icon: missing`);
    }
    if (Object.keys(tags?.tags || {}).length === 0) errors.push('tags: empty vocabulary');
    for (let [code, label] of Object.entries(audio?.languages || {})) checkLocalized(label, `audio_languages.${code}`, languages, errors);
    return errors;
}

// Repository paths of every file the launcher downloads through the portal besides catalog.json itself: the vocabularies,
// the common settings, each game.json, the images of each game and the tag icons. Sorted, no repeats. Pure.
function portalFilePaths(portal, games, tags) {
    let prefix = `${portal.base_url}/`;
    let pathOf = url => (typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : null);
    let paths = new Set([portal.vocabulary.tags, portal.vocabulary.audio_languages, portal.common_settings]);
    for (let g of games) {
        paths.add(`games/${g.id}/game.json`);
        for (let k of ['logo', 'poster']) paths.add(pathOf(g.media?.[k]));
    }
    for (let t of Object.values(tags || {})) paths.add(pathOf(t?.icon));
    paths.delete(null);
    return [...paths].sort();
}

// The catalog is the index the launcher reads first. Order: `order`, then id.
// `revisions` maps a repository path to a fingerprint of the file's bytes (see portalFilePaths, build_catalog.js). The
// launcher keeps the fingerprint next to its cached copy and asks for a file again only when the fingerprint changed, so
// an unchanged portal costs it one request (this file) instead of one per game, image and icon.
function buildCatalog(portal, games, revisions = {}) {
    let list = games.map(g => ({id: g.id, order: g.order, name: g.name, manifest: `${portal.base_url}/games/${g.id}/game.json`}))
        .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    let url = p => `${portal.base_url}/${p}`;
    return {
        schema: SCHEMA,
        base_url: portal.base_url,
        default_language: portal.default_language,
        languages: portal.languages,
        vocabulary: {tags: url(portal.vocabulary.tags), audio_languages: url(portal.vocabulary.audio_languages)},
        common_settings: url(portal.common_settings),
        games: list,
        revisions: Object.fromEntries(Object.entries(revisions).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    };
}

module.exports = {SCHEMA, FEATURE_NAMES, OPTION_KINDS, validateGame, validateVocabulary, portalFilePaths, buildCatalog};
