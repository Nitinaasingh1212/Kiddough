import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';

const FieldDetector = require('../extension/core/field-detector.js');
const WooqerAdapter = require('../extension/adapters/wooqer.adapter.js');
const Matcher = require('../extension/core/matcher.js');
const AutofillEngine = require('../extension/core/autofill-engine.js');

const REAL_WOOQER_V2_SNIPPET = `
<!DOCTYPE html>
<html>
<head><title>Import of Goods Application</title></head>
<body class="v2-pub-body">
  <div class="v2-pq-header">
    <span class="v2-pq-title">Import of Goods Application</span>
  </div>
  <div class="v2-pq-container v2-pub-container" id="v2PqContainer">
    <form id="v2PqReportForm">
      <div class="v2-pub-userinfo" id="v2PubUserInfo">
        <div class="v2-pub-field">
          <label class="v2-pub-field-label" for="memail">Email <span class="v2-pub-mand">*</span></label>
          <input type="text" name="memail" id="memail" class="v2-pub-input" placeholder="Email" autocomplete="email" />
        </div>
        <div class="v2-pub-field">
          <label class="v2-pub-field-label" for="phone">Phone <span class="v2-pub-mand">*</span></label>
          <input id="phone" type="tel" class="v2-pub-input" />
        </div>
      </div>

      <div id="v2PqBody">
        <!-- Section 1: Expanded -->
        <div class="v2-pq-section-wrap" data-section-idx="1">
          <div class="v2-pq-section-bar">
            <span class="v2-pq-section-name">Application Type</span>
          </div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2751887" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Type of Import Payment</div>
                <div class="v2-pq-answer-area">
                  <div class="v2-pq-answers">
                    <label class="v2-pq-answer-card"><input type="radio" name="qt2751887" value="1" /><span class="v2-pq-answer-text">Advance Import Payment</span></label>
                    <label class="v2-pq-answer-card"><input type="radio" name="qt2751887" value="2" /><span class="v2-pq-answer-text">Direct Import Payment with BOE</span></label>
                  </div>
                </div>
                <div class="v2-pq-comment-attach">
                  <textarea class="v2-pq-comment-input" name="co2751887" placeholder="Comments"></textarea>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Section 2: Collapsed initially -->
        <div class="v2-pq-section-wrap" data-section-idx="2">
          <div class="v2-pq-section-bar v2-pq-collapsed">
            <span class="v2-pq-section-name">Customer Information</span>
          </div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2752225" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Company Name and Address</div>
                <div class="v2-pq-answer-area">
                  <textarea name="qt2752225" id="v2pqqt2752225"></textarea>
                </div>
              </div>
            </div>
            <div class="v2-pq-question" data-qid="2752250" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">IEC Code</div>
                <div class="v2-pq-answer-area">
                  <input type="text" name="qt2752250" id="v2pqqt2752250" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Section 3: Expanded with query dropdown & attachment -->
        <div class="v2-pq-section-wrap" data-section-idx="3">
          <div class="v2-pq-section-bar">
            <span class="v2-pq-section-name">Transaction Details</span>
          </div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2752354" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Currency</div>
                <div class="v2-pq-answer-area">
                  <input type="hidden" name="qt2752354" id="v2pqqt2752354" value="" />
                  <div class="v2-pq-query-wrap" data-qid="2752354" data-input-name="qt2752354">
                    <div class="v2-pq-query-field"><span class="v2-pq-query-text">Select from list</span></div>
                    <div class="v2-pq-query-dropdown" style="display:none;">
                      <input type="text" class="v2-pq-query-search" placeholder="Search..." />
                      <div class="v2-pq-query-options" id="v2pqQueryOpts2752354">
                        <div class="v2-pq-query-option" data-value="USD">USD</div>
                        <div class="v2-pq-query-option" data-value="EUR">EUR</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="v2-pq-question" data-qid="2752362" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-info-icon" data-instructions="<div>Details of Bank Guarantee</div>"></div>
                <div class="v2-pq-q-text">Details of Bank Guarantee (Please attach advance FBG copy if any)</div>
                <div class="v2-pq-answer-area">
                  <input type="text" name="qt2752362" id="v2pqqt2752362" />
                </div>
                <div class="v2-pq-attach-section">
                  <input type="file" id="v2pqFileInput2752362" class="v2-pq-file-input" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Section 6: Expanded date input -->
        <div class="v2-pq-section-wrap" data-section-idx="6">
          <div class="v2-pq-section-bar">
            <span class="v2-pq-section-name">Shipment Details</span>
          </div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2752392" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Expected Date of Despatch</div>
                <div class="v2-pq-answer-area">
                  <input type="text" class="v2-pq-text-input v2-pq-date-input" name="qt2752392" id="v2pqqt2752392" readonly="readonly" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  </div>
</body>
</html>
`;

