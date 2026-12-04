const AppError = require('./AppError');

/**
 * Normalizes a WhatsApp / E.164 phone number to digits-only format (no '+' or spaces).
 * Example: "+91 98765-43210" -> "919876543210", "00919876543210" -> "919876543210".
 */
function normalizePhoneNumber(rawPhone, defaultCountryCode = '') {
  if (!rawPhone || typeof rawPhone !== 'string') {
    throw new AppError('Phone number is required', 400, 'INVALID_PHONE');
  }

  let digits = rawPhone.trim().replace(/[^\d]/g, '');

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.length === 10 && defaultCountryCode) {
    digits = `${String(defaultCountryCode).replace(/[^\d]/g, '')}${digits}`;
  }

  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw new AppError(
      'Phone number must include country code and contain 8 to 15 digits (e.g. +919876543210)',
      400,
      'INVALID_PHONE'
    );
  }

  return digits;
}

function tryNormalizePhoneNumber(rawPhone, defaultCountryCode = '') {
  try {
    return normalizePhoneNumber(rawPhone, defaultCountryCode);
  } catch {
    return String(rawPhone || '').replace(/[^\d]/g, '').slice(0, 20) || null;
  }
}

module.exports = {
  normalizePhoneNumber,
  tryNormalizePhoneNumber,
};
