// Tiny static-analysis helpers for the architecture tests (no parser, no dependency). They read source text only, so
// they are deterministic and fast. Comment stripping is regex-based: good enough for "does this file call X".
const {readFileSync, readdirSync} = require('fs');
const {join, resolve, relative, dirname} = require('path');

const ROOT = join(__dirname, '..', '..');
const SOURCE_DIRS = ['scripts', 'scripts/lib', 'scripts/tools', '.github/scripts'];

const read = p => readFileSync(join(ROOT, p), 'utf8');
const sourceFiles = () => SOURCE_DIRS.flatMap(d => readdirSync(join(ROOT, d)).filter(f => f.endsWith('.js')).map(f => `${d}/${f}`));
const code = p => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

// Local (relative) requires of a file, as repo-relative paths ('.js' added when missing).
function localRequires(p) {
    return [...code(p).matchAll(/require\((['"])(\.[^'"]*)\1\)/g)].map(m => {
        let r = relative(ROOT, resolve(ROOT, dirname(p), m[2])).replace(/\\/g, '/');
        return /\.\w+$/.test(r) ? r : `${r}.js`;
    });
}

// Names bound by `const x = require(..)` / `const {a, b: c} = require(..)`.
function importedNames(p) {
    let names = [];
    for (let m of code(p).matchAll(/^\s*const\s+(\{[^}]*\}|\w+)\s*=\s*require\(/gm)) {
        let spec = m[1].trim();
        if (spec.startsWith('{')) {
            for (let part of spec.slice(1, -1).split(',')) {
                let n = part.trim().split('=')[0].split(':').pop().trim();
                if (n) names.push(n);
            }
        } else names.push(spec);
    }
    return names;
}

module.exports = {ROOT, read, sourceFiles, code, localRequires, importedNames};
