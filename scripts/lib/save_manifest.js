const {writeFileSync, renameSync, rmSync, mkdirSync} = require('fs');
const {dirname} = require('path');

// Atomic write (temp file in the same directory + rename): a failed or interrupted write never leaves a truncated file.
function writeAtomic(path, text) {
    let tmp = `${path}.tmp-${process.pid}`;
    try {
        writeFileSync(tmp, text, {encoding: "utf8"});
        renameSync(tmp, path);
    } catch (e) {
        try { rmSync(tmp, {force: true}); } catch {} // best effort; the original error is the one that matters
        throw e;
    }
}

// Companion files of a manifest (file indexes). Throws, so a manifest naming a file that was not written is refused.
function saveText(path, text) {
    mkdirSync(dirname(path), {recursive: true});
    writeAtomic(path, text);
}

// generateManifest() returns null when a vendor API call fails. Writing that straight out is how
// sdsgc_global.json got replaced with "null" upstream, so refuse anything that isn't a manifest, keep the
// existing file and exit non-zero instead. (Design from TwintailTeam/game-manifests PR #181.)
//
// Side effects, all of them: (1) writes `path` atomically (temp file in the same directory + rename), so a failed or
// interrupted write never leaves a truncated manifest and the previous file stays intact; (2) on failure logs to
// stderr and sets process.exitCode = 1 (the only place a generator reports failure to CI).
// Resolves to true when the file was written, false when it was refused or the write failed; it never rejects.
async function saveManifest(path, pending) {
    try {
        let manifest = await pending;
        if (!manifest || !manifest.biz || !Array.isArray(manifest.game_versions) || manifest.game_versions.length === 0) {
            throw new Error(`generator returned ${String(JSON.stringify(manifest)).slice(0, 80)}`);
        }
        writeAtomic(path, JSON.stringify(manifest, null, 2));
        return true;
    } catch (e) {
        console.error(`Not writing ${path}: ${e.message}`);
        process.exitCode = 1;
        return false;
    }
}

module.exports = {saveManifest, saveText};
