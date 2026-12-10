'use strict';

importScripts('../core/constants.js', '../core/security.js', '../core/storage.js', '../core/remote-sync.js');

async function syncFromHostingerIfAvailable() {
  const RemoteSync = self.SmartFill && self.SmartFill.RemoteSync;
  const Storage = self.SmartFill && self.SmartFill.Storage;
  if (!RemoteSync || !Storage) return { ok: false };
  try {
    const cfg = await Storage.getSyncConfig();
    return await RemoteSync.pullAll(cfg);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Offline' };
  }
}

async function syncToHostingerIfAvailable() {
  const RemoteSync = self.SmartFill && self.SmartFill.RemoteSync;
  const Storage = self.SmartFill && self.SmartFill.Storage;
  if (!RemoteSync || !Storage) return { ok: false };
  try {
    const cfg = await Storage.getSyncConfig();
    return await RemoteSync.pushAll(cfg);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Offline' };
  }
}

// ---------------------------------------------------------------------------------------------
// "1st request letter" / "2nd request letter" buttons on the KidDough reorder desk (Open orders).
// The click arms one autofill; the HDFC form tab that opens next takes it and fills with the
// matching profile ("Request letter 1", "Sarah request letter 2", …). An armed fill expires after 10 minutes.
// ---------------------------------------------------------------------------------------------
const PENDING_KEY = 'smartfill_pending_autofill';
const PENDING_TTL_MS = 10 * 60 * 1000;

