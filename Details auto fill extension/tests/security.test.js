import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const Security = require('../extension/core/security.js');
const Storage = require('../extension/core/storage.js');
const FieldDetector = require('../extension/core/field-detector.js');
require('../extension/adapters/wooqer.adapter.js');

const mockHtml = fs.readFileSync(
  path.resolve(__dirname, 'mocks/hdfc-import-goods.mock.html'),
  'utf8'
);

describe('Security & Banking Restrictions', () => {
  it('strictly excludes passwords, OTPs, UPI/ATM PINs, CVVs, e-signatures, CAPTCHAs, and file uploads', () => {
    const sensitiveSamples = [
      { label: 'NetBanking Password', type: 'password', inputType: 'password' },
      { label: 'Enter OTP', name: 'otpCode', type: 'text' },
      { label: 'UPI PIN', name: 'upiPin', type: 'text' },
      { label: 'ATM PIN', name: 'atmPin', type: 'text' },
      { label: 'Card CVV', name: 'cvv', type: 'text' },
      { label: '3D Secure Payment Auth', name: 'paymentAuth', type: 'text' },
      { label: 'Digital Signature DSC', name: 'esignToken', type: 'text' },
      { label: 'CAPTCHA', isCaptcha: true, type: 'dynamic' },
      { label: 'Upload Invoice', type: 'file', inputType: 'file' }
    ];

    for (const sample of sensitiveSamples) {
      const result = Security.classifyFieldSecurity(sample);
      expect(result.safety).toBe('excluded');
      expect(result.safeForAutofill).toBe(false);
    }
  });

  it('marks banking, trade, currency, and declaration fields as confirm_required', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const detection = FieldDetector.detectForm(dom.window.document);

    const confirmNames = [
      'iecCode',
      'beneficiaryName',
      'beneficiaryBankName',
      'swiftCode',
      'accountNumber',
      'remittanceAmount',
      'currency',
      'femaDeclaration',
      'accountConstitution',
      'privacyConsent'
    ];

    for (const name of confirmNames) {
      const field = detection.fields.find((f) => f.name === name);
      expect(field, `Expected field ${name}`).toBeDefined();
      expect(field.safety).toBe('confirm_required');
    }

    const excludedNames = ['supportingDoc', 'password', 'otpCode'];
    for (const name of excludedNames) {
      const field = detection.fields.find((f) => f.name === name);
      expect(field, `Expected excluded field ${name}`).toBeDefined();
      expect(field.safety).toBe('excluded');
      expect(field.supported).toBe(false);
    }
  });

  it('strips sensitive credential keys before saving profiles in storage without blocking safe terms like shippingCompany', async () => {
    const { profile, strippedKeys } = await Storage.saveProfile({
      companyName: 'Safe Corp',
      shippingCompany: 'Maersk Line',
      postalCode: '400001',
      password: 'should-not-be-stored',
      otpCode: '123456',
      upiPin: '9999',
      cvv: '111'
    });

    expect(profile.companyName).toBe('Safe Corp');
    expect(profile.shippingCompany).toBe('Maersk Line');
    expect(profile.password).toBeUndefined();
    expect(profile.otpCode).toBeUndefined();
    expect(profile.upiPin).toBeUndefined();
    expect(profile.cvv).toBeUndefined();
    expect(strippedKeys).toEqual(expect.arrayContaining(['password', 'otpCode', 'upiPin', 'cvv']));
    expect(strippedKeys).not.toContain('shippingCompany');
    expect(Security.isForbiddenCredentialName('Authorized Signatory Designation')).toBe(false);
    expect(Security.isForbiddenCredentialName('PIN Code')).toBe(false);

    // Person name fields mentioning Aadhaar in Section 11 must be confirm_required, NOT excluded
    const kartaCheck = Security.classifyFieldSecurity({
      label: 'Name of Karta as per Aadhaar',
      type: 'text',
      sectionName: 'Account Constitution and e-Signature'
    });
    expect(kartaCheck.safety).toBe('confirm_required');
    expect(kartaCheck.safeForAutofill).toBe(true);
  });
});

