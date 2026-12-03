import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const FieldDetector = require('../extension/core/field-detector.js');
require('../extension/adapters/wooqer.adapter.js');
const AutofillEngine = require('../extension/core/autofill-engine.js');

const mockHtml = fs.readFileSync(
  path.resolve(__dirname, 'mocks/hdfc-import-goods.mock.html'),
  'utf8'
);

describe('SmartFill Autofill Engine', () => {
  it('updates native inputs, React-like controlled inputs, textareas, selects, and custom dropdowns', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const doc = dom.window.document;
    const form = doc.getElementById('hdfc-import-form');

    const submitSpy = vi.fn((e) => e.preventDefault());
    form.addEventListener('submit', submitSpy);

    const companyEl = doc.getElementById('company_name');
    const inputEvents = [];
    companyEl.addEventListener('input', () => inputEvents.push('input'));
    companyEl.addEventListener('change', () => inputEvents.push('change'));

    const detection = FieldDetector.detectForm(doc);
    const byName = (name) => detection.fields.find((f) => f.name === name);

    const fillResult = AutofillEngine.applyApprovedAutofill(detection.fields, [
      { fieldId: byName('companyName').id, value: 'Acme Imports Pvt Ltd', approved: true },
      { fieldId: byName('beneficiaryAddress').id, value: 'Industrial Way 42', approved: true },
      { fieldId: byName('currency').id, value: 'usd', approved: true },
      { fieldId: byName('beneficiaryCountry').id, value: 'Germany', approved: true },
      { fieldId: byName('applicationType').id, value: 'Advance Remittance', approved: true },
      // Excluded fields must be blocked even if marked approved
      { fieldId: byName('password').id, value: 'secret123', approved: true },
      { fieldId: byName('otpCode').id, value: '999999', approved: true },
      { fieldId: byName('supportingDoc').id, value: 'C:\\fake\\invoice.pdf', approved: true }
    ]);

    expect(fillResult.filledCount).toBe(5);
    expect(fillResult.blockedCount).toBe(3);
    expect(companyEl.value).toBe('Acme Imports Pvt Ltd');
    expect(inputEvents).toEqual(['input', 'change']);
    expect(doc.getElementById('beneficiary_address').value).toBe('Industrial Way 42');
    expect(doc.getElementById('currency_select').value).toBe('USD');
    expect(doc.getElementById('beneficiary_country_dropdown').getAttribute('data-value')).toBe('DE');
    expect(doc.querySelector('input[name="applicationType"][value="Advance Remittance"]').checked).toBe(true);

    // Excluded controls remain untouched
    expect(doc.getElementById('netbanking_password').value).toBe('');
    expect(doc.getElementById('otp_code').value).toBe('');

    // Form must never be auto-submitted
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('refuses unapproved fields including radio and checkbox controls', () => {
    const dom = new JSDOM(mockHtml, { url: 'https://hdfcbankvl.wooqer.com/form' });
    const doc = dom.window.document;
    const detection = FieldDetector.detectForm(doc);
    const byName = (name) => detection.fields.find((f) => f.name === name);

    const fillResult = AutofillEngine.applyApprovedAutofill(detection.fields, [
      { fieldId: byName('applicationType').id, value: 'Advance Remittance', approved: false },
      { fieldId: byName('femaDeclaration').id, value: true, approved: false }
    ]);

    expect(fillResult.filledCount).toBe(0);
    expect(fillResult.skippedCount).toBe(2);
    expect(doc.getElementById('fema_declaration').checked).toBe(false);
  });

  it('updates React-controlled inputs where instance value setter is intercepted', () => {
    const dom = new JSDOM('<html><body><form><label for="rc">Company Name</label><input id="rc" name="companyName" type="text" /></form></body></html>', {
      url: 'https://example.com/react-form'
    });
    const doc = dom.window.document;
    const inputEl = doc.getElementById('rc');

    // Simulate React's _valueTracker instance property override
    let trackedValue = '';
    const nativeDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
    Object.defineProperty(inputEl, 'value', {
      configurable: true,
      get() {
        return nativeDescriptor.get.call(this);
      },
      set(val) {
        trackedValue = val;
        nativeDescriptor.set.call(this, val);
      }
    });

    let onChangeFired = false;
    inputEl.addEventListener('input', () => {
      onChangeFired = true;
    });

    const detection = FieldDetector.detectForm(doc);
    const companyField = detection.fields.find((f) => f.name === 'companyName');
    const result = AutofillEngine.applyApprovedAutofill(detection.fields, [
      { fieldId: companyField.id, value: 'React Corp', approved: true }
    ]);

    expect(result.filledCount).toBe(1);
    expect(inputEl.value).toBe('React Corp');
    expect(onChangeFired).toBe(true);
    // Native prototype setter intentionally bypasses instance setter so React detects value change
    expect(trackedValue).toBe('');
  });

  it('clicks radio options and loads lazy Wooqer query dropdowns via applyApprovedAutofillAsync', async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body><div id="v2PqContainer"><form id="v2PqReportForm">
        <div class="v2-pq-section-wrap" data-section-idx="1">
          <div class="v2-pq-section-bar"><span class="v2-pq-section-name">Application Type</span></div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2751887" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Type of Import Payment</div>
                <div class="v2-pq-answer-area">
                  <label class="v2-pq-answer-card"><input type="radio" id="r1" name="qt2751887" value="1" /><span class="v2-pq-answer-text">Advance Import Payment</span></label>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="v2-pq-section-wrap" data-section-idx="3">
          <div class="v2-pq-section-bar"><span class="v2-pq-section-name">Transaction Details</span></div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2752354" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Currency</div>
                <div class="v2-pq-answer-area">
                  <input type="hidden" name="qt2752354" id="v2pqqt2752354" value="" />
                  <div class="v2-pq-query-wrap" data-qid="2752354" data-input-name="qt2752354">
                    <div class="v2-pq-query-field" id="trigger_curr"><span class="v2-pq-query-text">Select from list</span></div>
                    <div class="v2-pq-query-dropdown" style="display:none;">
                      <div class="v2-pq-query-options"><div class="v2-pq-query-loading">Loading...</div></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form></div></body></html>`,
      { url: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do' }
    );

    const doc = dom.window.document;
    let radioClicked = false;
    doc.getElementById('r1').addEventListener('click', () => {
      radioClicked = true;
    });

    // Simulate Wooqer lazy-loading dropdown options when trigger is clicked
    doc.getElementById('trigger_curr').addEventListener('click', () => {
      setTimeout(() => {
        doc.querySelector('.v2-pq-query-options').innerHTML =
          '<div class="v2-pq-query-option" data-value="14">USD - US Dollar</div><div class="v2-pq-query-option" data-value="15">EUR - Euro</div>';
      }, 25);
    });

    const detection = FieldDetector.detectForm(doc, { url: doc.location.href });
    const radioField = detection.fields.find((f) => f.label === 'Type of Import Payment');
    const currencyField = detection.fields.find((f) => f.label === 'Currency');

    const res = await AutofillEngine.applyApprovedAutofillAsync(detection.fields, [
      { fieldId: radioField.id, value: 'Advance Import Payment', approved: true },
      { fieldId: currencyField.id, value: 'USD', approved: true }
    ]);

    expect(res.filledCount).toBe(2);
    expect(radioClicked).toBe(true);
    expect(doc.getElementById('r1').checked).toBe(true);
    expect(doc.getElementById('v2pqqt2752354').value).toBe('14');
    expect(doc.querySelector('.v2-pq-query-text').textContent).toBe('USD - US Dollar');
  });
});