describe('Wooqer v2 (.v2-pq-*) Real DOM Compatibility', () => {
  it('detects v2 sections, collapsed state, query dropdowns, date inputs, comments, and attachments', () => {
    const dom = new JSDOM(REAL_WOOQER_V2_SNIPPET, { url: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do' });
    const doc = dom.window.document;

    const result = FieldDetector.detectForm(doc, { url: doc.location.href });
    expect(result.adapterName).toBe('wooqer');
    expect(result.formName).toBe('Import of Goods Application');
    expect(result.sections).toHaveLength(4);
    expect(result.sections.find((s) => s.title === 'Customer Information').expanded).toBe(false);
    expect(result.sections.find((s) => s.title === 'Application Type').expanded).toBe(true);

    const byLabel = (partial) => result.fields.find((f) => f.label.includes(partial));

    // Top contact fields
    expect(byLabel('Email').type).toBe('text');
    expect(byLabel('Email').sectionName).toBe('Customer Contact');
    expect(byLabel('Phone').type).toBe('tel');

    // Radio group labeled from .v2-pq-q-text
    const paymentRadio = byLabel('Type of Import Payment');
    expect(paymentRadio.type).toBe('radio');
    expect(paymentRadio.required).toBe(true);
    expect(paymentRadio.options.map((o) => o.text)).toEqual([
      'Advance Import Payment',
      'Direct Import Payment with BOE'
    ]);

    // Comments box should not hijack the main question and should be typed as comment
    const commentField = byLabel('Comments (Type of Import Payment)');
    expect(commentField).toBeDefined();
    expect(commentField.inputType).toBe('comment');

    // Collapsed Section 2 fields are hidden until expanded
    expect(byLabel('IEC Code')).toBeUndefined();

    // Query dropdown
    const currencyField = byLabel('Currency');
    expect(currencyField.type).toBe('custom-dropdown');
    expect(currencyField.safety).toBe('confirm_required');
    expect(currencyField.options.map((o) => o.value)).toEqual(['USD', 'EUR']);

    // Attachment excluded
    const attachment = byLabel('Attachment: Details of Bank Guarantee');
    expect(attachment.type).toBe('file');
    expect(attachment.safety).toBe('excluded');
    expect(attachment.supported).toBe(false);

    // Date input classified as date even though tag input[type="text"]
    expect(byLabel('Expected Date of Despatch').type).toBe('date');
  });

  it('re-scans when a .v2-pq-section-bar loses .v2-pq-collapsed and fills approved v2 controls', async () => {
    const dom = new JSDOM(REAL_WOOQER_V2_SNIPPET, { url: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do' });
    const doc = dom.window.document;

    let rescanned = false;
    const observer = WooqerAdapter.observe(
      doc,
      () => {
        rescanned = true;
      },
      { debounceMs: 15 }
    );

    // Expand Section 2
    const sec2Bar = doc.querySelector('[data-section-idx="2"] .v2-pq-section-bar');
    sec2Bar.classList.remove('v2-pq-collapsed');

    await new Promise((resolve) => setTimeout(resolve, 45));
    observer.disconnect();
    expect(rescanned).toBe(true);

    const detection = FieldDetector.detectForm(doc, { url: doc.location.href });
    const iecField = detection.fields.find((f) => f.label === 'IEC Code');
    const companyField = detection.fields.find((f) => f.label === 'Company Name and Address');
    const currencyField = detection.fields.find((f) => f.label === 'Currency');
    const emailField = detection.fields.find((f) => f.label === 'Email');

    expect(iecField).toBeDefined();
    expect(iecField.safety).toBe('confirm_required');

    const matches = Matcher.matchAllFields(detection.fields, {
      email: 'ops@example.test',
      companyName: 'Acme Exports Ltd, Mumbai',
      iecCode: '0399001234',
      currency: 'USD'
    });

    const emailMatch = matches.find((m) => m.fieldId === emailField.id);
    const iecMatch = matches.find((m) => m.fieldId === iecField.id);
    const currencyMatch = matches.find((m) => m.fieldId === currencyField.id);

    expect(emailMatch.suggestedValue).toBe('ops@example.test');
    expect(emailMatch.preApproved).toBe(true);
    expect(iecMatch.suggestedValue).toBe('0399001234');
    expect(iecMatch.preApproved).toBe(false); // Confirm required!
    expect(currencyMatch.suggestedValue).toBe('USD');

    // Simulate explicit user approval on all matched items
    const fillRes = AutofillEngine.applyApprovedAutofill(detection.fields, [
      { fieldId: emailField.id, value: emailMatch.suggestedValue, approved: true },
      { fieldId: companyField.id, value: 'Acme Exports Ltd, Mumbai', approved: true },
      { fieldId: iecField.id, value: iecMatch.suggestedValue, approved: true },
      { fieldId: currencyField.id, value: currencyMatch.suggestedValue, approved: true }
    ]);

    expect(fillRes.filledCount).toBe(4);
    expect(doc.getElementById('memail').value).toBe('ops@example.test');
    expect(doc.getElementById('v2pqqt2752225').value).toBe('Acme Exports Ltd, Mumbai');
    expect(doc.getElementById('v2pqqt2752250').value).toBe('0399001234');
    expect(doc.getElementById('v2pqqt2752354').value).toBe('USD');
    expect(doc.querySelector('.v2-pq-query-text').textContent).toBe('USD');
  });

  it('distinguishes Correspondent SWIFT Code from SWIFT Code; 11.1 Criteria for Esign only picks the method (needs approval)', () => {
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body><div id="v2PqContainer"><form id="v2PqReportForm">
        <div class="v2-pq-section-wrap" data-section-idx="4">
          <div class="v2-pq-section-bar"><span class="v2-pq-section-name">Beneficiary/Bank Details</span></div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2752369" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">SWIFT Code</div>
                <div class="v2-pq-answer-area"><input type="text" name="qt2752369" id="qt_swift" /></div>
              </div>
            </div>
            <div class="v2-pq-question" data-qid="2879979" data-mandatory="false">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Correspondent / Intermediary Swift Code</div>
                <div class="v2-pq-answer-area"><input type="text" name="qt2879979" id="qt_corr_swift" /></div>
              </div>
            </div>
          </div>
        </div>
        <div class="v2-pq-section-wrap" data-section-idx="11">
          <div class="v2-pq-section-bar"><span class="v2-pq-section-name">Account Constitution and e-Signature</span></div>
          <div class="v2-pq-section-content">
            <div class="v2-pq-question" data-qid="2900001" data-mandatory="true">
              <div class="v2-pq-question-inner">
                <div class="v2-pq-q-text">Criteria for Esign</div>
                <div class="v2-pq-answer-area">
                  <label class="v2-pq-answer-card"><input type="radio" name="qt2900001" value="1" /><span class="v2-pq-answer-text">Authorised Signatory (To be signed through Aadhar linked mobile)</span></label>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form></div></body></html>`,
      { url: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do' }
    );

    const doc = dom.window.document;
    const detection = FieldDetector.detectForm(doc, { url: doc.location.href });
    const matches = Matcher.matchAllFields(detection.fields, {
      swiftCode: 'DEUTDEFFXXX',
      correspondentSwiftCode: 'CHASUS33XXX'
    });

    const swiftField = detection.fields.find((f) => f.label === 'SWIFT Code');
    const corrSwiftField = detection.fields.find((f) => f.label === 'Correspondent / Intermediary Swift Code');
    const esignField = detection.fields.find((f) => f.label === 'Criteria for Esign');

    expect(matches.find((m) => m.fieldId === swiftField.id).suggestedValue).toBe('DEUTDEFFXXX');
    expect(matches.find((m) => m.fieldId === corrSwiftField.id).suggestedValue).toBe('CHASUS33XXX');
    expect(esignField.safety).toBe('confirm_required');
    expect(matches.find((m) => m.fieldId === esignField.id).preApproved).toBe(false);
  });

  it('detects all fields inside collapsed sections when includeHidden is true without expanding accordions', () => {
    const dom = new JSDOM(REAL_WOOQER_V2_SNIPPET, { url: 'https://hdfcbankvl.wooqer.com/tpub/oelpr.do' });
    const doc = dom.window.document;

    const detection = FieldDetector.detectForm(doc, { url: doc.location.href, includeHidden: true });
    // Section 2 is collapsed, yet its fields are inventoried without removing .v2-pq-collapsed
    expect(doc.querySelector('[data-section-idx="2"] .v2-pq-section-bar').classList.contains('v2-pq-collapsed')).toBe(true);
    expect(detection.fields.some((f) => f.label === 'IEC Code')).toBe(true);
    expect(detection.fields.some((f) => f.label === 'Company Name and Address')).toBe(true);

    // Readable text is suggested for numeric-valued Wooqer radio buttons & custom Comments matches when explicitly saved
    const matches = Matcher.matchAllFields(detection.fields, {
      customFields: [
        { id: 'cf_1', label: 'Type of Import Payment', value: 'Advance Import Payment' },
        { id: 'cf_2', label: 'Comments', value: 'Hello' }
      ]
    });
    const radioField = detection.fields.find((f) => f.label === 'Type of Import Payment');
    const commentField = detection.fields.find((f) => f.label === 'Comments (Type of Import Payment)');
    expect(matches.find((m) => m.fieldId === radioField.id).suggestedValue).toBe('Advance Import Payment');
    expect(matches.find((m) => m.fieldId === commentField.id).suggestedValue).toBe('Hello');

    // Composite Name + Address combines companyName and addressLine1 cleanly
    const combinedMatches = Matcher.matchAllFields(detection.fields, {
      companyName: 'Kiddogh Imports',
      addressLine1: '10 MG Road',
      city: 'Mumbai'
    });
    const compAddrField = detection.fields.find((f) => f.label === 'Company Name and Address');
    expect(combinedMatches.find((m) => m.fieldId === compAddrField.id).suggestedValue).toBe(
      'Kiddogh Imports, 10 MG Road, Mumbai'
    );
  });
});

