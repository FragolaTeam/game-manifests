# Decisions

Why the repository is the way it is, for decisions someone is likely to undo by accident. Recorded from the code and
docs as they stand; each one names the test that enforces it, if any. New decision: copy the shape of an existing file.

| # | Decision |
|---|----------|
| [0001](0001-validator-is-independent.md) | The validator is a separate, inline gate |
| [0002](0002-one-manifest-list.md) | `repository.json` is the only list of manifests |
| [0003](0003-preload-outside-version-history.md) | Preload lives in `extra.preload`, refreshed every run |
| [0004](0004-sequential-no-cache.md) | Sequential generators, no in-run cache |
| [0005](0005-zero-dependencies.md) | No npm dependencies |
| [0006](0006-architecture-rules-are-tests.md) | Architecture rules are tests; the catalog of them |
| [0007](0007-portal-files-separate-from-download-manifests.md) | Portal files (`games/`, `catalog.json`) are separate from the download manifests |
| [0008](0008-catalog-carries-file-revisions.md) | `catalog.json` carries a revision for every portal file, so an unchanged portal costs the launcher one request |
| [0009](0009-manifests-on-their-own-branch.md) | Download manifests live on their own branch |
