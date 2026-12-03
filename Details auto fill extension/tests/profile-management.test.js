import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const Storage = require('../extension/core/storage.js');
const Security = require('../extension/core/security.js');
const Matcher = require('../extension/core/matcher.js');
const FieldDetector = require('../extension/core/field-detector.js');
const Dashboard = require('../extension/dashboard/app.js');

const dashboardHtml = fs.readFileSync(
  path.resolve(__dirname, '../extension/dashboard/index.html'),
  'utf8'
);

describe('Profile Management (Add, Edit, Delete & Custom Details)', () => {
  beforeEach(async () => {
    const state = await Storage.getProfilesState();
    for (const p of state.profiles.slice(1)) {
      await Storage.deleteProfile(p.id);
    }
    await Storage.clearProfile();
  });

  it('supports creating, renaming, switching, and deleting multiple profiles', async () => {
    await Storage.saveProfile({ companyName: 'Primary Imports Ltd' }, 'Primary');
    const stateAfterCreate = await Storage.createProfile('Secondary Corp', {
      companyName: 'Secondary Exports LLP',
      email: 'sec@example.test'
    });

    expect(stateAfterCreate.profiles).toHaveLength(2);
    const active = await Storage.getProfile();
    expect(active.companyName).toBe('Secondary Exports LLP');

    const secondaryId = stateAfterCreate.activeProfileId;
    await Storage.renameProfile(secondaryId, 'Secondary Renamed');
    const renamedState = await Storage.getProfilesState();
    expect(renamedState.profiles.find((p) => p.id === secondaryId).name).toBe('Secondary Renamed');

    await Storage.deleteProfile(secondaryId);
    const afterDelete = await Storage.getProfilesState();
    expect(afterDelete.profiles).toHaveLength(1);
    expect((await Storage.getProfile()).companyName).toBe('Primary Imports Ltd');
  });

  it('blocks forbidden credentials in customFields and matches safe customFields on forms', async () => {
    const { profile, strippedKeys } = await Storage.saveProfile({
      companyName: 'Acme Trade',
      customFields: [
        { id: 'cf_1', label: 'Port Code', value: 'INBOM4' },
        { id: 'cf_2', label: 'OTP Verification Code', value: '123456' },
        { id: 'cf_3', label: 'NetBanking Password', value: 'secret' }
      ]
    });

    expect(strippedKeys).toEqual(expect.arrayContaining(['OTP Verification Code', 'NetBanking Password']));
    expect(profile.customFields).toHaveLength(1);
    expect(profile.customFields[0].label).toBe('Port Code');

    const formDom = new JSDOM(
      '<html><body><form><label for="pc">Port Code</label><input id="pc" name="portCode" type="text" /></form></body></html>',
      { url: 'https://example.com/customs' }
    );
    const detection = FieldDetector.detectForm(formDom.window.document);
    const matches = Matcher.matchAllFields(detection.fields, profile);
    expect(matches[0].suggestedValue).toBe('INBOM4');
    expect(matches[0].confidence).toBe('high');
  });

  it('allows adding, editing, clearing, and deleting details in the Dashboard UI', async () => {
    const dom = new JSDOM(dashboardHtml, { url: 'https://localhost/dashboard/index.html' });
    const doc = dom.window.document;

    Dashboard.initDashboard(doc);
    await new Promise((r) => setTimeout(r, 30));

    // Add a new custom detail
    doc.getElementById('new-detail-label').value = 'Port Code';
    doc.getElementById('new-detail-value').value = 'INMAA1';
    doc.getElementById('btn-add-detail').click();
    await new Promise((r) => setTimeout(r, 30));

    let saved = await Storage.getProfile();
    expect(saved.customFields).toHaveLength(1);
    expect(saved.customFields[0].value).toBe('INMAA1');

    // Edit custom detail value & save
    const cfValInput = doc.querySelector('[data-cf-value="0"]');
    cfValInput.value = 'INNSA1';
    cfValInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    doc.getElementById('btn-save-profile').click();
    await new Promise((r) => setTimeout(r, 30));

    saved = await Storage.getProfile();
    expect(saved.customFields[0].value).toBe('INNSA1');

    // Delete custom detail
    doc.querySelector('[data-cf-delete="0"]').click();
    await new Promise((r) => setTimeout(r, 30));

    saved = await Storage.getProfile();
    expect(saved.customFields).toHaveLength(0);

    // Per-field clear button clears a single standard field
    const emailInput = doc.getElementById('pf-email');
    emailInput.value = 'test@example.com';
    doc.querySelector('[data-clear-field="pf-email"]').click();
    expect(emailInput.value).toBe('');

    // Forbidden custom label should be blocked with toast error
    expect(Security.isForbiddenCredentialName('UPI PIN')).toBe(true);
    doc.getElementById('new-detail-label').value = 'UPI PIN';
    doc.getElementById('new-detail-value').value = '9999';
    doc.getElementById('btn-add-detail').click();
    await new Promise((r) => setTimeout(r, 30));
    expect((await Storage.getProfile()).customFields).toHaveLength(0);

    // Delete a built-in field card & restore defaults
    expect(doc.querySelector('[data-field-card="iecCode"]')).not.toBeNull();
    doc.querySelector('[data-delete-field="iecCode"]').click();
    await new Promise((r) => setTimeout(r, 30));
    expect(doc.querySelector('[data-field-card="iecCode"]')).toBeNull();
    expect((await Storage.getProfile()).hiddenFields).toContain('iecCode');

    // Edit built-in field label & save
    const labelInput = doc.querySelector('[data-label-key="companyName"]');
    labelInput.value = 'Exporter Organization Name';
    doc.getElementById('pf-companyName').value = 'Kiddogh Exports';
    doc.getElementById('btn-save-profile').click();
    await new Promise((r) => setTimeout(r, 30));
    expect((await Storage.getProfile()).fieldLabels.companyName).toBe('Exporter Organization Name');

    // Restore default fields
    doc.getElementById('btn-restore-defaults').click();
    await new Promise((r) => setTimeout(r, 30));
    expect(doc.querySelector('[data-field-card="iecCode"]')).not.toBeNull();
  });
});
