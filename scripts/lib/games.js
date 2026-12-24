'use strict';
// Games a generator script has to process: right vendor and status "implemented". Any other status is skipped with a
// notice and its manifest is left untouched. Shared by every generator so the rule lives in one place.
function* gamesToRun(games, vendor, log = console.log) {
    for (let [biz, cfg] of Object.entries(games)) {
        if (cfg.vendor !== vendor) continue;
        if (cfg.status !== 'implemented') {
            log(`::notice::${biz} generator is "${cfg.status}"; skipped, manifest left untouched.`);
            continue;
        }
        yield [biz, cfg];
    }
}

module.exports = {gamesToRun};
