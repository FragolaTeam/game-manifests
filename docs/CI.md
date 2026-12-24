# GitHub Actions

The workflows are `.github/workflows/update-manifests.yml` (publishes) and `.github/workflows/ci.yml` (pull request
checks, never publishes). The order of the publishing steps is described in `docs/ARCHITECTURE.md` ("Pipeline").
Repository: <https://github.com/FragolaTeam/game-manifests>.

## Repository settings the workflows rely on

| Setting | Needed for |
|---|---|
| Actions enabled, default branch `main` | the schedule only runs on the default branch |
| Branch `manifests` exists, holding the `<biz>.json` files | both workflows check it out; without it they fail |
| Branch rules on `manifests` let `github-actions[bot]` push | direct push (the default mode) |
| Variable `PUSH_MODE` = `pr` (optional) | open a pull request instead of pushing |
| "Allow GitHub Actions to create and approve pull requests" | `PUSH_MODE` = `pr` |
| The repository is public | the launcher downloads the files anonymously from `raw.githubusercontent.com` |

No secret is needed: both modes use the job's `GITHUB_TOKEN`.

## The `manifests` branch

It contains only the download manifests. The launcher reads them from
`https://raw.githubusercontent.com/FragolaTeam/game-manifests/manifests/<biz>.json`. Nothing on `main` changes when a
game updates, so a push to `main` is never rejected because of the bot.

The history in these files cannot be regenerated: never delete or force-push the branch.

To create it (once), from a clone, with the manifest files at hand:

```sh
git switch --orphan manifests
# copy the <biz>.json files here
git add -f -- *_global.json
git commit -m "add game manifests"
git push -u origin manifests
git switch main
```

## Behaviour

| Concern | In the workflows |
|---|---|
| Schedule | cron `0 */3 * * *` (UTC); GitHub may start a scheduled run late |
| Manual run | "Run workflow" (`workflow_dispatch`) |
| Overlapping runs | concurrency group `auto-update-manifests`, never cancels the running one; GitHub keeps only the newest pending run |
| A generator failed | a warning annotation; the run goes on and ends green |
| A manifest was rejected | the last step fails the run, after publishing the ones that passed |
| Pull request mode | force-push of `game-manifests/auto-update`, one open pull request. A pull request opened with `GITHUB_TOKEN` does not start `ci.yml`; the publishing run has already run `npm test` and the validator |
| Dependency updates | `.github/dependabot.yml` |
