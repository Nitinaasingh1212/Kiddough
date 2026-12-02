/*
  Where the website gets its numbers. This is the only file you edit to switch.

  mode 'sample' : the built-in sample from her sheet on 1 Dec 2026. Works with no setup.
  mode 'sheet'  : read live from the Google Sheet through its Apps Script web app (apps-script/Code.gs).
                  Approvals, skips and order updates stay in this browser for now.

  The token stops strangers from finding the feed by guessing, but anyone who opens this website
  can read it in this file. Use a copy of the data for the simulation, and put a login in front
  before real client data goes on a public site.
*/
window.REORDER_CONFIG = {
  mode: 'sheet',
  sheetUrl: 'https://script.google.com/macros/s/AKfycbyfTNA8bG7PtQ4IowL1PMKCQs9iDZ_gP4T1tLH2bjLkfRS6iBkjrbQHVFMjM7MjtCtCnA/exec',          // the web app URL from Apps Script, ending in /exec
  sheetToken: 'qawsedrftgyhujikolpazsxdcfvgbhnjmkl',   // the same text as TOKEN in Code.gs
  refreshSeconds: 120,   // how often to read the sheet again
  asOf: '2026-12-01'     // fixed date so results match the Simulation tests sheet; set to null to use today
};
