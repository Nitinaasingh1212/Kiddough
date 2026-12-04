# Hostinger Deployment, Webhook Registration & Operations Guide

## 1. Inspect Hostinger Plan Capabilities First

Before deploying, verify what your Hostinger hosting tier supports in **hPanel**:

- **Shared Web Hosting (Single / Premium / Business Web Hosting):** Typically PHP/Apache/LiteSpeed only, or restricted Node.js app support without background daemon guarantees. If persistent Node.js processes and custom reverse proxies are unavailable on your plan, deploy the backend on a **Hostinger KVM VPS** (or Cloud Startup/Node.js-supported plan) while keeping your main website untouched on your primary domain.
- **Hostinger Cloud / Node.js Web App Hosting or KVM VPS:** Fully supports persistent Express.js processes (`src/server.js`), background queue workers, MySQL, and HTTPS on a dedicated subdomain.

## 2. Architecture on a Separate Subdomain

Keep your main website untouched by isolating this application on a dedicated subdomain:

- **Subdomain:** `wa.yourdomain.com`
- **Webhook URL:** `https://wa.yourdomain.com/webhook`
- **Health Endpoint:** `https://wa.yourdomain.com/health`
- **Dashboard URL:** `https://wa.yourdomain.com` (served from `backend` when `SERVE_FRONTEND=true`, or deployed separately as static site on `dashboard.yourdomain.com` with `FRONTEND_URL` set in backend `.env`).

## 3. Deploying from a Private GitHub Repository

1. Push the `whatsapp-bills-automation` project to a **private GitHub repository** (verify `.env` and `service-account*.json` are NOT committed).
2. Configure a GitHub **Deploy Key** (SSH) or GitHub Personal Access Token on your Hostinger server.
3. Clone and build on the server:

```bash
git clone git@github.com:<your-org>/whatsapp-bills-automation.git
cd whatsapp-bills-automation

# Build React frontend bundle
cd frontend
npm ci
npm run build

# Install production backend dependencies
cd ../backend
npm ci --omit=dev
```

## 4. Production Environment Variables (`backend/.env`)

Create `backend/.env` directly on Hostinger (or enter them in Hostinger hPanel → Node.js Environment Variables):

```dotenv
PORT=5000
NODE_ENV=production
FRONTEND_URL=https://wa.yourdomain.com
SERVE_FRONTEND=true
COOKIE_SECURE=true

DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=uXXXXXXXXX_wa_bills
DB_USER=uXXXXXXXXX_wa_user
DB_PASSWORD=YOUR_STRONG_MYSQL_PASSWORD

JWT_SECRET=USE_64_CHAR_RANDOM_SECRET
JWT_EXPIRES_IN=8h

WHATSAPP_ACCESS_TOKEN=EAAG...
WHATSAPP_PHONE_NUMBER_ID=123456789012345
WHATSAPP_VERIFY_TOKEN=YOUR_RANDOM_VERIFY_TOKEN
META_APP_SECRET=YOUR_META_APP_SECRET
META_GRAPH_VERSION=v21.0
ENABLE_WHATSAPP_CONFIRMATIONS=false

GOOGLE_DRIVE_FOLDER_ID=1AbCdEfGhIjKlMnOpQrStUvWxYz
GOOGLE_SERVICE_ACCOUNT_JSON=/home/deploy/secrets/google-service-account.json

MAX_FILE_SIZE_MB=15
ALLOWED_MIME_TYPES=application/pdf,image/jpeg,image/jpg,image/png
REQUIRE_REGISTERED_STAFF=true
```

## 5. Run Database Migrations & Admin Seed

```bash
cd backend
npm run migrate
SEED_ADMIN_EMAIL="admin@yourdomain.com" SEED_ADMIN_PASSWORD="StrongPassword123!" npm run seed:admin
```

## 6. Start Command, HTTPS & Process Management

- **Backend Start Command (Hostinger Node.js App):** `npm start` (runs `node src/server.js`)
- **Hostinger KVM VPS with PM2 + Nginx Reverse Proxy + Certbot SSL:**

```bash
pm2 start src/server.js --name whatsapp-bills-api
pm2 save
pm2 startup
```

Configure Nginx for `wa.yourdomain.com` forwarding `https://wa.yourdomain.com` → `http://127.0.0.1:5000` (with Let's Encrypt TLS certificate via Certbot).

## 7. Queue / Redis Notes

- **Without Redis (default):** The `bill_jobs` MySQL table acts as a persistent, restart-safe background queue inside `src/server.js` with exponential backoff and automatic stale-job recovery on restart. Ideal for Hostinger single-app deployments.
- **With Redis (optional):** If deploying multiple worker replicas on a VPS, point `REDIS_URL` to a local/managed Redis instance and keep `bill_jobs` in MySQL as the source of truth.

## 8. Register Webhook in Meta Developer Portal

1. Confirm `https://wa.yourdomain.com/health` returns `{"ok":true,"status":"ok","database":{"connected":true}}`.
2. In Meta App Dashboard → **WhatsApp → Configuration → Webhook**:
   - **Callback URL:** `https://wa.yourdomain.com/webhook`
   - **Verify Token:** value of `WHATSAPP_VERIFY_TOKEN`
3. Click **Verify and Save**, then subscribe to webhook field: **`messages`**.

## 9. Common Errors & Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Webhook verification `403` | `WHATSAPP_VERIFY_TOKEN` mismatch | Match exact token in Meta portal and `backend/.env` |
| `401 Invalid webhook signature` | Wrong `META_APP_SECRET` or altered body | Use App Secret (not Access Token); keep `req.rawBody` proxy intact |
| `Google Drive permission denied` | Drive folder not shared with service account | Share root folder with `client_email` as **Editor** |
| Media download `404` / `401` | Expired Meta temporary media URL | Queue retries automatically fetch a fresh URL from Graph API; verify permanent `WHATSAPP_ACCESS_TOKEN` |
| `COOKIE_SECURE` login loop on `http://` | `COOKIE_SECURE=true` without HTTPS | Set `COOKIE_SECURE=false` locally, `true` behind HTTPS in production |

## 10. Security Checklist

- [ ] `.env` and service account JSON are excluded from Git and have `chmod 600` on server.
- [ ] `NODE_ENV=production` and `COOKIE_SECURE=true` over HTTPS.
- [ ] `JWT_SECRET` is ≥ 32 random characters.
- [ ] Meta webhook `X-Hub-Signature-256` verification enabled via `META_APP_SECRET`.
- [ ] Google Drive root folder remains **Restricted** (never shared publicly).
- [ ] Only authorized active staff numbers in MySQL can trigger Drive uploads.

## 11. Backup & Recovery

1. **MySQL Daily Backups:** Schedule `mysqldump` via Hostinger hPanel or VPS cron:
   ```bash
   mysqldump -u USER -p DATABASE > /backups/wa_bills_$(date +%F).sql
   ```
2. **Google Drive Files:** Stored natively inside `Business Bills/<YYYY>/<MM>/<Staff-Name>/` in your Google Workspace / Google Drive account with metadata references (`bill_reference`, `whatsapp_message_id`) preserved in `appProperties` and descriptions.
3. **Crash Recovery:** On backend restart, `billQueueWorker` automatically recovers stale `PROCESSING` jobs and resumes pending `QUEUED` jobs cleanly without re-uploading already stored `whatsapp_message_id` records.
