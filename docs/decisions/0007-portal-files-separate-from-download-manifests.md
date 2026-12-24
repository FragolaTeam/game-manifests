# 0007 Portal files are separate from the download manifests

**Decision.** What a game *is* (name, texts, tags, images, options, capabilities) lives in hand-written
`games/<id>/game.json`, indexed by a generated `catalog.json`. What a game *currently offers* (versions, URLs, hashes,
backgrounds) stays in the generated `<biz>.json` files, unchanged.

**Why.** The two change at different speeds and by different authors: a bot rewrites download manifests every three
hours, people review a description. Mixing them would put reviewed text in files the pipeline overwrites, and would
break the published `<biz>.json` URLs that installed launchers use. Keeping them apart also keeps the generators
free of any knowledge of the portal.

**Consequence.** A game has two records linked by `source.manifest`. `catalog.json` is derived (a test fails when it is
stale) so there is one list of games, the `games/` folder. Capabilities (`features`) are validated strictly here but
ignored when unknown by a launcher, so both sides can move independently.

**Enforced by.** `test/portal.test.js`; `scripts/tools/build_catalog.js --check`.
