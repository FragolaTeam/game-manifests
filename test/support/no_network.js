// Loaded with `node --require` by `npm test`: any test (or code under test) that reaches for the real network fails
// loudly instead of passing on a machine that happens to be online. Inject `fetchImpl` / `http` instead.
globalThis.fetch = () => { throw new Error('network access attempted in a test: inject fetchImpl / http instead'); };
