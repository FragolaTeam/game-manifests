const {writeFileSync, renameSync, rmSync} = require('fs');

// generateManifest() returns null when a vendor API call fails. Writing that straight out is how
// sdsgc_global.json got replaced with "null" upstream, so refuse anything that isn't a manifest, keep the
// existing file and exit non-zero instead. (Design from TwintailTeam/game-manifests PR #181.)
//
// Side effects, all of them: (1) writes `path` atomically (temp file in the same directory + rename), so a failed or
// interrupted write never leaves a truncated manifest and the previous file stays intact; (2) on failure logs to
// stderr and sets process.exitCode = 1 (the only place a generator reports failure to CI).
// Resolves to true when the file was written, false when it was refused or the write failed; it never rejects.
async function saveManifest(path, pending) {
    let tmp = `${path}.tmp-${process.pid}`;
    try {
        let manifest = await pending;
        if (!manifest || !manifest.biz || !Array.isArray(manifest.game_versions) || manifest.game_versions.length === 0) {
            throw new Error(`generator returned ${String(JSON.stringify(manifest)).slice(0, 80)}`);
        }
        try {
            writeFileSync(tmp, JSON.stringify(manifest, null, 2), {encoding: "utf8"});
            renameSync(tmp, path);
        } catch (e) {
            try { rmSync(tmp, {force: true}); } catch {} // best effort; the original error is the one that matters
            throw e;
        }
        return true;
    } catch (e) {
        console.error(`Not writing ${path}: ${e.message}`);
        process.exitCode = 1;
        return false;
    }
}

module.exports = {saveManifest};
