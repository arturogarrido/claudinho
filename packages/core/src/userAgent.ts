/**
 * The User-Agent of every request core makes, whichever host it goes to: the product, its version and its repository.
 * Versioned so upstream can distinguish releases (and a block aimed at one bad version need not be a block on all of
 * them). Inlined at build time via the tsup define; '0.0' appears only on unbuilt dev/test runs.
 */
export const USER_AGENT = `claudinho/${process.env.CLAUDINHO_VERSION ?? '0.0'} (+https://github.com/arturogarrido/claudinho)`;
