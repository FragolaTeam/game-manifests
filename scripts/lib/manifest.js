'use strict';
// Shared manifest I/O + merge rules for every generator (hoyo, kuro). One implementation, one contract:
//  - OUT_DIR: where generators stage manifests (the CI copies repository.json files here before running them)
//  - loadExisting(cfg): the staged manifest, or null when it is missing or not valid JSON
//  - mergeManifest(existing, entry, biz, cfg): prepend `entry`, replace a same-version entry, keep every other version,
//    newest first; unknown top-level keys of `existing` (paths / assets / telemetry_hosts / extra) are preserved.
const {existsSync, readFileSync} = require('fs');
const {join} = require('path');
const {cmpVersion} = require('./versions');

const OUT_DIR = join(__dirname, '..', 'generated');

function loadExisting(cfg) {
    let p = join(OUT_DIR, cfg.file);
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

function mergeManifest(existing, entry, biz, cfg) {
    let old = (existing && Array.isArray(existing.game_versions)) ? existing.game_versions : [];
    let versions = [entry, ...old.filter(v => v?.metadata?.version !== entry.metadata.version)]
        .sort((a, b) => cmpVersion(b.metadata.version, a.metadata.version));
    let {version: _v, display_name: _d, biz: _b, latest_version: _l, game_versions: _g, ...kept} = existing || {};
    return {
        version: 1,
        display_name: cfg.display_name,
        biz,
        latest_version: versions[0].metadata.version,
        game_versions: versions,
        ...kept,
    };
}

module.exports = {OUT_DIR, loadExisting, mergeManifest};
