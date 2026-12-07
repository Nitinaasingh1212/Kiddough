// Fills channel_code / source_code / category for a new channel_accounts row.
// On SQLite (D1) the trigger trg_channel_accounts_identity (migration 0002) has already done it, so this
// changes nothing there. MySQL cannot run that trigger (a trigger may not update its own table), so the
// MySQL schema has no trigger and this statement does the work. Same rules as the trigger.
export async function ensureChannelIdentity(db: D1Database, accountId: number): Promise<void> {
  await db
    .prepare(
      `UPDATE channel_accounts SET
         channel_code = UPPER(platform) || '_' || id,
         source_code = COALESCE(source_code, CASE platform
           WHEN 'amazon' THEN 'AMAZON_IN'
           WHEN 'flipkart' THEN 'FLIPKART'
           WHEN 'shopify' THEN 'SHOPIFY'
           WHEN 'meesho' THEN 'MEESHO'
           WHEN 'firstcry' THEN 'FIRSTCRY'
         END),
         category = CASE platform WHEN 'shopify' THEN 'WEBSTORE' ELSE COALESCE(category, 'MARKETPLACE') END
       WHERE id = ? AND channel_code IS NULL`,
    )
    .bind(accountId)
    .run();
}
