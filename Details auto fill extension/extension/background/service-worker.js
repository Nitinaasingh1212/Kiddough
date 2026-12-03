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
