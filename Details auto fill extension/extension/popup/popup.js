(function () {
  'use strict';

  const hostEl = document.getElementById('site-host');
  const formEl = document.getElementById('form-name');
  const statusEl = document.getElementById('compat-status');
  const badgeEl = document.getElementById('adapter-badge');
  const detectedEl = document.getElementById('stat-detected');
  const supportedEl = document.getElementById('stat-supported');
  const excludedEl = document.getElementById('stat-excluded');
  const oneClickBtn = document.getElementById('btn-one-click-fill');
  const scanBtn = document.getElementById('btn-scan-preview');
  const dashboardBtn = document.getElementById('btn-open-dashboard');
  const noteEl = document.getElementById('popup-note');

  const CONTENT_FILES = [
    'core/constants.js',
    'core/security.js',
    'core/dom-utils.js',
    'core/storage.js',
    'core/compatibility-report.js',
    'core/field-detector.js',
    'adapters/wooqer.adapter.js',
    'core/matcher.js',
    'core/autofill-engine.js',
    'ui/preview.js',
    'content/content.js'
  ];

  function isRestrictedUrl(url) {
    if (!url) return true;
    return /^(chrome|chrome-extension|edge|about|devtools|view-source):/i.test(url);
  }

  function renderReport(report) {
    if (!report) return;
    hostEl.textContent = report.hostname || '—';
    formEl.textContent = report.formName || 'Detected Form';
    statusEl.textContent = report.status || '—';
    badgeEl.textContent = report.adapterName === 'wooqer' ? 'Wooqer Adapter' : 'Generic';
    detectedEl.textContent = String(report.totalDetected ?? 0);
    supportedEl.textContent = String(report.supportedCount ?? 0);
    excludedEl.textContent = String(report.sensitiveExcludedCount ?? 0);
  }

  function queryActiveTab(callback) {
    if (typeof chrome === 'undefined' || !chrome.tabs) return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0]) {
        callback(tabs[0]);
      }
    });
  }

  function sendWithAutoInject(tab, message, onDone) {
    chrome.tabs.sendMessage(tab.id, message, (res) => {
      if (!chrome.runtime.lastError) {
        onDone(null, res);
        return;
      }

      if (!chrome.scripting || isRestrictedUrl(tab.url)) {
        onDone(new Error('Restricted page'));
        return;
      }

      chrome.scripting.executeScript(
        { target: { tabId: tab.id }, files: CONTENT_FILES },
        () => {
          if (chrome.runtime.lastError) {
            onDone(new Error(chrome.runtime.lastError.message));
            return;
          }
          chrome.tabs.sendMessage(tab.id, message, (retryRes) => {
            if (chrome.runtime.lastError) {
              onDone(new Error(chrome.runtime.lastError.message));
              return;
            }
            onDone(null, retryRes);
          });
        }
      );
    });
  }

  queryActiveTab((tab) => {
    if (isRestrictedUrl(tab.url)) {
      hostEl.textContent = tab.url && tab.url.startsWith('chrome-extension://') ? 'SmartFill Dashboard' : 'Browser Page';
      formEl.textContent = 'Not a website form';
      statusEl.textContent = 'Open a form tab first';
      scanBtn.disabled = true;
      scanBtn.style.opacity = '0.55';
      scanBtn.style.cursor = 'not-allowed';
      if (oneClickBtn) {
        oneClickBtn.disabled = true;
        oneClickBtn.style.opacity = '0.55';
        oneClickBtn.style.cursor = 'not-allowed';
      }
      if (noteEl) {
        noteEl.textContent =
          'You are currently on an internal browser/extension tab. Switch to your form tab (e.g. hdfcbankvl.wooqer.com or the mock form), then click Scan & Open Preview.';
      }
      return;
    }

    try {
      const parsed = new URL(tab.url || 'about:blank');
      hostEl.textContent = parsed.hostname || 'local';
    } catch (_err) {
      hostEl.textContent = 'unknown';
    }

    sendWithAutoInject(tab, { type: 'SCAN_FORM' }, (err, res) => {
      if (err) {
        statusEl.textContent = 'Reload page to scan';
        return;
      }
      if (res && res.ok && res.report) {
        renderReport(res.report);
      }
    });
  });

  if (oneClickBtn) {
    oneClickBtn.addEventListener('click', () => {
      queryActiveTab((tab) => {
        if (isRestrictedUrl(tab.url)) {
          statusEl.textContent = 'Open a form tab first';
          return;
        }
        sendWithAutoInject(tab, { type: 'ONE_CLICK_SAFE_AUTOFILL' }, (err, res) => {
          if (err || !res || !res.ok) {
            statusEl.textContent = 'Unavailable on this page';
            return;
          }
          if (res.report) renderReport(res.report);
          if (res.confirmPendingCount > 0) {
            statusEl.textContent = `Filled ${res.filledCount} safe; ${res.confirmPendingCount} need confirmation`;
            window.close();
          } else {
            statusEl.textContent = `Filled ${res.filledCount} field(s)`;
            if (noteEl) {
              noteEl.textContent = `Filled ${res.filledCount} safe field(s) from your saved profile. Review before submitting.`;
            }
          }
        });
      });
    });
  }

  scanBtn.addEventListener('click', () => {
    queryActiveTab((tab) => {
      if (isRestrictedUrl(tab.url)) {
        statusEl.textContent = 'Open a form tab first';
        return;
      }
      sendWithAutoInject(tab, { type: 'OPEN_PREVIEW' }, (err, res) => {
        if (err) {
          statusEl.textContent = 'Unavailable on this page';
          return;
        }
        if (res && res.ok && res.report) {
          renderReport(res.report);
          window.close();
        }
      });
    });
  });

  dashboardBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
    }
  });
})();
