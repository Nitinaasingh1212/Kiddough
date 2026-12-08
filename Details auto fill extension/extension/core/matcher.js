(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const domUtils =
    typeof module !== 'undefined' && module.exports
      ? require('./dom-utils.js')
      : root.SmartFill && root.SmartFill.DomUtils;
  const api = factory(constants, domUtils);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.Matcher = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Constants, DomUtils) {
  'use strict';

  const { CONFIDENCE, SAFETY, FIELD_TYPES } = Constants;

  /**
   * Deterministic field matching rules with contextual section weighting.
   */
  const PROFILE_RULES = [
    {
      profileKey: 'applicationType',
      autocomplete: [],
      phrases: ['application type', 'type of application', 'type of import payment', 'import type', 'remittance type'],
      tokens: ['application', 'type', 'import', 'payment'],
      sectionBoost: ['application type']
    },
    {
      profileKey: 'underlyingImport',
      autocomplete: [],
      phrases: ['underlying import'],
      tokens: ['underlying', 'import'],
      sectionBoost: ['application type']
    },
    {
      profileKey: 'typeOfGoods',
      autocomplete: [],
      phrases: ['type of goods'],
      tokens: ['type', 'goods'],
      sectionBoost: ['application type']
    },
    {
      profileKey: 'tradeDeskName',
      autocomplete: [],
      phrases: ['trade desk name', 'trade desk'],
      tokens: ['trade', 'desk'],
      sectionBoost: ['customer information']
    },
    {
      profileKey: 'customerId',
      autocomplete: [],
      phrases: ['customer id', 'cif', 'cif number', 'customer number', 'cust id'],
      tokens: ['customer', 'cif', 'cust'],
      sectionBoost: ['customer information']
    },
    {
      profileKey: 'companyName',
      autocomplete: ['organization'],
      phrases: ['company name and address', 'company name', 'organization', 'firm name', 'importer name', 'business name', 'entity name'],
      tokens: ['company', 'organization', 'importer', 'entity', 'firm'],
      sectionBoost: ['customer information']
    },
    {
      profileKey: 'applicantName',
      autocomplete: ['name'],
      phrases: ['applicant name', 'full name', 'customer name', 'contact name'],
      tokens: ['applicant', 'customer', 'name'],
      sectionBoost: ['customer information'],
      sectionPenalty: ['beneficiary', 'bank', 'account constitution', 'e-signature']
    },
    {
      profileKey: 'contactPerson',
      autocomplete: [],
      phrases: ['contact person', 'authorized person', 'representative name'],
      tokens: ['contact', 'person', 'representative'],
      sectionBoost: ['customer information'],
      sectionPenalty: ['account constitution', 'e-signature']
    },
    {
      profileKey: 'email',
      autocomplete: ['email'],
      phrases: ['email', 'email address', 'e mail', 'official email', 'contact email'],
      tokens: ['email', 'mail'],
      inputTypes: ['email'],
      sectionPenalty: ['account constitution', 'e-signature']
    },
    {
      profileKey: 'mobile',
      autocomplete: ['tel'],
      phrases: ['mobile', 'mobile number', 'cell phone', 'whatsapp number'],
      tokens: ['mobile', 'cell'],
      inputTypes: ['tel'],
      sectionPenalty: ['account constitution', 'e-signature']
    },
    {
      profileKey: 'phone',
      autocomplete: ['tel', 'tel-national'],
      phrases: ['phone', 'phone number', 'telephone', 'contact number', 'landline'],
      tokens: ['phone', 'telephone', 'contact', 'tel'],
      inputTypes: ['tel'],
      sectionPenalty: ['account constitution', 'e-signature']
    },
    {
      profileKey: 'addressLine1',
      autocomplete: ['street-address', 'address-line1'],
      phrases: ['customer address', 'registered address', 'company address', 'applicant address', 'address line 1', 'street address', 'address'],
      tokens: ['address', 'street', 'registered'],
      sectionBoost: ['customer information'],
      sectionPenalty: ['beneficiary', 'bank']
    },
    {
      profileKey: 'city',
      autocomplete: ['address-level2'],
      phrases: ['city', 'town'],
      tokens: ['city', 'town'],
      sectionPenalty: ['beneficiary', 'bank']
    },
    {
      profileKey: 'state',
      autocomplete: ['address-level1'],
      phrases: ['state', 'province', 'region'],
      tokens: ['state', 'province'],
      sectionPenalty: ['beneficiary', 'bank']
    },
    {
      profileKey: 'postalCode',
      autocomplete: ['postal-code'],
      phrases: ['postal code', 'pin code', 'pincode', 'zip code', 'zip'],
      tokens: ['postal', 'pincode', 'zip']
    },
    {
      profileKey: 'country',
      autocomplete: ['country', 'country-name'],
      phrases: ['applicant country', 'customer country', 'country'],
      tokens: ['country'],
      sectionBoost: ['customer information'],
      sectionPenalty: ['beneficiary', 'shipment', 'origin']
    },
    {
      profileKey: 'panNumber',
      autocomplete: [],
      phrases: ['pan', 'pan number', 'permanent account number'],
      tokens: ['pan']
    },
    {
      profileKey: 'gstin',
      autocomplete: [],
      phrases: ['gstin', 'gst number', 'gst no'],
      tokens: ['gstin', 'gst']
    },
    {
      profileKey: 'iecCode',
      autocomplete: [],
      phrases: ['iec', 'iec code', 'iec number', 'importer exporter code'],
      tokens: ['iec', 'importer', 'exporter'],
      sectionBoost: ['customer information', 'transaction details']
    },
    {
      profileKey: 'adCode',
      autocomplete: [],
      phrases: ['ad code', 'authorized dealer code'],
      tokens: ['ad', 'dealer']
    },
    {
      profileKey: 'accountNumber',
      autocomplete: [],
      phrases: ['account to be debited inr a/c', 'account to be debited', 'debit account', 'account number', 'account no', 'hdfc account'],
      tokens: ['account', 'debit', 'debited'],
      sectionBoost: ['customer information', 'transaction details', 'account constitution'],
      sectionPenalty: ['beneficiary']
    },
    {
      profileKey: 'accountType',
      autocomplete: [],
      phrases: ['account selection - debit', 'account selection', 'account type', 'type of account'],
      tokens: ['account', 'selection', 'type']
    },
    {
      profileKey: 'accountConstitution',
      autocomplete: [],
      phrases: ['constitution of account', 'account constitution', 'constitution', 'entity constitution', 'constitution type'],
      tokens: ['constitution', 'account', 'proprietorship', 'partnership', 'company'],
      sectionBoost: ['account constitution']
    },
    {
      profileKey: 'purposeCode',
      autocomplete: [],
      phrases: ['purpose code', 'rbi purpose code', 'purpose of remittance'],
      tokens: ['purpose', 'rbi'],
      sectionBoost: ['transaction details']
    },
    {
      profileKey: 'currency',
      autocomplete: [],
      phrases: ['currency of invoice', 'currency of remittance', 'currency', 'remittance currency', 'invoice currency', 'transaction currency', 'ccy'],
      tokens: ['currency', 'ccy'],
      sectionBoost: ['transaction details', 'invoice details']
    },
    {
      profileKey: 'remittanceAmountWords',
      autocomplete: [],
      phrases: ['total amount to be remitted (in words)', 'amount in words'],
      tokens: ['remitted', 'amount', 'words'],
      sectionBoost: ['transaction details']
    },
    {
      profileKey: 'remittanceAmount',
      autocomplete: [],
      phrases: ['total amount to be remitted ( in figures )', 'total amount to be remitted', 'amount of remittance', 'remittance amount', 'transaction amount', 'amount to be remitted', 'remit amount'],
      tokens: ['remittance', 'remitted', 'remit', 'amount'],
      sectionBoost: ['transaction details'],
      sectionPenalty: ['invoice details']
    },
    {
      profileKey: 'beneficiaryName',
      autocomplete: [],
      phrases: ['beneficiary name and address', 'beneficiary name', 'payee name', 'supplier name', 'exporter name'],
      tokens: ['beneficiary', 'payee', 'supplier'],
      sectionBoost: ['beneficiary']
    },
    {
      profileKey: 'beneficiaryAddress',
      autocomplete: [],
      phrases: ['beneficiary address', 'payee address', 'supplier address'],
      tokens: ['beneficiary', 'address'],
      sectionBoost: ['beneficiary']
    },
    {
      profileKey: 'beneficiaryCountry',
      autocomplete: [],
      phrases: ['beneficiary country', 'payee country'],
      tokens: ['beneficiary', 'country'],
      sectionBoost: ['beneficiary']
    },
    {
      profileKey: 'beneficiaryAccountNumber',
      autocomplete: [],
      phrases: ['beneficiary account number/iban', 'beneficiary account', 'beneficiary account number', 'iban', 'payee account'],
      tokens: ['beneficiary', 'iban', 'account'],
      sectionBoost: ['beneficiary']
    },
    {
      profileKey: 'beneficiaryBankName',
      autocomplete: [],
      phrases: ['beneficiary bank name and address', 'beneficiary bank', 'beneficiary bank name', 'bank name', 'remittee bank'],
      tokens: ['bank', 'beneficiary'],
      sectionBoost: ['beneficiary', 'bank']
    },
    {
      profileKey: 'beneficiaryBankAddress',
      autocomplete: [],
      phrases: ['beneficiary bank address', 'bank address', 'branch address'],
      tokens: ['bank', 'address', 'branch'],
      sectionBoost: ['beneficiary', 'bank']
    },
    {
      profileKey: 'correspondentSwiftCode',
      autocomplete: [],
      phrases: ['correspondent / intermediary swift code', 'correspondent swift code', 'intermediary swift code'],
      tokens: ['correspondent', 'intermediary', 'swift'],
      sectionBoost: ['beneficiary', 'bank']
    },
    {
      profileKey: 'swiftCode',
      autocomplete: [],
      phrases: ['swift code', 'swift', 'bic', 'bic code', 'swift bic'],
      tokens: ['swift', 'bic'],
      sectionBoost: ['beneficiary', 'bank']
    },
    {
      profileKey: 'abaRoutingCode',
      autocomplete: [],
      phrases: ['aba/routing/sort code', 'aba code', 'routing code', 'sort code'],
      tokens: ['aba', 'routing', 'sort'],
      sectionBoost: ['beneficiary', 'bank']
    },
    {
      profileKey: 'correspondentBankName',
      autocomplete: [],
      phrases: ['correspondent / intermediary bank name, address', 'correspondent bank', 'intermediary bank'],
      tokens: ['correspondent', 'intermediary', 'bank']
    },
    {
      profileKey: 'foreignBankCharges',
      autocomplete: [],
      phrases: ['foreign bank charges', 'charge code', 'charges borne by', 'our ben sha'],
      tokens: ['foreign', 'charges', 'borne'],
      sectionBoost: ['foreign bank charges']
    },
    {
      profileKey: 'shippingCompany',
      autocomplete: [],
      phrases: ['name of the shipping company / airlines', 'shipping company', 'airlines', 'carrier name'],
      tokens: ['shipping', 'company', 'airlines'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'portOfLoading',
      autocomplete: [],
      phrases: ['port of dispatch', 'port of loading', 'loading port', 'pol'],
      tokens: ['dispatch', 'loading', 'port', 'pol'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'portOfDischarge',
      autocomplete: [],
      phrases: ['destination port', 'port of discharge', 'discharge port', 'pod'],
      tokens: ['destination', 'discharge', 'port', 'pod'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'countryOfOrigin',
      autocomplete: [],
      phrases: ['country of origin', 'origin country'],
      tokens: ['origin', 'country'],
      sectionBoost: ['shipment', 'goods']
    },
    {
      profileKey: 'modeOfShipment',
      autocomplete: [],
      phrases: ['type of shipment', 'mode of shipment', 'shipment mode', 'transport mode'],
      tokens: ['type', 'mode', 'shipment', 'transport'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'transportDocNumber',
      autocomplete: [],
      phrases: ['bill of lading', 'awb number', 'airway bill', 'bl number', 'transport document'],
      tokens: ['lading', 'awb', 'airway', 'transport'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'shipmentDate',
      autocomplete: [],
      phrases: ['shipment date', 'date of shipment', 'dispatch date'],
      tokens: ['shipment', 'date'],
      sectionBoost: ['shipment']
    },
    {
      profileKey: 'invoiceNumber',
      autocomplete: [],
      phrases: ['invoice number', 'invoice no', 'commercial invoice'],
      tokens: ['invoice', 'number', 'no'],
      sectionBoost: ['invoice']
    },
    {
      profileKey: 'invoiceDate',
      autocomplete: [],
      phrases: ['invoice date', 'date of invoice'],
      tokens: ['invoice', 'date'],
      sectionBoost: ['invoice']
    },
    {
      profileKey: 'invoiceAmount',
      autocomplete: [],
      phrases: ['invoice amount', 'invoice value', 'total invoice'],
      tokens: ['invoice', 'amount', 'value'],
      sectionBoost: ['invoice']
    },
    {
      profileKey: 'incoterms',
      autocomplete: [],
      phrases: ['incoterms', 'delivery terms', 'trade terms'],
      tokens: ['incoterms', 'fob', 'cif', 'exw'],
      sectionBoost: ['invoice', 'shipment']
    },
    {
      profileKey: 'goodsDescription',
      autocomplete: [],
      phrases: ['description of goods', 'goods description', 'item description', 'detail of goods', 'commodity description'],
      tokens: ['goods', 'commodity', 'description'],
      sectionBoost: ['goods', 'hsn']
    },
    {
      profileKey: 'hsnCode',
      autocomplete: [],
      phrases: ['hsn', 'hsn code', 'hs code', 'tariff code'],
      tokens: ['hsn', 'hs', 'tariff'],
      sectionBoost: ['goods', 'hsn']
    },
    {
      profileKey: 'quantity',
      autocomplete: [],
      phrases: ['quantity', 'qty', 'units'],
      tokens: ['quantity', 'qty'],
      sectionBoost: ['goods', 'hsn']
    },
    {
      profileKey: 'unit',
      autocomplete: [],
      phrases: ['unit', 'uom', 'unit of measurement'],
      tokens: ['unit', 'uom'],
      sectionBoost: ['goods', 'hsn']
    },
    {
      profileKey: 'exchangeRate',
      autocomplete: [],
      phrases: ['exchange rate', 'fx rate', 'booking rate', 'applicable rate'],
      tokens: ['exchange', 'rate', 'fx'],
      sectionBoost: ['exchange rate']
    },
    {
      profileKey: 'forwardContractNumber',
      autocomplete: [],
      phrases: ['forward contract', 'contract number', 'deal reference'],
      tokens: ['forward', 'contract', 'deal'],
      sectionBoost: ['exchange rate']
    }
  ];

  const STOP_WORDS = new Set([
    'of', 'the', 'in', 'to', 'for', 'and', 'or', 'by', 'is', 'be', 'are', 'with', 'from', 'a', 'an', 'on', 'at', 'as', 'pls', 'please'
  ]);

  function tokenize(text) {
    return DomUtils.normalizeForMatch(String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '))
      .split(/[^a-z0-9]+/)
      .filter((t) => t && !STOP_WORDS.has(t));
  }

  function scoreRuleAgainstField(rule, field) {
    const labelText = DomUtils.normalizeForMatch(String(field.label || '').replace(/[_-]+/g, ' '));
    const attrText = DomUtils.normalizeForMatch(
      [field.name, field.domId, field.placeholder, field.ariaLabel]
        .filter(Boolean)
        .join(' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
    );
    const descText = DomUtils.normalizeForMatch(field.description || '');
    const combinedText = `${labelText} ${attrText} ${descText}`.trim();
    const sectionText = DomUtils.normalizeForMatch(field.sectionName || '');
    const combinedTokens = new Set(tokenize(combinedText));

    let score = 0;

    // 1. Autocomplete exact match
    if (field.autocomplete && rule.autocomplete.includes(DomUtils.normalizeForMatch(field.autocomplete))) {
      score = Math.max(score, 0.94);
    }

    // 2. Exact phrase match in label vs attributes
    for (const phrase of rule.phrases) {
      if (labelText === phrase) {
        score = Math.max(score, 0.95);
      } else if (labelText.includes(phrase)) {
        score = Math.max(score, 0.86);
      } else if (attrText.includes(phrase)) {
        score = Math.max(score, 0.82);
      } else if (descText.includes(phrase)) {
        score = Math.max(score, 0.65);
      }
    }

    // 3. Token overlap fallback
    if (score < 0.8 && rule.tokens.length > 0) {
      const hits = rule.tokens.filter((t) => combinedTokens.has(t)).length;
      if (hits > 0) {
        const ratio = hits / rule.tokens.length;
        const tokenScore = 0.35 + ratio * 0.42;
        score = Math.max(score, tokenScore);
      }
    }

    // 4. Input type confirmation bonus
    if (score > 0 && rule.inputTypes && rule.inputTypes.includes(field.type)) {
      score += 0.05;
    }

    // 5. Section context boost / penalty for disambiguation
    if (score > 0 && rule.sectionBoost) {
      if (rule.sectionBoost.some((sec) => sectionText.includes(sec))) {
        score += 0.08;
      }
    }
    if (score > 0 && rule.sectionPenalty) {
      if (rule.sectionPenalty.some((sec) => sectionText.includes(sec))) {
        score -= 0.28;
      }
    }

    return Math.max(0, Math.min(1, Number(score.toFixed(2))));
  }

  function isLegalOrDecisionField(field) {
    // A choice (radio / checkbox) is judged with its help text too. A plain text box only by its own label and section:
    // HDFC's "Invoice Number" help text mentions "a declaration to be provided" for old invoices, which made it a false hit.
    const isChoice = field.type === FIELD_TYPES.RADIO || field.type === FIELD_TYPES.CHECKBOX;
    const text = DomUtils.normalizeForMatch(`${field.label} ${field.sectionName} ${isChoice ? field.description : ''}`);
    return /\b(declaration|undertaking|privacy\s*policy|i\s*hereby\s*declare|we\s*hereby\s*declare|consent|agree)\b/.test(text);
  }

  /**
   * Matches a single detected field against the user's saved profile.
   */
  function matchField(field, profile) {
    const safeProfile = profile || {};

    if (!field.supported || field.safety === SAFETY.EXCLUDED) {
      return {
        fieldId: field.id,
        profileKey: null,
        suggestedValue: null,
        confidence: CONFIDENCE.LOW,
        score: 0,
        requiresReview: false,
        preApproved: false,
        ambiguous: false,
        reason: field.safetyReason || 'Excluded for security'
      };
    }

    if (field.inputType === 'comment') {
      const hasCustomComment =
        Array.isArray(safeProfile.customFields) &&
        safeProfile.customFields.some(
          (cf) => cf && cf.label && /^comments?$/i.test(cf.label.trim()) && String(cf.value || '').trim() !== ''
        );
      if (!hasCustomComment) {
        return {
          fieldId: field.id,
          profileKey: null,
          suggestedValue: null,
          confidence: CONFIDENCE.LOW,
          score: 0,
          requiresReview: false,
          preApproved: false,
          ambiguous: false,
          reason: 'Optional per-question comment box left for manual entry'
        };
      }
    }

    // Never infer financial decisions or legal declarations
    if (isLegalOrDecisionField(field)) {
      return {
        fieldId: field.id,
        profileKey: null,
        suggestedValue: null,
        confidence: CONFIDENCE.LOW,
        score: 0,
        requiresReview: true,
        preApproved: false,
        ambiguous: false,
        reason: 'Legal declarations and policy decisions are never inferred automatically'
      };
    }

    let bestRule = null;
    let bestScore = 0;
    let customMatchValue = null;
    const hiddenSet = new Set(Array.isArray(safeProfile.hiddenFields) ? safeProfile.hiddenFields : []);

    for (const rule of PROFILE_RULES) {
      if (hiddenSet.has(rule.profileKey)) continue;
      const score = scoreRuleAgainstField(rule, field);
      if (score > bestScore) {
        bestScore = score;
        bestRule = rule;
      }
    }

    // Check renamed built-in fields (custom label overrides)
    if (safeProfile.fieldLabels && typeof safeProfile.fieldLabels === 'object') {
      for (const [key, customLabel] of Object.entries(safeProfile.fieldLabels)) {
        if (hiddenSet.has(key) || !customLabel) continue;
        const val = safeProfile[key] != null ? String(safeProfile[key]).trim() : '';
        if (!val) continue;
        const overrideRule = {
          profileKey: key,
          autocomplete: [],
          phrases: [DomUtils.normalizeForMatch(customLabel)],
          tokens: tokenize(customLabel)
        };
        const overrideScore = scoreRuleAgainstField(overrideRule, field);
        if (overrideScore >= 0.5 && overrideScore > bestScore) {
          bestScore = overrideScore;
          bestRule = overrideRule;
          customMatchValue = val;
        }
      }
    }

    // Also evaluate user-added customFields with strict matching to avoid false cross-field hits
    const builtInValue =
      bestRule && !hiddenSet.has(bestRule.profileKey) && safeProfile[bestRule.profileKey] != null
        ? String(safeProfile[bestRule.profileKey]).trim()
        : '';

    const GENERIC_SINGLE_TOKENS = new Set([
      'name', 'code', 'number', 'no', 'type', 'date', 'amount', 'address', 'country', 'bank', 'account', 'currency', 'rate', 'details', 'detail'
    ]);

    if (Array.isArray(safeProfile.customFields) && (!bestRule || bestScore < 0.8 || !builtInValue)) {
      const fieldLabelNorm = DomUtils.normalizeForMatch(String(field.label || '').replace(/[_-]+/g, ' '));
      const fieldTokens = new Set(tokenize(fieldLabelNorm));

      for (const cf of safeProfile.customFields) {
        if (!cf || !cf.label || cf.value == null || String(cf.value).trim() === '') continue;
        const cfLabelNorm = DomUtils.normalizeForMatch(cf.label);
        const cfTokens = tokenize(cf.label);
        let cfScore = 0;

        if (fieldLabelNorm === cfLabelNorm) {
          cfScore = 0.97;
        } else if (field.inputType === 'comment' && /^comments?$/i.test(cfLabelNorm)) {
          cfScore = 0.88;
        } else if (cfTokens.length >= 2) {
          // "SWIFT Code" must not fill "Correspondent / Intermediary Swift Code": the other bank's question needs its own field
          if (/\b(intermediary|correspondent)\b/.test(fieldLabelNorm) && !/\b(intermediary|correspondent)\b/.test(cfLabelNorm)) continue;
          const matchedCount = cfTokens.filter((t) => fieldTokens.has(t)).length;
          if (matchedCount === cfTokens.length) {
            const precision = matchedCount / Math.max(fieldTokens.size, cfTokens.length);
            cfScore = precision >= 0.6 ? 0.9 : 0.78;
          }
        } else if (cfTokens.length === 1 && fieldTokens.has(cfTokens[0])) {
          const maxTokensAllowed = GENERIC_SINGLE_TOKENS.has(cfTokens[0]) ? 1 : 2;
          if (fieldTokens.size <= maxTokensAllowed) {
            cfScore = 0.86;
          }
        }

        if (cfScore >= 0.75 && (cfScore > bestScore || !builtInValue)) {
          bestScore = cfScore;
          bestRule = { profileKey: `custom:${cf.id || cfLabelNorm}` };
          customMatchValue = String(cf.value).trim();
        }
      }
    }

    if (!bestRule || bestScore < 0.5) {
      return {
        fieldId: field.id,
        profileKey: null,
        suggestedValue: null,
        confidence: CONFIDENCE.LOW,
        score: bestScore,
        requiresReview: field.safety === SAFETY.CONFIRM_REQUIRED,
        preApproved: false,
        ambiguous: false,
        reason: 'No confident profile match'
      };
    }

    const rawProfileValue = customMatchValue !== null ? customMatchValue : safeProfile[bestRule.profileKey];
    const hasValue = rawProfileValue !== undefined && rawProfileValue !== null && String(rawProfileValue).trim() !== '';

    // Never invent missing profile information
    if (!hasValue) {
      return {
        fieldId: field.id,
        profileKey: bestRule.profileKey,
        suggestedValue: null,
        confidence: CONFIDENCE.LOW,
        score: bestScore,
        requiresReview: field.safety === SAFETY.CONFIRM_REQUIRED,
        preApproved: false,
        ambiguous: false,
        reason: `Matched ${bestRule.profileKey}, but no value is saved in profile`
      };
    }

    let finalValue = String(rawProfileValue).trim();

    // Combine Name + Address cleanly for composite Wooqer textarea fields when both exist in profile
    if (customMatchValue === null && /\band\s+address\b/i.test(field.label || '')) {
      if (bestRule.profileKey === 'companyName' && safeProfile.addressLine1) {
        const addrParts = [safeProfile.addressLine1, safeProfile.city, safeProfile.state, safeProfile.postalCode]
          .map((v) => String(v || '').trim())
          .filter(Boolean);
        if (addrParts.length > 0 && !finalValue.toLowerCase().includes(addrParts[0].toLowerCase())) {
          finalValue = `${finalValue}, ${addrParts.join(', ')}`;
        }
      } else if (bestRule.profileKey === 'beneficiaryName' && safeProfile.beneficiaryAddress) {
        const addr = String(safeProfile.beneficiaryAddress).trim();
        if (addr && !finalValue.toLowerCase().includes(addr.toLowerCase())) {
          finalValue = `${finalValue}, ${addr}`;
        }
      } else if (bestRule.profileKey === 'beneficiaryBankName' && safeProfile.beneficiaryBankAddress) {
        const addr = String(safeProfile.beneficiaryBankAddress).trim();
        if (addr && !finalValue.toLowerCase().includes(addr.toLowerCase())) {
          finalValue = `${finalValue}, ${addr}`;
        }
      }
    }
    let ambiguous = false;
    let optionReason = '';

    // Verify dropdown / radio options cleanly
    if (
      (field.type === FIELD_TYPES.SELECT ||
        field.type === FIELD_TYPES.CUSTOM_DROPDOWN ||
        field.type === FIELD_TYPES.RADIO) &&
      Array.isArray(field.options) &&
      field.options.length > 0
    ) {
      const optMatch = DomUtils.matchDropdownOption(field.options, finalValue);
      if (!optMatch.matched) {
        ambiguous = optMatch.ambiguous;
        return {
          fieldId: field.id,
          profileKey: bestRule.profileKey,
          suggestedValue: null,
          confidence: CONFIDENCE.LOW,
          score: bestScore,
          requiresReview: true,
          preApproved: false,
          ambiguous,
          candidates: optMatch.candidates || [],
          reason: optMatch.reason
        };
      }
      finalValue =
        /^\d+$/.test(String(optMatch.option.value || '').trim()) && optMatch.option.text
          ? optMatch.option.text
          : optMatch.option.value;
      optionReason = `Matched option "${optMatch.option.text}"`;
    }

    const confidence = bestScore >= 0.8 ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM;
    const isInteractiveChoice = field.type === FIELD_TYPES.RADIO || field.type === FIELD_TYPES.CHECKBOX;
    const requiresReview =
      confidence === CONFIDENCE.MEDIUM ||
      field.safety === SAFETY.CONFIRM_REQUIRED ||
      isInteractiveChoice;

    return {
      fieldId: field.id,
      profileKey: bestRule.profileKey,
      suggestedValue: finalValue,
      confidence,
      score: bestScore,
      requiresReview,
      // Only non-sensitive, high-confidence text/select inputs can be pre-checked in preview;
      // user still explicitly triggers "Fill Approved Fields".
      preApproved: confidence === CONFIDENCE.HIGH && field.safety === SAFETY.SAFE && !isInteractiveChoice,
      ambiguous: false,
      reason: optionReason || `Matched profile.${bestRule.profileKey}`
    };
  }

  function matchAllFields(fields, profile) {
    return (fields || []).map((field) => matchField(field, profile));
  }

  return {
    PROFILE_RULES,
    matchField,
    matchAllFields
  };
});

