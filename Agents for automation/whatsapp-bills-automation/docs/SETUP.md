# Local Setup & Configuration Guide (Windows PowerShell)

Complete setup guide for **WhatsApp Bills Automation System**.

## 1. Project Overview

Staff members send bills, invoices, or receipts (`PDF`, `JPEG`, `JPG`, `PNG`) to your WhatsApp Business number. The Express backend verifies the webhook signature, authorizes the sender against MySQL, downloads the original media from Meta's Graph API via a persistent MySQL-backed job queue, uploads it privately to Google Drive (`Business Bills/<YYYY>/<MM>/<Staff-Name>/`), and exposes all analytics, retries, and staff management in the React dashboard.

## 2. Required Software

- **Node.js** `20.x` or `24.x` (includes `npm`)
- **MySQL 8.0+** or **MariaDB 10.6+**
- **Git**
- Optional for local webhook testing: **ngrok** or **Cloudflare Tunnel** (`cloudflared`)
- Optional queue backend note: Redis (`REDIS_URL`) is optional; the built-in MySQL `bill_jobs` queue runs reliably without Redis.

## 3. Local Installation (Windows PowerShell)

```powershell
cd "C:\Users\nitin\OneDrive\Desktop\Kiddogh\Agents for automation\whatsapp-bills-automation"

# Install backend dependencies
cd backend
npm install

# Install frontend dependencies
cd ..\frontend
npm install
```

## 4. MySQL Database Setup

Create a dedicated database and user in MySQL (example SQL):

```sql
CREATE DATABASE whatsapp_bills_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'wa_bills_user'@'localhost' IDENTIFIED BY 'REPLACE_WITH_STRONG_PASSWORD';
GRANT ALL PRIVILEGES ON whatsapp_bills_db.* TO 'wa_bills_user'@'localhost';
FLUSH PRIVILEGES;
```

## 5. Meta Developer & WhatsApp Cloud API Setup

1. Go to [Meta for Developers](https://developers.facebook.com/) and create a **Business** app.
2. Add the **WhatsApp** product to the app.
3. Under **WhatsApp → API Setup**, note:
   - **Phone Number ID** (`WHATSAPP_PHONE_NUMBER_ID`)
   - **Permanent System User Access Token** (`WHATSAPP_ACCESS_TOKEN` — generate via Meta Business Settings → System Users with `whatsapp_business_messaging` and `whatsapp_business_management`, not the temporary 24-hour token).
4. Under **App Settings → Basic**, copy **App Secret** (`META_APP_SECRET`).
5. Choose a random string for `WHATSAPP_VERIFY_TOKEN` (e.g., `openssl`/PowerShell random hex).

## 6. Google Cloud & Google Drive Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g. `whatsapp-bills-archive`).
2. Enable **Google Drive API** (`APIs & Services → Library → Google Drive API → Enable`).
3. Go to **IAM & Admin → Service Accounts → Create Service Account** (e.g. `whatsapp-bills-uploader`).
4. Open the created service account → **Keys → Add Key → Create new key → JSON** and save it outside Git (never commit this file).
5. Create a private root folder in Google Drive (e.g. `WhatsApp Bills Archive`), copy its **Folder ID** from the URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`), and **Share** that folder with the service account's `client_email` as **Editor**.
   - Keep general folder access **Restricted** (not "Anyone with the link").

## 7. Environment Variable Configuration

Copy `.env.example` in both folders:

```powershell
cd "C:\Users\nitin\OneDrive\Desktop\Kiddogh\Agents for automation\whatsapp-bills-automation"
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Edit `backend\.env`:
- Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.
- Generate a 32+ char `JWT_SECRET` in PowerShell:
  ```powershell
  [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
  ```
- Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `META_APP_SECRET`, `META_GRAPH_VERSION=v21.0`.
- Set `GOOGLE_DRIVE_FOLDER_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON` (either single-line JSON, base64-encoded JSON, or an absolute server file path to your key JSON).

## 8. Database Migration & Initial Admin Seeding

```powershell
cd "C:\Users\nitin\OneDrive\Desktop\Kiddogh\Agents for automation\whatsapp-bills-automation\backend"

# Apply MySQL schema migrations
npm run migrate

# Seed the initial super_admin user (set email/password via env vars, then clear after use)
$env:SEED_ADMIN_NAME = "Primary Admin"
$env:SEED_ADMIN_EMAIL = "admin@yourdomain.com"
$env:SEED_ADMIN_PASSWORD = "ChooseAStrongPassword123!"
npm run seed:admin
Remove-Item Env:SEED_ADMIN_PASSWORD
```

## 9. Run Locally & Run Automated Tests

```powershell
# Run automated backend test suite (uses mocked external Meta/Drive APIs)
cd "C:\Users\nitin\OneDrive\Desktop\Kiddogh\Agents for automation\whatsapp-bills-automation\backend"
npm test

# Terminal 1: start backend API + background queue worker
npm run dev

# Terminal 2: start Vite React dashboard
cd "..\frontend"
npm run dev
```

Open `http://localhost:5173` and log in with your seeded admin email/password.

## 10. Local Webhook Testing with Tunnel

Meta requires a public HTTPS URL to deliver webhooks:

```powershell
# Example with ngrok
ngrok http 5000
```

Register `https://<your-ngrok-domain>/webhook` and your `WHATSAPP_VERIFY_TOKEN` in Meta App Dashboard → WhatsApp → Configuration → Webhook, and subscribe to **`messages`**.
