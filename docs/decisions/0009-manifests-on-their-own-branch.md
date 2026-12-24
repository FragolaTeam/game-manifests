# 0009 Download manifests live on their own branch

**Decision.** The `<biz>.json` files exist only on the `manifests` branch and are written only by GitHub Actions. `main`
ignores them; portal files point at them through `manifests_base_url`.

**Why.** The publishing job commits every time a game changes. On `main` that made a developer's push fail whenever the
job had committed since their last pull, even for unrelated changes. Ignoring the files would not help: any new commit on
the branch rejects the push.

**Consequence.** Data tests run against the published files (`npm run data` locally; CI copies them in). Changing a
manifest by hand means working on the `manifests` branch.

**Enforced by.** `test/ci.test.js` (publishing targets, `.gitignore`) and the "stay out of this branch" step of `ci.yml`.
