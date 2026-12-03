# SmartFill – Universal Smart Autofill (Wooqer Form Compatibility)

**Tagline:** One Profile. Every Form.

Chrome Extension (Manifest V3) + Web Dashboard + Wooqer Form Compatibility Adapter (`hdfcbankvl.wooqer.com` Import of Goods Application) + Hostinger MySQL sync backend.

## Structure
- `extension/` — Chrome Extension (MV3 manifest, Wooqer adapter, field detector, deterministic matcher, security policy engine, autofill engine, Shadow DOM preview UI, popup, dashboard)
- `backend/` — Hostinger MySQL schema (`backend/sql/schema.sql`), Node MySQL sync bridge (`backend/node-mysql/sync-handler.js`), and Hostinger PHP PDO API (`backend/hostinger-php/api.php`)
- `scripts/` — Local dashboard & sync server (`serve-dashboard.js`) and Node test runner (`run-tests.mjs`)
- `tests/` — Mock HTML forms and automated test suites

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (optional, for Hostinger MySQL sync):
   - Copy `.env.example` to `.env` and fill in your Hostinger MySQL credentials.
3. Run tests:
   ```bash
   npm run test:node
   ```
4. Start the local dashboard & sync server:
   ```bash
   npm run dashboard
   ```
5. Load `extension/` in Chrome (`chrome://extensions` → **Developer mode** → **Load unpacked**).
