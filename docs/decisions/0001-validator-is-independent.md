# 0001 The validator is a separate, inline gate

**Decision.** `.github/scripts/validate_manifests.js` imports no project code (it even keeps its own `cmpVersion`) and
lives outside `scripts/`.

**Why.** It is the last check before a push. If it shared code with the generators, a bug or change there could change
what the gate accepts. It lives outside `scripts/` because CI runs every `scripts/*.js` as a generator. Preload is
validated in both places (generator and gate) on purpose.

**Consequence.** Some duplication is intentional. Do not "DRY" the validator into `scripts/lib`.

**Enforced by.** `test/architecture.test.js` (no project imports; inline `cmpVersion` agrees with the lib one),
`test/validator_cli.test.js`.
