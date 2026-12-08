// Amazon report types offered on the Reports page, grouped like Seller Central → Inventory → Inventory reports.
// Names checked against the live Reports API on 8 Dec 2026 (getReports accepted them; FBA types need Amazon Fulfillment).
export type ReportGroup = 'inventory' | 'seller' | 'fba';

export interface ReportTypeDef {
  type: string;
  label: string;
  group: ReportGroup;
  /** The report covers a date range the user picks (otherwise it is a snapshot of now). */
  dateRange?: boolean;
  /** Can be sent to the Google Sheet ("Amazon FBA Report" tab). */
  sheet?: boolean;
  help?: string;
}

export const REPORT_GROUPS: { id: ReportGroup; label: string; role: string }[] = [
  { id: 'inventory', label: 'Inventory reports', role: 'Product Listing / Inventory and Order Tracking' },
  { id: 'seller', label: 'Seller fulfilled reports', role: 'Inventory and Order Tracking' },
  { id: 'fba', label: 'FBA inventory reports', role: 'Amazon Fulfillment' },
];

export const REPORT_TYPES: ReportTypeDef[] = [
  { type: 'GET_FLAT_FILE_OPEN_LISTINGS_DATA', label: 'Inventory Report', group: 'inventory', help: 'SKU, ASIN, price and quantity of every listing' },
  { type: 'GET_MERCHANT_LISTINGS_ALL_DATA', label: 'All Listings Report', group: 'inventory', help: 'Active and inactive listings with full details' },
  { type: 'GET_MERCHANT_LISTINGS_DATA', label: 'Active Listings Report', group: 'inventory' },
  { type: 'GET_MERCHANT_LISTINGS_INACTIVE_DATA', label: 'Inactive Listings Report', group: 'inventory' },
  { type: 'GET_MERCHANT_LISTINGS_DATA_LITE', label: 'Open Listings Report Lite', group: 'inventory' },
  { type: 'GET_MERCHANT_CANCELLED_LISTINGS_DATA', label: 'Cancelled Listings Report', group: 'inventory' },
  { type: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL', label: 'All Orders (by order date)', group: 'seller', dateRange: true, help: 'Every order placed in the period, all fulfilment types' },
  { type: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_LAST_UPDATE_GENERAL', label: 'All Orders (by last update)', group: 'seller', dateRange: true },
  { type: 'GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE', label: 'Seller Fulfilled Returns', group: 'seller', dateRange: true },
  { type: 'GET_FBA_INVENTORY_PLANNING_DATA', label: 'FBA Inventory (Inventory Health)', group: 'fba', sheet: true, help: 'Available stock, sales in the last 7/30/60/90 days, age of stock: the report the Google Sheet uses' },
  { type: 'GET_AFN_INVENTORY_DATA', label: 'Amazon-fulfilled Inventory', group: 'fba' },
  { type: 'GET_FBA_MYI_UNSUPPRESSED_INVENTORY_DATA', label: 'Manage FBA Inventory', group: 'fba' },
  { type: 'GET_FBA_MYI_ALL_INVENTORY_DATA', label: 'Manage FBA Inventory (incl. archived)', group: 'fba' },
  { type: 'GET_RESERVED_INVENTORY_DATA', label: 'Reserved Inventory', group: 'fba' },
  { type: 'GET_LEDGER_SUMMARY_VIEW_DATA', label: 'Inventory Ledger (summary)', group: 'fba', dateRange: true },
  { type: 'GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA', label: 'FBA Customer Returns', group: 'fba', dateRange: true },
];

export const REPORT_TYPE_BY_ID = Object.fromEntries(REPORT_TYPES.map((t) => [t.type, t]));
