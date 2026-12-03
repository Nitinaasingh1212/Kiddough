import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const FieldDetector = require('../extension/core/field-detector.js');
require('../extension/adapters/wooqer.adapter.js');
const Matcher = require('../extension/core/matcher.js');

const mockHtml = fs.readFileSync(
  path.resolve(__dirname, 'mocks/hdfc-import-goods.mock.html'),
  'utf8'
);

const SAMPLE_SYNTHETIC_PROFILE = {
  companyName: 'Acme Imports Pvt Ltd',
  email: 'ops@acme-example.test',
  phone: '+91-22-5550-0100',
  iecCode: '0399001234',
  currency: 'USD',
  remittanceAmount: '12500.00',
  accountNumber: '00001111222233',
  beneficiaryName: 'Global Robotics GmbH',
  beneficiaryAddress: 'Industrial Way 42, Munich',
  beneficiaryCountry: 'Germany',
  beneficiaryBankName: 'Deutsche Handelsbank',
  swiftCode: 'DEUTDEFF',
  applicationType: 'Advance Remittance',
  foreignBankCharges: 'OUR',
  accountConstitution: 'Private Limited'
};

describe('SmartFill Field Matching Engine', () => {
  it('matches profile fields deterministically with section disambiguation and confidence scores', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const detection = FieldDetector.detectForm(dom.window.document);
    const matches = Matcher.matchAllFields(detection.fields, SAMPLE_SYNTHETIC_PROFILE);

    const byFieldName = (name) => {
      const f = detection.fields.find((item) => item.name === name);
      return matches.find((m) => m.fieldId === f.id);
    };

    const companyMatch = byFieldName('companyName');
    expect(companyMatch.confidence).toBe('high');
    expect(companyMatch.suggestedValue).toBe('Acme Imports Pvt Ltd');
    expect(companyMatch.preApproved).toBe(true);

    // Beneficiary Name must map to beneficiaryName, not applicantName
    const beneMatch = byFieldName('beneficiaryName');
    expect(beneMatch.profileKey).toBe('beneficiaryName');
    expect(beneMatch.suggestedValue).toBe('Global Robotics GmbH');
    expect(beneMatch.confidence).toBe('high');
    // Confirm-required banking fields must NEVER be pre-approved
    expect(beneMatch.preApproved).toBe(false);
    expect(beneMatch.requiresReview).toBe(true);

    // Radio groups require explicit approval even when high confidence
    const appTypeMatch = byFieldName('applicationType');
    expect(appTypeMatch.suggestedValue).toBe('Advance Remittance');
    expect(appTypeMatch.preApproved).toBe(false);
    expect(appTypeMatch.requiresReview).toBe(true);
  });

  it('never invents missing profile information and never infers legal declarations', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const detection = FieldDetector.detectForm(dom.window.document);
    const sparseProfile = { companyName: 'Acme Imports Pvt Ltd' };
    const matches = Matcher.matchAllFields(detection.fields, sparseProfile);

    const byFieldName = (name) => {
      const f = detection.fields.find((item) => item.name === name);
      return matches.find((m) => m.fieldId === f.id);
    };

    expect(byFieldName('email').suggestedValue).toBeNull();
    expect(byFieldName('email').confidence).toBe('low');
    expect(byFieldName('iecCode').suggestedValue).toBeNull();

    // Declarations and Privacy Policy must never be auto-suggested
    const fullMatches = Matcher.matchAllFields(detection.fields, Object.assign({
      femaDeclaration: 'agreed',
      privacyConsent: 'accepted'
    }, SAMPLE_SYNTHETIC_PROFILE));

    const femaField = detection.fields.find((f) => f.name === 'femaDeclaration');
    const femaMatch = fullMatches.find((m) => m.fieldId === femaField.id);
    expect(femaMatch.suggestedValue).toBeNull();
    expect(femaMatch.preApproved).toBe(false);
  });

  it('does not cross-contaminate unrelated fields via stopwords when matching customFields', () => {
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body><form>
        <label for="f1">Type of Import Payment</label><input id="f1" type="text" />
        <label for="f2">Type of Goods</label><input id="f2" type="text" />
        <label for="f3">Beneficiary Name</label><input id="f3" type="text" />
      </form></body></html>`,
      { url: 'https://hdfcbankvl.wooqer.com/form' }
    );
    const detection = FieldDetector.detectForm(dom.window.document);
    const matches = Matcher.matchAllFields(detection.fields, {
      customFields: [
        { id: 'cf_1', label: 'Type of Import Payment', value: 'Advance Import Payment' },
        { id: 'cf_2', label: 'Name', value: 'John' }
      ]
    });

    const byLabel = (lbl) => matches.find((m) => m.fieldId === detection.fields.find((f) => f.label === lbl).id);
    expect(byLabel('Type of Import Payment').suggestedValue).toBe('Advance Import Payment');
    expect(byLabel('Type of Goods').suggestedValue).toBeNull();
    expect(byLabel('Beneficiary Name').suggestedValue).toBeNull();
  });
});

