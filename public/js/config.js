/*
  Where the website gets its numbers. This is the only file you edit to switch.

  mode 'sample' : the built-in sample from her sheet on 1 Dec 2026. Works with no setup.
  mode 'sheet'  : read live from the Google Sheet.
      apiBase '/api'  through the Cloudflare Worker (worker/index.js). The sheet's address and token stay
                      on the Worker as secrets, and order updates are written back to the sheet with the
                      signed-in person's name. This is how the hosted site runs.
      apiBase ''      read straight from the Apps Script web app with sheetUrl and sheetToken below
                      (read-only, for trying the files on your laptop). The token is then visible to
                      anyone who can open the site.
*/
window.REORDER_CONFIG = {
  mode: 'sheet',
  apiBase: '/api',
  writeBack: true,        // false: read the sheet through the Worker, but never write to it
  sheetUrl: '',           // only used when apiBase is ''
  sheetToken: '',         // only used when apiBase is ''
  refreshSeconds: 120,    // how often to read the sheet again
  // HDFC "Import of Goods" form for the supplier payment request letters (1st: advance, 2nd: balance).
  // Shown as buttons on every China order in Open orders. For a supplier that needs a different form, add it
  // under paymentLinks, e.g. sarah: { first: 'https://…', second: 'https://…' }.
  // With the SmartFill extension the form opens filled from the profile named "Request letter 1" / "Request letter 2"
  // (one that also names the supplier, like "Sarah request letter 1", wins). To use other names:
  //   sarah: { firstProfile: 'Sarah advance', secondProfile: 'Sarah balance' }
  paymentLink: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do?i=134805&action=0&gi=83216&og=189',
  paymentLinks: {},
  // HSN code for the request letter (HDFC form 8.1), one per China supplier
  hsnCodes: { sarah: '83024900', elsa: '39229000', jenny: '40081190', may: '73083000' },
  // Google Drive: each China supplier's folder in "Direct imports" (134yoVLNob28mcvQrWZ5ss2PCaZQ5Tsgl), whose subfolders are
  // the order folders the desk makes. Only suggestions for Products and rules, Order folders: saving there is what counts.
  driveFolders: {
    jenny: '1sSo3dmcwB1NtNrZSUJV-wBOAqu-feCuN',
    elsa: '1tns_LuBO9RLY2qOBPNC1J2HYO5r2LFk9',
    sarah: '128hAzS5DMdr8vvgmDKe7TQgqh1VAnNFR',
    may: '1uHbeuV1uYohVqeKedksGdaLNrikySlQF'
  },
  asOf: '2026-12-01'      // fixed date so results match the Simulation tests sheet; set to null to use today
};
