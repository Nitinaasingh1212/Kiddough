import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const Storage = require('../extension/core/storage.js');
const RemoteSync = require('../extension/core/remote-sync.js');
const SyncHandler = require('../backend/node-mysql/sync-handler.js');
const FieldDetector = require('../extension/core/field-detector.js');
const Matcher = require('../extension/core/matcher.js');
const AutofillEngine = require('../extension/core/autofill-engine.js');
const Dashboard = require('../extension/dashboard/app.js');

const dashboardHtml = fs.readFileSync(
  path.resolve(__dirname, '../extension/dashboard/index.html'),
  'utf8'
);

describe('Permanent Hostinger Database Sync & One-Click Safe Autofill', () => {
  beforeEach(async () => {
    await Storage.clearProfile();
    await Storage.clearCompatibilityReports();
  });

  it('allows zero-config local Hostinger bridge URL without token while still requiring token for external URLs', () => {
    const localOk = RemoteSync.validateSyncConfig({});
    expect(localOk.valid).toBe(true);
    expect(localOk.apiUrl).toBe('http://127.0.0.1:4173/api/sync');

    expect(RemoteSync.validateSyncConfig({ apiUrl: 'not-a-url', apiToken: 'tok' }).valid).toBe(false);
    expect(RemoteSync.validateSyncConfig({ apiUrl: 'ftp://host/api.php', apiToken: 'tok' }).valid).toBe(false);
    expect(RemoteSync.validateSyncConfig({ apiUrl: 'https://example.com/api.php', apiToken: '' }).valid).toBe(false);

    const extOk = RemoteSync.validateSyncConfig({
      apiUrl: 'https://example.com/smartfill/api.php',
      apiToken: 'secret-token-123'
    });
    expect(extOk.valid).toBe(true);
    expect(extOk.origin).toBe('https://example.com');
  });

  it('tests connection and handles HTTP/auth errors cleanly', async () => {
    const okFetch = async (url, opts) => {
      expect(url).toContain('resource=health');
      expect(opts.headers.Authorization).toBe('Bearer tok123');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, database: 'connected', timestamp: '2026-12-03T10:00:00Z' })
      };
    };

    const resOk = await RemoteSync.testConnection(
      { apiUrl: 'https://example.com/api.php', apiToken: 'tok123' },
      okFetch
    );
    expect(resOk.ok).toBe(true);
    expect(resOk.database).toBe('connected');

    const failFetch = async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ ok: false, error: 'Unauthorized' })
    });

    const resFail = await RemoteSync.testConnection(
      { apiUrl: 'https://example.com/api.php', apiToken: 'bad' },
      failFetch
    );
    expect(resFail.ok).toBe(false);
    expect(resFail.error).toContain('Unauthorized');
  });

  it('pushes sanitized profiles and reports to Hostinger API and pulls them back', async () => {
    await Storage.saveProfile({
      companyName: 'Hostinger Sync Imports',
      email: 'sync@example.test',
      customFields: [{ id: 'cf_1', label: 'Port Code', value: 'INBOM4' }]
    }, 'Main Company');

    await Storage.saveCompatibilityReport({
      hostname: 'hdfcbankvl.wooqer.com',
      formName: 'Import of Goods Application',
      adapterName: 'wooqer',
      totalDetected: 52,
      supportedCount: 46,
      unsupportedCount: 6,
      sensitiveExcludedCount: 6,
      averageConfidence: 0.92,
      status: 'Testing Required',
      errors: []
    });

    const postedPayloads = [];
    const mockFetch = async (url, opts) => {
      if (opts.method === 'POST') {
        postedPayloads.push({ url, body: JSON.parse(opts.body) });
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, savedProfiles: 1, savedReports: 1 })
        };
      }
      if (url.includes('resource=profiles')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              activeProfileId: 'remote_1',
              profiles: [
                {
                  id: 'remote_1',
                  name: 'Remote Profile',
                  data: {
                    companyName: 'Pulled From Hostinger',
                    password: 'must-be-stripped-on-pull',
                    customFields: [{ id: 'cf_2', label: 'Branch Code', value: 'MUM01' }]
                  }
                }
              ]
            })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            reports: [
              {
                hostname: 'hdfcbankvl.wooqer.com',
                formName: 'Import of Goods Application',
                totalDetected: 52,
                supportedCount: 46,
                unsupportedCount: 6,
                sensitiveExcludedCount: 6,
                averageConfidence: 0.92,
                status: 'Testing Required',
                errors: []
              }
            ]
          })
      };
    };

    const pushRes = await RemoteSync.pushAll({}, mockFetch);
    expect(pushRes.ok).toBe(true);
    expect(pushRes.savedProfiles).toBe(1);
    expect(postedPayloads).toHaveLength(2);
    expect(postedPayloads[0].body.profiles[0].data.companyName).toBe('Hostinger Sync Imports');
    expect(postedPayloads[0].body.profiles[0].data.password).toBeUndefined();

    const pullRes = await RemoteSync.pullAll({}, mockFetch);
    expect(pullRes.ok).toBe(true);
    expect(pullRes.pulledProfiles).toBe(1);

    const localProfile = await Storage.getProfile();
    expect(localProfile.companyName).toBe('Pulled From Hostinger');
    expect(localProfile.password).toBeUndefined();
    expect(localProfile.customFields[0].label).toBe('Branch Code');
  });

  it('removes manual Database Sync tab from Dashboard UI and displays DB status badge', async () => {
    const dom = new JSDOM(dashboardHtml, { url: 'https://localhost/dashboard/index.html' });
    const doc = dom.window.document;

    Dashboard.initDashboard(doc);
    await new Promise((r) => setTimeout(r, 30));

    expect(doc.getElementById('tab-database')).toBeNull();
    expect(doc.getElementById('sync-api-url')).toBeNull();
    expect(doc.getElementById('db-status-badge')).not.toBeNull();
  });

  it('fills safe high-confidence fields in one click while holding confirm-required and excluded fields', () => {
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body><form>
        <label for="em">Email</label><input id="em" name="email" type="email" />
        <label for="ph">Phone</label><input id="ph" name="phone" type="tel" />
        <label for="iec">IEC Code</label><input id="iec" name="iecCode" type="text" />
        <label for="pw">Password</label><input id="pw" name="password" type="password" />
      </form></body></html>`,
      { url: 'https://example.com/form' }
    );
    const doc = dom.window.document;
    const detection = FieldDetector.detectForm(doc);
    const matches = Matcher.matchAllFields(detection.fields, {
      email: 'user@example.test',
      phone: '9876543210',
      iecCode: '0399001234'
    });

    const fieldById = new Map(detection.fields.map((f) => [f.id, f]));
    const preApproved = matches
      .filter((m) => m.preApproved && fieldById.get(m.fieldId).safety === 'safe')
      .map((m) => ({ fieldId: m.fieldId, value: m.suggestedValue, approved: true }));

    const fillRes = AutofillEngine.applyApprovedAutofill(detection.fields, preApproved);
    expect(fillRes.filledCount).toBe(2);
    expect(doc.getElementById('em').value).toBe('user@example.test');
    expect(doc.getElementById('ph').value).toBe('9876543210');
    expect(doc.getElementById('iec').value).toBe(''); // Requires explicit confirmation
    expect(doc.getElementById('pw').value).toBe(''); // Strictly excluded
  });

  it('compacts empty default fields and extracts readable rows for smartfill_profile_fields', () => {
    const compact = SyncHandler.compactProfileDataForStorage({
      applicantName: '',
      companyName: 'Acme Corp',
      hiddenFields: ['applicantName'],
      customFields: [{ id: 'cf_1', label: 'Email', value: 'ops@acme.test' }]
    });
    expect(compact.applicantName).toBeUndefined();
    expect(compact.companyName).toBe('Acme Corp');

    const rows = SyncHandler.extractReadableFieldRows('default', 'Default Profile', compact);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => `${r.fieldLabel}=${r.fieldValue}`)).toEqual([
      'companyName=Acme Corp',
      'Email=ops@acme.test'
    ]);
  });
});
