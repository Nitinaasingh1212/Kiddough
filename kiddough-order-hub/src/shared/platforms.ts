// Platform definitions used by the "Add account" wizard (Section 6.1) on both server and client.
// Credential fields are stored encrypted in D1 (channel_connectors) or as Worker secrets CH_<accountId>_<KEY>; never echoed back.
// Setting fields are non-secret and live in channel_accounts.settings_json.

export type Platform = 'amazon' | 'flipkart' | 'shopify' | 'meesho' | 'firstcry';
export type IntegrationTier = 'api' | 'bridge' | 'import';

export const PLATFORMS: Platform[] = ['amazon', 'flipkart', 'shopify', 'meesho', 'firstcry'];

export interface FieldDef {
  key: string; // UPPER_SNAKE for secrets, snake_case for settings
  label: string;
  help?: string;
  type?: 'text' | 'password' | 'boolean' | 'select';
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
}

export interface TierDef {
  tier: IntegrationTier;
  label: string;
  available: boolean; // false = interface exists but cannot be used yet
  unavailableReason?: string;
  instructions: string[];
  credentials: FieldDef[];
  settings: FieldDef[];
}

export interface PlatformDef {
  platform: Platform;
  label: string;
  defaultPanelUrl: string;
  tiers: TierDef[];
}

const IMPORT_TIER = (label: string, panel: string): TierDef => ({
  tier: 'import',
  label: 'File import (always available)',
  available: true,
  instructions: [
    `Orders, returns and payments are exported from the ${label} panel (${panel}) and uploaded in Order Hub → Import.`,
    'Column mappings are saved per file type, so after the first upload each import is one click.',
    'Approval for this tier is "accept on panel": Order Hub deep-links to the pending list and reconciles on the next import.',
    'No credentials are needed.',
  ],
  credentials: [],
  settings: [],
});

const BRIDGE_TIER = (label: string): TierDef => ({
  tier: 'bridge',
  label: 'Channel Bridge (panel automation)',
  available: true,
  instructions: [
    `The Channel Bridge runs on the VPS and works the ${label} panel with a real browser session.`,
    'It stays DISABLED until (a) we have asked the marketplace for API access and (b) the account manager has confirmed in writing that automated access to our own panel is acceptable (SPEC 8.1).',
    'Panel login + OTP is done once by an admin through the protected noVNC session on the VPS. Panel passwords are kept on the VPS, not in Order Hub.',
    'The bridge never solves or bypasses CAPTCHA/OTP/2FA: it stops and Order Hub shows "Needs human login".',
  ],
  credentials: [],
  settings: [
    { key: 'written_approval_ref', label: 'Written approval reference', help: 'Email/ticket reference from the account manager allowing automation (required before enabling).' },
  ],
});

