import { describe, expect, it } from 'vitest';
import { hashPin, isValidPin, verifyPin } from '../src/worker/lib/crypto';
import { can } from '../src/worker/auth';
import { coerceSetting, SETTINGS_BY_KEY } from '../src/shared/settings';
import { PLATFORM_DEFS, secretName, tierDef } from '../src/shared/platforms';
import { normalizeShopDomain } from '../src/worker/integrations/health';

describe('PIN hashing', () => {
  it('verifies the right PIN only, with the right pepper', async () => {
    const h = await hashPin('1234', 'pepper-pepper-pepper');
    expect(h.startsWith('pbkdf2$100000$')).toBe(true);
    expect(await verifyPin('1234', h, 'pepper-pepper-pepper')).toBe(true);
    expect(await verifyPin('1235', h, 'pepper-pepper-pepper')).toBe(false);
    expect(await verifyPin('1234', h, 'other-pepper-value')).toBe(false);
    expect(await hashPin('1234', 'pepper-pepper-pepper')).not.toBe(h); // salted
  });
  it('PIN format', () => {
    expect(['1234', '123456'].every(isValidPin)).toBe(true);
    expect(['123', '1234567', 'abcd', 1234].some(isValidPin)).toBe(false);
  });
});

describe('permissions', () => {
  const u = (role: 'admin' | 'packer', permissions: string[]) => ({ id: 1, name: 'x', role, permissions, sound_alerts: 1 });
  it('admin wildcard and explicit grants', () => {
    expect(can(u('admin', ['*']), 'settings.manage')).toBe(true);
    expect(can(u('packer', ['warehouse.pack']), 'warehouse.pack')).toBe(true);
    expect(can(u('packer', ['warehouse.pack']), 'settings.manage')).toBe(false);
  });
});

describe('settings coercion', () => {
  it('validates by type', () => {
    expect(coerceSetting(SETTINGS_BY_KEY['ops.working_hours_start'], '09:30')).toBe('09:30');
    expect(() => coerceSetting(SETTINGS_BY_KEY['ops.working_hours_start'], '9:30am')).toThrow();
    expect(coerceSetting(SETTINGS_BY_KEY['notify.admin_emails'], 'a@x.in\nb@x.in, c@x.in')).toEqual(['a@x.in', 'b@x.in', 'c@x.in']);
    expect(() => coerceSetting(SETTINGS_BY_KEY['tax.eway_threshold_paise'], 12.5)).toThrow();
    expect(coerceSetting(SETTINGS_BY_KEY['safety.kill_switch'], 'true')).toBe(true);
  });
});

describe('platform definitions', () => {
  it('every platform has the import tier or an API tier; Meesho/FirstCry API gated', () => {
    expect(tierDef('meesho', 'api')?.available).toBe(false);
    expect(tierDef('firstcry', 'import')?.available).toBe(true);
    expect(tierDef('amazon', 'api')?.credentials.map((c) => c.key)).toEqual(['LWA_CLIENT_ID', 'LWA_CLIENT_SECRET', 'REFRESH_TOKEN']);
    expect(Object.keys(PLATFORM_DEFS)).toHaveLength(5);
  });
  it('secret naming', () => expect(secretName(7, 'APP_SECRET')).toBe('CH_7_APP_SECRET'));
  it('shop domain normalisation', () => {
    expect(normalizeShopDomain('https://KidDough.myshopify.com/admin')).toBe('kiddough.myshopify.com');
    expect(normalizeShopDomain('kiddough.com')).toBeNull();
  });
});
