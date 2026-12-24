// Workflow invariants that cannot be run locally but can be read: the workflow that publishes must never run for a pull
// request, and the pull request workflow must never publish. (Text-based on purpose: the project has no YAML dependency.)
const test = require('node:test');
const assert = require('node:assert');
const {read} = require('./support/source');

const load = name => read(`.github/workflows/${name}`).replace(/^\s*#.*$/gm, '').replace(/\s+#.*$/gm, '');
const block = (yml, name) => {
    let m = yml.match(new RegExp(`^${name}:\\n((?:[ \\t].*\\n|\\n)*)`, 'm'));
    assert.ok(m, `section "${name}" not found`);
    return m[1];
};
const triggers = yml => [...block(yml, 'on').matchAll(/^ {2}(\w+):/gm)].map(m => m[1]).sort();

test('the publishing workflow runs only on schedule (every 3 hours) and on demand', () => {
    let yml = load('update-manifests.yml');
    assert.deepStrictEqual(triggers(yml), ['schedule', 'workflow_dispatch']);
    assert.match(yml, /cron: "0 \*\/3 \* \* \*"/);
    assert.match(block(yml, 'concurrency'), /cancel-in-progress: false/);
});

test('the pull request workflow runs only for pull requests and never publishes', () => {
    let yml = load('ci.yml');
    assert.match(yml, /^on: pull_request$/m);
    assert.match(block(yml, 'permissions'), /^ {2}contents: read\n\s*$/);
    assert.ok(!/git push|git commit|\bgh |\bcurl\b|secrets\./i.test(yml), 'ci.yml must not publish');
    assert.match(yml, /npm test/);
});

test('the publishing workflow only writes to the manifests branch and its pull request branch', () => {
    let yml = load('update-manifests.yml');
    assert.deepStrictEqual([...yml.matchAll(/git push.*refs\/heads\/([^\s"]+)/g)].map(m => m[1]), ['manifests', '$branch']);
    assert.ok(!/--base main\b/.test(yml));
});

test('download manifests are ignored on this branch', () => {
    let ignored = read('.gitignore').split('\n');
    assert.ok(ignored.includes('/*_global.json'));
    for (let f of JSON.parse(read('repository.json')).manifests) assert.match(f, /_global\.json$/, `${f} would not be ignored`);
});

test('every action is pinned to a commit', () => {
    for (let name of ['ci.yml', 'update-manifests.yml']) {
        for (let [, ref] of load(name).matchAll(/uses: (\S+)/g)) assert.match(ref, /@[0-9a-f]{40}$/, `${name}: ${ref}`);
    }
});
