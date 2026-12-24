const test = require('node:test');
const assert = require('node:assert');
const {gamesToRun} = require('../scripts/lib/games');

test('gamesToRun yields only implemented games of the vendor and logs a notice for the others', () => {
    let games = {
        a: {vendor: 'hoyo', status: 'implemented'},
        b: {vendor: 'hoyo', status: 'planned'},
        c: {vendor: 'kuro', status: 'implemented'},
    };
    let logs = [];
    assert.deepStrictEqual([...gamesToRun(games, 'hoyo', m => logs.push(m))].map(([biz]) => biz), ['a']);
    assert.deepStrictEqual(logs, ['::notice::b generator is "planned"; skipped, manifest left untouched.']);
    assert.deepStrictEqual([...gamesToRun(games, 'kuro', () => {})].map(([biz]) => biz), ['c']);
});
