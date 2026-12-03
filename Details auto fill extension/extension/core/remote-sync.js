(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const security =
    typeof module !== 'undefined' && module.exports
      ? require('./security.js')
      : root.SmartFill && root.SmartFill.Security;
  const storage =
    typeof module !== 'undefined' && module.exports
      ? require('./storage.js')
      : root.SmartFill && root.SmartFill.Storage;

  const api = factory(root, constants, security, storage);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.RemoteSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, Security, Storage) {
  'use strict';

  function isLocalBridgeUrl(urlObj) {
    return urlObj.hostname === '127.0.0.1' || urlObj.hostname === 'localhost';
  }

  function validateSyncConfig(config) {
    const defaultUrl = (Constants && Constants.DEFAULT_DATABASE_API_URL) || 'http://127.0.0.1:4173/api/sync';
    const apiUrl = String((config && config.apiUrl) || defaultUrl).trim();
    const apiToken = String((config && config.apiToken) || '').trim();

    if (!apiUrl) {
      return { valid: false, error: 'Please enter a valid Sync API URL.' };
    }

    let parsed;
    try {
      parsed = new URL(apiUrl);
    } catch (_err) {
      return { valid: false, error: 'Invalid API URL format.' };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'API URL must use https:// or http://.' };
    }

    if (!isLocalBridgeUrl(parsed) && !apiToken) {
      return { valid: false, error: 'Please enter your API Bearer token from config.php.' };
    }

    return { valid: true, apiUrl: parsed.toString(), origin: parsed.origin, apiToken };
  }

  function buildAuthHeaders(apiToken, hasBody) {
    const headers = {};
    if (hasBody) headers['Content-Type'] = 'application/json';
    if (apiToken) headers.Authorization = `Bearer ${apiToken}`;
    return headers;
  }

  function buildEndpointUrl(baseUrl, resource) {
    const url = new URL(baseUrl);
    url.searchParams.set('resource', resource);
    return url.toString();
  }

  async function requestJson(url, options, fetchImpl) {
    const fn = fetchImpl || (typeof fetch === 'function' ? fetch : root.fetch);
    if (typeof fn !== 'function') {
      throw new Error('Fetch API is unavailable in this environment');
    }

    const res = await fn(url, options);
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch (_err) {
      throw new Error(`Invalid JSON response (HTTP ${res.status})`);
    }

    if (!res.ok || json.ok === false) {
      throw new Error(json.error || `Request failed with HTTP ${res.status}`);
    }

    return json;
  }

  async function testConnection(config, fetchImpl) {
    const checked = validateSyncConfig(config);
    if (!checked.valid) {
      return { ok: false, error: checked.error };
    }

    try {
      const endpoint = buildEndpointUrl(checked.apiUrl, 'health');
      const data = await requestJson(
        endpoint,
        {
          method: 'GET',
          headers: buildAuthHeaders(checked.apiToken, false)
        },
        fetchImpl
      );
      return { ok: true, database: data.database || 'connected', timestamp: data.timestamp || '' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Connection failed' };
    }
  }

  async function pushAll(config, fetchImpl) {
    const checked = validateSyncConfig(config);
    if (!checked.valid) {
      return { ok: false, error: checked.error };
    }

    try {
      const profilesState = await Storage.getProfilesState();
      const sanitizedProfiles = (profilesState.profiles || []).map((p) => ({
        id: p.id,
        name: p.name,
        data: Security.sanitizeProfileForStorage(p.data || {}).sanitized
      }));

      const profilesRes = await requestJson(
        buildEndpointUrl(checked.apiUrl, 'profiles'),
        {
          method: 'POST',
          headers: buildAuthHeaders(checked.apiToken, true),
          body: JSON.stringify({
            activeProfileId: profilesState.activeProfileId,
            profiles: sanitizedProfiles
          })
        },
        fetchImpl
      );

      const reports = await Storage.getCompatibilityReports();
      const reportsRes = await requestJson(
        buildEndpointUrl(checked.apiUrl, 'reports'),
        {
          method: 'POST',
          headers: buildAuthHeaders(checked.apiToken, true),
          body: JSON.stringify({ reports })
        },
        fetchImpl
      );

      const lastSyncedAt = new Date().toISOString();
      await Storage.saveSyncConfig({
        apiUrl: checked.apiUrl,
        apiToken: checked.apiToken,
        lastSyncedAt
      });

      return {
        ok: true,
        savedProfiles: profilesRes.savedProfiles ?? sanitizedProfiles.length,
        savedReports: reportsRes.savedReports ?? reports.length,
        lastSyncedAt
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Push sync failed' };
    }
  }

  async function pullAll(config, fetchImpl) {
    const checked = validateSyncConfig(config);
    if (!checked.valid) {
      return { ok: false, error: checked.error };
    }

    try {
      const profilesRes = await requestJson(
        buildEndpointUrl(checked.apiUrl, 'profiles'),
        {
          method: 'GET',
          headers: buildAuthHeaders(checked.apiToken, false)
        },
        fetchImpl
      );

      const reportsRes = await requestJson(
        buildEndpointUrl(checked.apiUrl, 'reports'),
        {
          method: 'GET',
          headers: buildAuthHeaders(checked.apiToken, false)
        },
        fetchImpl
      );

      const remoteProfiles = Array.isArray(profilesRes.profiles) ? profilesRes.profiles : [];
      if (remoteProfiles.length > 0) {
        const sanitizedProfiles = remoteProfiles.map((p) => ({
          id: String(p.id),
          name: String(p.name || 'Default Profile'),
          data: Object.assign(
            {},
            Storage.DEFAULT_PROFILE,
            Security.sanitizeProfileForStorage(p.data || {}).sanitized
          )
        }));
        const activeProfileId = sanitizedProfiles.some((p) => p.id === profilesRes.activeProfileId)
          ? profilesRes.activeProfileId
          : sanitizedProfiles[0].id;
        await Storage.saveProfilesState({
          activeProfileId,
          profiles: sanitizedProfiles
        });
      }

      const remoteReports = Array.isArray(reportsRes.reports) ? reportsRes.reports : [];
      if (remoteReports.length > 0) {
        await Storage.replaceAllCompatibilityReports(remoteReports);
      }

      const lastSyncedAt = new Date().toISOString();
      await Storage.saveSyncConfig({
        apiUrl: checked.apiUrl,
        apiToken: checked.apiToken,
        lastSyncedAt
      });

      return {
        ok: true,
        pulledProfiles: remoteProfiles.length,
        pulledReports: remoteReports.length,
        lastSyncedAt
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Pull sync failed' };
    }
  }

  return {
    validateSyncConfig,
    testConnection,
    pushAll,
    pullAll
  };
});