function words(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function namesLetter(name, letter) {
  const n = ' ' + words(name) + ' ';
  if (!/(request|req|letter|rl)/.test(n)) return false;
  const tokens = letter === 2 ? [' 2 ', ' 2nd ', ' second ', ' two ', ' ii ', 'rl2', 'letter2'] : [' 1 ', ' 1st ', ' first ', ' one ', ' i ', 'rl1', 'letter1'];
  const squeezed = n.replace(/\s+/g, ' ');
  return tokens.some((t) => squeezed.includes(t)) || squeezed.replace(/ /g, '').includes('letter' + letter);
}

function mentions(name, keys) {
  const n = ' ' + words(name) + ' ';
  return (keys || []).some((k) => k && n.includes(' ' + k + ' '));
}

/** The profile for this letter and supplier: an exact name if the website gave one, then one naming the letter and the
 *  supplier, then one naming the letter and no other supplier. */
function pickProfile(profiles, pending) {
  if (pending.profileName) {
    const want = words(pending.profileName);
    const exact = profiles.find((p) => words(p.name) === want);
    if (exact) return exact;
  }
  const letter = Number(pending.letter) === 2 ? 2 : 1;
  const forLetter = profiles.filter((p) => namesLetter(p.name, letter));
  const own = pending.supplierKeys || [];
  const others = (pending.allSupplierKeys || []).filter((k) => own.indexOf(k) < 0);
  return forLetter.find((p) => mentions(p.name, own)) || forLetter.find((p) => !mentions(p.name, others)) || null;
}

async function takePending(senderUrl) {
  const got = await chrome.storage.local.get([PENDING_KEY]);
  const pending = got[PENDING_KEY];
  if (!pending) return null;
  const where = (u) => { try { const x = new URL(u || ''); return { host: x.hostname, path: x.pathname }; } catch (_e) { return null; } };
  const here = where(senderUrl), wanted = where(pending.url);
  if (Date.now() - Number(pending.at || 0) > PENDING_TTL_MS) {
    await chrome.storage.local.remove(PENDING_KEY);
    return null;
  }
  // not the bank's site (another tab): leave it armed. Any page on the form's site takes it, because the bank's link
  // can move on to another address (a login step, or the form's own page) before the form shows.
  const sameSite = (a, b) => a === b || (/(^|\.)wooqer\.com$/.test(a) && /(^|\.)wooqer\.com$/.test(b));
  if (!here || (wanted && !sameSite(here.host, wanted.host))) return null;
  await chrome.storage.local.remove(PENDING_KEY);
  return pending;
}

async function profileForPending(pending) {
  const Storage = self.SmartFill && self.SmartFill.Storage;
  await syncFromHostingerIfAvailable();                          // the latest profiles from the database
  const state = await Storage.getProfilesState();
  let profile = pickProfile(state.profiles || [], pending);
  let fallback = false;
  if (!profile) {                     // no "Request letter 1/2" profile: the active profile, with the order's numbers on top
    profile = (state.profiles || []).find((p) => p.id === state.activeProfileId) || (state.profiles || [])[0];
    fallback = true;
  }
  if (!profile) return { profile: null, names: [] };
  const data = Object.assign({}, profile.data);
  if (pending.pi && !String(data.invoiceNumber || '').trim()) data.invoiceNumber = pending.pi;   // the order's PI number
  data.customFields = withOrderFields(data.customFields, pending);
  return { profile: { id: profile.id, name: profile.name, data }, fallback };
}

/** The order's own numbers from the reorder desk, as custom fields named exactly like the HDFC form's questions
 *  (an exact label wins over the saved profile). The profile in the database is not changed. Dates are left out:
 *  the form's date boxes only take its own date picker. */
const PROFORMA_DOC = 'Proforma Invoice (accepted)/Commercial Invoice/Purchase order raised by us duly accepted by the Foreign Party (in case of advance import payment)';
function withOrderFields(customFields, pending) {
  const o = pending.order || {};
  const pi = o.pi || pending.pi || '';
  const letter = Number(o.letter || pending.letter) === 2 ? 2 : 1;
  const add = [
    ['Total Amount to be remitted ( In Figures )', o.remit],
    ['Total Amount to be remitted (In words)', o.remitWords],
    // 7.6 to 7.8 show on the 2nd letter only (Part Payment = Yes): the advance paid with the 1st letter
    ['Currency of Remittance', letter === 2 ? 'USD' : ''],
    ['Amount of Remittance', letter === 2 ? o.advance : ''],
    ['Amount', o.piAmount],
    ['HSN Code', o.hsn],
    ['Invoice Number (Commercial/Performa pls attach)', pi],
    ['Special Ref to be mentioned in SWIFT', pi],                     // the PI number alone, no "PI NO."
    ['Part Payment done earlier', pending.order ? (letter === 2 ? 'Yes' : 'No') : ''],
    ['Goods Description', o.goods || 'Baby Products'],
    // 3.1.1: the proforma invoice is attached to every request letter (1st and 2nd)
    ['Please tick documents to be attached with application', PROFORMA_DOC]
  ].filter((x) => x[1] != null && String(x[1]).trim() !== '');
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const replaced = new Set(add.map((x) => norm(x[0])));
  const kept = (Array.isArray(customFields) ? customFields : []).filter((cf) => !(cf && replaced.has(norm(cf.label))));
  return kept.concat(add.map((x, i) => ({ id: 'order_' + i, label: x[0], value: String(x[1]) })));
}

chrome.runtime.onInstalled.addListener(() => {
  syncFromHostingerIfAvailable();
});

chrome.runtime.onStartup.addListener(() => {
  syncFromHostingerIfAvailable();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;
  const Storage = self.SmartFill && self.SmartFill.Storage;

  if (message.type === 'GET_PROFILE' && Storage) {
    syncFromHostingerIfAvailable()
      .then(() => Storage.getProfile())
      .then((profile) => sendResponse({ ok: true, profile }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SAVE_PROFILE' && Storage) {
    Storage.saveProfile(message.profile)
      .then(async (res) => {
        const sync = await syncToHostingerIfAvailable();
        sendResponse({ ok: true, profile: res.profile, strippedKeys: res.strippedKeys, dbSynced: sync.ok });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'ARM_AUTOFILL') {
    const p = message.pending || {};
    chrome.storage.local.set({ [PENDING_KEY]: Object.assign({}, p, { at: Date.now() }) })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TAKE_PENDING_AUTOFILL') {
    takePending(_sender && _sender.tab ? _sender.tab.url : message.url)
      .then(async (pending) => {
        if (!pending) return sendResponse({ ok: true, pending: null });
        const found = await profileForPending(pending);
        sendResponse(Object.assign({ ok: true, pending }, found));
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SYNC_FROM_DB') {
    syncFromHostingerIfAvailable()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SYNC_TO_DB') {
    syncToHostingerIfAvailable()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SAVE_REPORT' && Storage) {
    Storage.saveCompatibilityReport(message.report)
      .then(async (reports) => {
        const sync = await syncToHostingerIfAvailable();
        sendResponse({ ok: true, reports, dbSynced: sync.ok });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_REPORTS' && Storage) {
    syncFromHostingerIfAvailable()
      .then(() => Storage.getCompatibilityReports())
      .then((reports) => sendResponse({ ok: true, reports }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'OPEN_DASHBOARD') {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/index.html') });
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
