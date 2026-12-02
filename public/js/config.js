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
  asOf: '2026-12-01'      // fixed date so results match the Simulation tests sheet; set to null to use today
};
