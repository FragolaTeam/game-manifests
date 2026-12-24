# 0005 No npm dependencies

**Decision.** `package.json` has no `dependencies` or `devDependencies`; tests use `node:test`, HTTP uses global `fetch`.

**Why.** `docs/SECURITY.md` lists it as the supply-chain control for an unattended job that publishes files a launcher trusts.

**Consequence.** No linter, formatter or type checker is installed. `tsc` can be run ad hoc (`docs/CONTRACTS.md`) but is not
part of the build.

**Enforced by.** `test/docs.test.js`.
