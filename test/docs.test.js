// Keeps the agent-facing documentation honest: reachable, not broken, not stale. See AGENTS.md.
const test = require('node:test');
const assert = require('node:assert');
const {readFileSync, readdirSync, existsSync} = require('fs');
const {join, dirname, resolve} = require('path');

const ROOT = join(__dirname, '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const mdIn = dir => readdirSync(join(ROOT, dir), {recursive: true}).filter(f => f.endsWith('.md')).map(f => `${dir}/${f}`);
const DOCS = ['README.md', 'AGENTS.md', ...mdIn('docs')];

test('AGENTS.md is the short entry point and CLAUDE.md imports it', () => {
    assert.ok(read('AGENTS.md').split('\n').length <= 90, 'AGENTS.md must stay short: move detail into docs/');
    assert.strictEqual(read('CLAUDE.md').trim(), '@AGENTS.md');
});

test('every relative markdown link resolves', () => {
    for (let f of DOCS) {
        for (let [, target] of read(f).matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)) {
            assert.ok(existsSync(resolve(ROOT, dirname(f), target)), `${f} links to missing ${target}`);
        }
    }
});

test('every doc is reachable from AGENTS.md (directly, or ADRs through the decisions index)', () => {
    let agents = read('AGENTS.md');
    for (let f of mdIn('docs').filter(f => !f.startsWith('docs/decisions/'))) assert.ok(agents.includes(f), `AGENTS.md does not mention ${f}`);
    let index = read('docs/decisions/README.md');
    for (let f of mdIn('docs/decisions').filter(f => /decisions\/\d{4}-/.test(f))) assert.ok(index.includes(f.replace('docs/decisions/', '')), `decisions index misses ${f}`);
});

// Runtime-only paths (e.g. scripts/generated/) are git-ignored: they exist locally after a run but never in a fresh clone (CI).
const IGNORED_DIRS = read('.gitignore').split('\n').map(l => l.trim()).filter(l => l.endsWith('/') && !l.startsWith('#') && !l.startsWith('!'));

test('repository paths named in AGENTS.md and the decisions exist', () => {
    for (let f of ['AGENTS.md', ...mdIn('docs/decisions')]) {
        for (let [, p] of read(f).matchAll(/`((?:scripts|config|test|docs|\.github)\/[A-Za-z0-9_./-]+)`/g)) {
            if (IGNORED_DIRS.some(d => p.startsWith(d))) continue;
            assert.ok(existsSync(join(ROOT, p)), `${f} names missing path ${p}`);
        }
    }
});

test('no npm dependencies (docs/decisions/0005)', () => {
    let pkg = JSON.parse(read('package.json'));
    assert.deepStrictEqual([pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies], [undefined, undefined, undefined, undefined]);
});

test('living docs do not hard-code counts that go stale', () => {
    for (let f of ['README.md', 'AGENTS.md']) assert.ok(!/\b\d+ (unit )?tests\b/.test(read(f)), `${f} states a test count`);
});
