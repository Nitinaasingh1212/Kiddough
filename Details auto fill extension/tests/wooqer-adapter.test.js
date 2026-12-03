import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const DomUtils = require('../extension/core/dom-utils.js');
const FieldDetector = require('../extension/core/field-detector.js');
const WooqerAdapter = require('../extension/adapters/wooqer.adapter.js');

const mockHtml = fs.readFileSync(
  path.resolve(__dirname, 'mocks/hdfc-import-goods.mock.html'),
  'utf8'
);

function createMockDoc(url = 'https://hdfcbankvl.wooqer.com/app/import-of-goods') {
  const dom = new JSDOM(mockHtml, { url });
  return dom.window.document;
}

describe('Wooqer Adapter & Dynamic Accordion Detection', () => {
  let doc;

  beforeEach(() => {
    doc = createMockDoc();
  });

  it('identifies Wooqer hostnames and Wooqer DOM signatures without hardcoding one layout', () => {
    expect(WooqerAdapter.matches(doc, 'https://hdfcbankvl.wooqer.com/form')).toBe(true);
    expect(WooqerAdapter.matches(doc, 'https://partner.wooqer.com/portal')).toBe(true);
    expect(WooqerAdapter.matches(doc, 'https://example.com/generic')).toBe(true); // DOM signature match

    const genericDom = new JSDOM('<html><body><form><input name="firstName"></form></body></html>', {
      url: 'https://example.com/contact'
    });
    expect(WooqerAdapter.matches(genericDom.window.document, 'https://example.com/contact')).toBe(false);
  });

  it('detects all 12 accordion sections and preserves collapsed state without auto-expanding', () => {
    const result = FieldDetector.detectForm(doc, { url: 'https://hdfcbankvl.wooqer.com/form' });
    expect(result.adapterName).toBe('wooqer');
    expect(result.formName).toBe('Import of Goods Application');
    expect(result.sections).toHaveLength(12);

    const expandedSections = result.sections.filter((s) => s.expanded);
    const collapsedSections = result.sections.filter((s) => !s.expanded);
    expect(expandedSections).toHaveLength(8);
    expect(collapsedSections).toHaveLength(4);
    expect(collapsedSections.map((s) => s.title)).toEqual([
      'Shipment Details',
      'Invoice Details',
      'Detail of Goods and HSN Code',
      'Exchange Rate Details'
    ]);

    // Verify adapter did NOT auto-expand collapsed sections
    const section6 = doc.querySelector('[data-wq-section="6"] .wq-accordion-body');
    expect(section6.style.display).toBe('none');
  });

  it('detects visible fields across multiple types without duplicates', () => {
    const result = FieldDetector.detectForm(doc, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const uids = result.fields.map((f) => f.uid);
    expect(new Set(uids).size).toBe(uids.length);

    const byName = (name) => result.fields.find((f) => f.name === name);
    expect(byName('companyName').type).toBe('text');
    expect(byName('companyName').required).toBe(true);
    expect(byName('companyName').description).toContain('Legal entity name');
    expect(byName('email').type).toBe('email');
    expect(byName('phone').type).toBe('tel');
    expect(byName('remittanceAmount').type).toBe('number');
    expect(byName('beneficiaryAddress').type).toBe('textarea');
    expect(byName('currency').type).toBe('select');
    expect(byName('beneficiaryCountry').type).toBe('custom-dropdown');
    expect(byName('applicationType').type).toBe('radio');
    expect(byName('femaDeclaration').type).toBe('checkbox');
    expect(byName('supportingDoc').type).toBe('file');

    // Collapsed section fields should not be returned as visible until opened
    expect(byName('portOfLoading')).toBeUndefined();
    expect(byName('invoiceNumber')).toBeUndefined();
  });

  it('re-scans dynamically opened accordion sections and dynamically added fields via MutationObserver', async () => {
    let scanCount = 0;
    let latestFields = [];

    const observer = WooqerAdapter.observe(
      doc,
      () => {
        scanCount += 1;
        latestFields = FieldDetector.detectForm(doc, { url: 'https://hdfcbankvl.wooqer.com/form' }).fields;
      },
      { debounceMs: 20 }
    );

    // User opens Section 8 (Detail of Goods and HSN Code) and adds a dynamic field
    const section8 = doc.querySelector('[data-wq-section="8"]');
    section8.classList.remove('collapsed');
    section8.classList.add('expanded');
    section8.querySelector('.wq-accordion-header').setAttribute('aria-expanded', 'true');
    const body = section8.querySelector('.wq-accordion-body');
    body.classList.remove('wq-collapsed');
    body.style.display = 'block';

    const dynamicWrapper = doc.createElement('div');
    dynamicWrapper.className = 'wq-field';
    dynamicWrapper.innerHTML = '<label for="goods_qty">Quantity</label><input id="goods_qty" name="quantity" type="number" />';
    body.appendChild(dynamicWrapper);

    await new Promise((resolve) => setTimeout(resolve, 60));
    observer.disconnect();

    expect(scanCount).toBeGreaterThanOrEqual(1);
    expect(latestFields.some((f) => f.name === 'goodsDescription')).toBe(true);
    expect(latestFields.some((f) => f.name === 'hsnCode')).toBe(true);
    expect(latestFields.some((f) => f.name === 'quantity')).toBe(true);
  });

  it('normalizes dropdown options case-insensitively and detects ambiguity without auto-selecting', () => {
    const result = FieldDetector.detectForm(doc, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const countryField = result.fields.find((f) => f.name === 'beneficiaryCountry');
    expect(countryField.options.length).toBe(4);

    // Exact case-insensitive + whitespace-normalized match
    const exact = DomUtils.matchDropdownOption(countryField.options, '  germany  ');
    expect(exact.matched).toBe(true);
    expect(exact.ambiguous).toBe(false);
    expect(exact.option.value).toBe('DE');

    // Ambiguous partial match ("United" matches US, UK, US-NY) -> refuses auto-selection
    const ambiguous = DomUtils.matchDropdownOption(countryField.options, 'United');
    expect(ambiguous.matched).toBe(false);
    expect(ambiguous.ambiguous).toBe(true);
    expect(ambiguous.candidates.length).toBeGreaterThan(1);
  });
});