export const PLATFORM_DEFS: Record<Platform, PlatformDef> = {
  amazon: {
    platform: 'amazon',
    label: 'Amazon India',
    defaultPanelUrl: 'https://sellercentral.amazon.in/',
    tiers: [
      {
        tier: 'api',
        label: 'SP-API (private, self-authorized app)',
        available: true,
        instructions: [
          'Seller Central (Professional account) → Apps and Services → Develop Apps. Register as a private developer if asked.',
          'Add new app client → API type "SP-API". Select the roles needed: Inventory and Order Tracking, Product Listing, Amazon Fulfillment, Finance and Accounting, Direct-to-Consumer Shipping (needed for buyer address/phone), Selling Partner Insights.',
          'Open the app → "View" under LWA credentials → copy the Client identifier and Client secret.',
          'Click "Authorize" next to the app (self-authorization) → copy the Refresh token.',
          'Seller ID (Merchant Token): Settings → Account Info → Your Merchant Token.',
          'Marketplace is fixed to India (A21TJRUUN4KGV) on the EU endpoint sellingpartnerapi-eu.amazon.com.',
          'Note the authorization renewal date shown in Seller Central; Order Hub alerts before it is due.',
        ],
        credentials: [
          { key: 'LWA_CLIENT_ID', label: 'LWA Client identifier', required: true, placeholder: 'amzn1.application-oa2-client.…' },
          { key: 'LWA_CLIENT_SECRET', label: 'LWA Client secret', type: 'password', required: true },
          { key: 'REFRESH_TOKEN', label: 'Refresh token', type: 'password', required: true, placeholder: 'Atzr|…' },
        ],
        settings: [
          { key: 'seller_id', label: 'Seller ID (Merchant Token)', required: true },
          { key: 'auth_renewal_date', label: 'Authorization renewal due (YYYY-MM-DD)', help: 'From Seller Central → Manage your apps.' },
          { key: 'pii_access', label: 'Buyer name/address access granted (PII role)', type: 'boolean', help: 'Tick only after Amazon approved the Direct-to-Consumer Shipping role; otherwise orders sync without buyer details.' },
        ],
      },
    ],
  },
  flipkart: {
    platform: 'flipkart',
    label: 'Flipkart',
    defaultPanelUrl: 'https://seller.flipkart.com/',
    tiers: [
      {
        tier: 'api',
        label: 'Marketplace Seller API v3 (Self Access Application)',
        available: true,
        instructions: [
          'Seller Dashboard → Manage Profile → Developer Access → Create New Access.',
          'Choose "Self Access Application", give it a name, and create it.',
          'Copy the Application ID and Application Secret.',
          'For testing first: raise a ticket on the seller portal (API GA node) asking for sandbox credentials, and tick "Sandbox" below.',
          'Location ID (for handover counts) is shown in Seller Dashboard → Manage Profile → Pickup / Business locations.',
        ],
        credentials: [
          { key: 'APP_ID', label: 'Application ID', required: true },
          { key: 'APP_SECRET', label: 'Application Secret', type: 'password', required: true },
        ],
        settings: [
          { key: 'sandbox', label: 'Sandbox credentials', type: 'boolean' },
          { key: 'location_id', label: 'Location ID' },
        ],
      },
    ],
  },
  shopify: {
    platform: 'shopify',
    label: 'Shopify (own website)',
    defaultPanelUrl: 'https://admin.shopify.com/',
    tiers: [
      {
        tier: 'api',
        label: 'Admin GraphQL API (custom app)',
        available: true,
        instructions: [
          'Option A, existing admin-created custom app: Shopify admin → Settings → Apps and sales channels → Develop apps → your app → API credentials → copy the Admin API access token (shpat_…) and the API secret key (used to verify webhooks).',
          'Option B, app from the Shopify Dev Dashboard (required for NEW custom apps; Shopify stopped admin-created custom apps for new setups): create the app, install it on the store, copy the Client ID and Client secret. Order Hub exchanges them for short-lived tokens. Leave the access token blank.',
          'Admin API scopes: read/write orders, read products, read/write inventory, read/write merchant-managed fulfillment orders, read customers, read locations.',
          'Store domain is the *.myshopify.com domain (not the public website domain).',
        ],
        credentials: [
          { key: 'ADMIN_TOKEN', label: 'Admin API access token (option A)', type: 'password', placeholder: 'shpat_…' },
          { key: 'CLIENT_ID', label: 'Client ID (option B)' },
          { key: 'CLIENT_SECRET', label: 'Client secret / API secret key (webhook HMAC; required for B)', type: 'password', required: true },
        ],
        settings: [{ key: 'shop_domain', label: 'Store domain', required: true, placeholder: 'kiddough.myshopify.com' }],
      },
    ],
  },
  meesho: {
    platform: 'meesho',
    label: 'Meesho',
    defaultPanelUrl: 'https://supplier.meesho.com/',
    tiers: [
      {
        tier: 'api',
        label: 'Meesho partner API',
        available: false,
        unavailableReason: 'Partner-gated. Request access via meesholink-integration@meesho.com; the adapter is completed once the docs arrive.',
        instructions: ['Email meesholink-integration@meesho.com to request OMS partner API access.'],
        credentials: [],
        settings: [],
      },
      BRIDGE_TIER('Meesho Supplier'),
      IMPORT_TIER('Meesho Supplier', 'supplier.meesho.com'),
    ],
  },
  firstcry: {
    platform: 'firstcry',
    label: 'FirstCry',
    defaultPanelUrl: 'https://vendor.firstcry.com/',
    tiers: [
      {
        tier: 'api',
        label: 'FirstCry vendor API',
        available: false,
        unavailableReason: 'Ask the FirstCry account manager for API docs + ERP/API login; the adapter is completed once the docs arrive.',
        instructions: ['Ask the FirstCry account manager for the Vendor Code, ERP/API login and API documentation.'],
        credentials: [],
        settings: [],
      },
      BRIDGE_TIER('FirstCry vendor'),
      IMPORT_TIER('FirstCry vendor', 'vendor panel'),
    ],
  },
};

export function tierDef(platform: Platform, tier: IntegrationTier): TierDef | undefined {
  return PLATFORM_DEFS[platform]?.tiers.find((t) => t.tier === tier);
}

/** Worker secret name for a channel account credential. */
export function secretName(accountId: number, key: string): string {
  return `CH_${accountId}_${key}`;
}
