import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const FieldDetector = require('../extension/core/field-detector.js');
require('../extension/adapters/wooqer.adapter.js');
const Matcher = require('../extension/core/matcher.js');
const CompatibilityReport = require('../extension/core/compatibility-report.js');
const PreviewUI = require('../extension/ui/preview.js');
const AutofillEngine = require('../extension/core/autofill-engine.js');
const Dashboard = require('../extension/dashboard/app.js');

const mockHtml = fs.readFileSync(
  path.resolve(__dirname, 'mocks/hdfc-import-goods.mock.html'),
  'utf8'
);

describe('Preview UI, Compatibility Report & Dashboard Integration', () => {
  it('renders Preview UI, allows editing/approving/canceling, and triggers user-approved fill', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const doc = dom.window.document;

    const detection = FieldDetector.detectForm(doc);
    const matches = Matcher.matchAllFields(detection.fields, {
      companyName: 'Acme Imports Pvt Ltd',
      email: 'ops@acme-example.test'
    });

    const report = CompatibilityReport.buildReport({
      hostname: 'hdfcbankvl.wooqer.com',
      formName: detection.formName,
      adapterName: detection.adapterName,
      fields: detection.fields,
      matches,
      errors: detection.errors,
      sections: detection.sections,
      isLiveVerified: false
    });

    // Must report "Testing Required" on Wooqer/HDFC until verified in an authorized live environment
    expect(report.status).toBe('Testing Required');
    expect(report.sensitiveExcludedCount).toBeGreaterThanOrEqual(4); // file, password, otp, signature pad, captcha

    let fillCompleted = false;
    const handle = PreviewUI.mountPreview(doc, {
      fields: detection.fields,
      matches,
      report,
      onApproveFill: (approvedItems) => {
        const res = AutofillEngine.applyApprovedAutofill(detection.fields, approvedItems);
        expect(res.filledCount).toBe(2);
        fillCompleted = true;
      }
    });

    const shadowOrRoot = handle.root;
    expect(shadowOrRoot.querySelector('[data-sf-hostname]').textContent).toBe('hdfcbankvl.wooqer.com');
    expect(shadowOrRoot.querySelector('[data-sf-status]').textContent).toBe('Testing Required');

    // Edit suggested company name in preview before filling
    const companyItemIndex = handle.state.items.findIndex((i) => i.fieldId === detection.fields.find((f) => f.name === 'companyName').id);
    const companyInput = shadowOrRoot.querySelector(`[data-sf-input="${companyItemIndex}"]`);
    companyInput.value = 'Acme Global Trade LLP';
    companyInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

    shadowOrRoot.querySelector('[data-sf-fill]').click();
    expect(fillCompleted).toBe(true);
    expect(doc.getElementById('company_name').value).toBe('Acme Global Trade LLP');

    // Approve Matched checks all matched non-excluded fields (including confirm_required)
    shadowOrRoot.querySelector('[data-sf-approve-matched]').click();
    const companyIdxAfter = handle.state.items.findIndex((i) => i.label.includes('Company'));
    expect(handle.state.items[companyIdxAfter].approved).toBe(true);

    // Verify Confirm Required fields are NOT pre-checked on mount, while Safe + High matches ARE pre-checked
    const freshHandle = PreviewUI.mountPreview(doc, {
      fields: detection.fields,
      matches: Matcher.matchAllFields(detection.fields, {
        email: 'safe@example.test',
        iecCode: '0399001234',
        applicationType: 'Advance Remittance'
      }),
      report
    });
    const emailItem = freshHandle.state.items.find((i) => i.label.includes('Email'));
    const radioItem = freshHandle.state.items.find((i) => i.label.includes('Application Type'));
    const iecItem = freshHandle.state.items.find((i) => i.label.includes('IEC Code'));
    expect(emailItem.approved).toBe(true);
    expect(radioItem.approved).toBe(true);
    expect(iecItem.approved).toBe(false); // Strict banking confirmation rule preserved

    // Radio fields render selectable options dropdown in Preview
    const radioIdx = freshHandle.state.items.findIndex((i) => i.label.includes('Application Type'));
    const radioSelect = freshHandle.root.querySelector(`[data-sf-input="${radioIdx}"]`);
    expect(radioSelect.tagName).toBe('SELECT');
    expect(radioSelect.value).toBe('Advance Remittance');

    // Cancel removes preview without touching form
    freshHandle.root.querySelector('[data-sf-cancel]').click();
    expect(doc.getElementById('smartfill-preview-root')).toBeNull();
  });

  it('computes all Compatibility Report statuses accurately and renders Dashboard table rows', () => {
    expect(
      CompatibilityReport.computeAdapterStatus({
        totalDetected: 10,
        supportedCount: 10,
        unsupportedCount: 0,
        errors: [],
        isLiveVerified: true,
        hostname: 'example.com',
        adapterName: 'generic'
      })
    ).toBe('Compatible');

    expect(
      CompatibilityReport.computeAdapterStatus({
        totalDetected: 10,
        supportedCount: 8,
        unsupportedCount: 2,
        errors: [],
        isLiveVerified: true,
        hostname: 'example.com',
        adapterName: 'generic'
      })
    ).toBe('Partially Compatible');

    expect(
      CompatibilityReport.computeAdapterStatus({
        totalDetected: 5,
        supportedCount: 0,
        unsupportedCount: 5,
        errors: [],
        isLiveVerified: true,
        hostname: 'example.com',
        adapterName: 'generic'
      })
    ).toBe('Unsupported');

    const rowsHtml = Dashboard.renderReportsTableRowsHtml([
      {
        hostname: 'hdfcbankvl.wooqer.com',
        formName: 'Import of Goods Application',
        totalDetected: 19,
        supportedCount: 14,
        unsupportedCount: 5,
        sensitiveExcludedCount: 5,
        errors: [],
        averageConfidence: 0.91,
        status: 'Testing Required'
      }
    ]);

    expect(rowsHtml).toContain('hdfcbankvl.wooqer.com');
    expect(rowsHtml).toContain('Import of Goods Application');
    expect(rowsHtml).toContain('Testing Required');
    expect(rowsHtml).toContain('status-testing');
  });
});

