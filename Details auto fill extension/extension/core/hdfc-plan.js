(function (root, factory) {
  const plan = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = plan;
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.HdfcPlan = plan;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /**
   * The HDFC "Import data Collection" form (Advance Import Payment), as KidDough fills it for the
   * 1st request letter (advance) and the 2nd request letter (balance).
   *
   * Only these questions are filled or shown; every other question on the form is left alone.
   * value: a fixed answer. from: where the answer comes from:
   *   'profile' – the saved SmartFill profile (the usual profile match)
   *   'order'   – the request letter's own numbers from the reorder desk (key in the order)
   *   'person'  – the proprietor's name / mobile / email from the profile
   * letter: 2 = only on the 2nd letter (7.5 Part Payment = Yes opens 7.6 to 7.8).
   * byHand: left for her on the form (dates take only the form's own date picker).
   */
  const CHARGES_ACCOUNT = '50200078579776';
  const PROFORMA_DOC =
    'Proforma Invoice (accepted)/Commercial Invoice/Purchase order raised by us duly accepted by the Foreign Party (in case of advance import payment)';

  const QUESTIONS = [
    // 1 Application Type
    { no: '1.1', is: 'type of import payment', value: 'Advance Import Payment' },
    { no: '1.2', is: 'underlying import', value: 'Goods' },
    { no: '1.3', is: 'type of goods', value: 'Raw Material' },
    // 2 Customer Information
    { no: '2.1', is: 'company name and address', from: 'profile' },
    { no: '2.2', is: 'iec code', from: 'profile' },
    { no: '2.3', is: 'trade desk name', from: 'profile' },
    // 3 Transaction Details
    { no: '3.1', starts: 'account selection', value: 'INR Account' },
    { no: '3.2', is: 'currency', value: 'USD' },
    { no: '3.3', starts: 'total amount to be remitted', has: 'figures', from: 'order', key: 'remit' },
    { no: '3.4', starts: 'total amount to be remitted', has: 'words', from: 'order', key: 'remitWords' },
    { no: '3.7', is: 'account to be debited inr a/c', value: CHARGES_ACCOUNT },             // shows once 3.1 = INR Account; the same account
    { no: '3.9', starts: 'account to be debited for charges', value: CHARGES_ACCOUNT },
    { no: '3.10', starts: 'details of bank guarantee', value: 'NA' },
    { no: '3.1.1', starts: 'please tick documents to be attached', value: 'Proforma Invoice' },   // always, on both letters
    // 4 Beneficiary/Bank Details (4.6 to 4.8 stay blank)
    { no: '4.1', is: 'beneficiary name and address', from: 'profile' },
    { no: '4.2', is: 'beneficiary country', from: 'profile' },
    { no: '4.3', starts: 'beneficiary account number', from: 'profile' },
    { no: '4.4', starts: 'beneficiary bank name', from: 'profile' },
    { no: '4.5', is: 'swift code', from: 'profile' },
    // 5 Foreign bank Charges
    { no: '5.1', is: 'foreign bank charges', value: 'Full Value (For USD, GBP & Euro only)' },
    // 6 Shipment Details
    { no: '6.1', starts: 'expected date of despatch', byHand: 'despatch' },
    { no: '6.2', starts: 'name of the shipping company', value: 'Yet to be decided' },
    { no: '6.3', is: 'port of dispatch', value: 'Any port in China' },
    { no: '6.4', is: 'destination port', value: 'Any port in India' },
    // 7 Invoice Details
    { no: '7.1', starts: 'invoice number', from: 'order', key: 'pi' },
    { no: '7.2', is: 'invoice date', byHand: 'piDate' },
    { no: '7.3', is: 'currency of invoice', value: 'USD' },
    { no: '7.4', is: 'amount', from: 'order', key: 'piAmount' },
    { no: '7.5', is: 'part payment done earlier', from: 'order', key: 'partPayment' },
    { no: '7.7', is: 'currency of remittance', value: 'USD', letter: 2 },
    { no: '7.8', is: 'amount of remittance', from: 'order', key: 'advance', letter: 2 },
    { no: '7.9', starts: 'special ref to be mentioned in swift', from: 'order', key: 'pi' },
    // 8 Detail of Goods and HSN Code
    { no: '8.1', is: 'hsn code', from: 'order', key: 'hsn' },
    { no: '8.2', is: 'goods description', value: 'Baby Products' },
    { no: '8.3', is: 'country of origin', value: 'China' },
    // 9 Exchange Rate Details
    { no: '9.1', starts: 'exchange rate to be applied', value: 'Bank Rate (Rates to be covered by Bank)' },
    // 10 Declaration
    { no: '10.1', has: 'we shall make physical import within 6 months', value: 'Yes' },
    { no: '10.2', has: 'for eefc/dda/rfc account', value: 'YES' },
    { no: '10.3', starts: 'the goods imported by us is free/restricted', value: 'Not covered under prohibited or restricted list and are freely importable as per relevant para and Chapters of the extant Foreign Trade Policy and amendments there to' },
    { no: '10.4', starts: 'special foreign currency a/c declaration', value: 'We do not hold any SPFC account with any bank' },
    { no: '10.6', starts: 'we undertake that documentary evidence of import', value: 'YES' },
    // 11 Account Constitution and e-Signature (11.2 to 11.5 show once 11.1 is picked; nothing is signed)
    { no: '11.1', is: 'criteria for esign', value: 'Authorised Signatory (To be signed through Aadhar linked mobile)' },
    { no: '11.2', is: 'constitution of account', value: 'Proprietorship' },
    { no: '11.3', starts: 'name of the proprietor', from: 'person', key: 'name' },
    { no: '11.4', starts: 'mobile number of the proprietor', from: 'person', key: 'mobile' },
    { no: '11.5', starts: 'email id of proprietor', from: 'person', key: 'email' },
    // 12 HDFC Bank Privacy Policy
    { no: '12.1', starts: 'hdfc bank ltd privacy policy', value: 'I have read and understood the BANKs privacy policy' }
  ];

  function norm(s) {
    return String(s || '').replace(/[\*⁎]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function fits(q, label) {
    const l = norm(label);
    if (!l || /^(comments?|attachment)\b/.test(l)) return false;
    if (q.is && l !== q.is) return false;
    if (q.starts && !l.startsWith(q.starts)) return false;
    if (q.has && !l.includes(q.has)) return false;
    return true;
  }

  /** The question a detected field is, or null when the form's question is not one KidDough fills. */
  function questionFor(field, letter) {
    if (!field || field.type === 'file') return null;
    const q = QUESTIONS.find((x) => fits(x, field.label));
    if (!q) return null;
    if (q.letter && letter && q.letter !== letter) return null;
    return q;
  }

  /** Is this page the HDFC import form? (Most of its section names are there.) */
  function isHdfcImportForm(detection) {
    const known = (detection && detection.sections ? detection.sections : []).filter((s) => s.isKnownHdfcSection).length;
    return known >= 5;
  }

  /** The proprietor (11.3 to 11.5): the profile's Account Manager custom fields, else its applicant / mobile / email. */
  function person(profile) {
    const p = profile || {};
    const cfs = Array.isArray(p.customFields) ? p.customFields : [];
    const cf = (word) => {
      const hit = cfs.find((c) => c && /account\s*manager|proprietor/i.test(c.label || '') && new RegExp(word, 'i').test(c.label || '') &&
        String(c.value || '').trim());
      return hit ? String(hit.value).trim() : '';
    };
    return {
      name: cf('name') || String(p.applicantName || p.contactPerson || '').trim(),
      mobile: cf('mobile') || String(p.mobile || p.phone || '').trim(),
      email: cf('email') || String(p.email || '').trim()
    };
  }

  /** What to put in this question: a fixed answer, the order's number, or '' (then the profile match is used). */
  function answerFor(q, order, profile) {
    if (q.value != null) return q.value;
    if (q.from === 'order') return String((order || {})[q.key] || '').trim();
    if (q.from === 'person') return person(profile)[q.key] || '';
    return '';
  }

  return { QUESTIONS, CHARGES_ACCOUNT, PROFORMA_DOC, questionFor, isHdfcImportForm, answerFor, person, norm };
});
