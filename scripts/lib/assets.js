'use strict';
// Shape of `assets` in a manifest entry, shared by every generator:
//   { game_icon, en: {game_background, game_live_background, background_overlay}, es: {...} }
// `game_icon` does not depend on the language. The three other keys do, and exist for every language of
// ASSET_LANGUAGES (the launcher's own languages) even when the vendor publishes nothing: "" means "none", so a consumer
// never has to guess whether a key is missing or empty.
const ASSET_LANGUAGES = ['en', 'es'];
const LOCALIZED_KEYS = ['game_background', 'game_live_background', 'background_overlay'];

// byLanguage: {en: {game_background?, ...}, es: {...}}; anything else in it is dropped.
function buildAssets(icon, byLanguage = {}) {
    let assets = {game_icon: icon || ''};
    for (let lang of ASSET_LANGUAGES) {
        let from = byLanguage[lang] || {};
        assets[lang] = Object.fromEntries(LOCALIZED_KEYS.map(k => [k, from[k] || '']));
    }
    return assets;
}

// The localized part of an assets object written by this or an older generator (before the language keys the
// background fields sat next to game_icon, and they were English).
function localizedOf(assets, lang) {
    let a = assets || {};
    if (a[lang] && typeof a[lang] === 'object') return a[lang];
    return lang === 'en' ? a : {};
}

module.exports = {ASSET_LANGUAGES, LOCALIZED_KEYS, buildAssets, localizedOf};
