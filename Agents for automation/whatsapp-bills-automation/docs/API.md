# REST API Reference

Base URL (local): `http://localhost:5000`
Base URL (production): `https://wa.yourdomain.com`

All protected endpoints authenticate using the `HttpOnly` cookie `wa_bills_token` (or `Authorization: Bearer <token>`).

## System & Health

- **`GET /health`** *(Public)*
  - Returns service status (`ok` or `degraded`), MySQL connectivity, and boolean integration readiness flags without exposing secrets. Add `?strict=true` to return HTTP `503` when MySQL is unreachable.
- **`GET /api/status`** *(Public)*
  - Basic service metadata.

## Meta WhatsApp Webhook

- **`GET /webhook`** *(Public — Meta Verification)*
  - Query params: `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`
  - Returns `200` with plain-text `hub.challenge` if `verify_token` matches `WHATSAPP_VERIFY_TOKEN`; `403` otherwise.
- **`POST /webhook`** *(Public — Meta Signed Events)*
  - Requires valid `X-Hub-Signature-256: sha256=<hmac>` verified against raw request body and `META_APP_SECRET`.
  - Records persistent `webhook_events`, checks duplicate `whatsapp_message_id`, authorizes sender against `staff`, validates MIME type, creates `bills` + `bill_jobs`, and returns `200` promptly.

## Authentication (`/api/auth`)

- **`POST /api/auth/login`** — `{ email, password }` → Sets `HttpOnly` JWT cookie and returns sanitized `admin`.
- **`POST /api/auth/logout`** — Clears auth cookie and records `ADMIN_LOGOUT`.
- **`GET /api/auth/me`** *(Auth Required)* — Returns current admin profile & JWT session timestamps.
- **`POST /api/auth/change-password`** *(Auth Required)* — `{ currentPassword, newPassword }` → Validates with `bcrypt` and updates password hash.

## Dashboard & Analytics (`/api/dashboard`) *(Auth Required)*

- **`GET /api/dashboard/stats`** — Counts for total bills, successful, pending, failed, rejected, today, current month, and authorized staff.
- **`GET /api/dashboard/activity?limit=20`** — Recent bills, audit logs, and rejected webhook attempts.
- **`GET /api/dashboard/analytics`** — Aggregated series for daily (30d), monthly (12m), staff-wise, department-wise, status breakdown, and MIME type distribution.

## Bills (`/api/bills`) *(Auth Required)*

- **`GET /api/bills`** — Supports `search`, `status`, `staffId`, `department`, `mimeType`, `from`, `to`, `page`, `limit`.
- **`GET /api/bills/:id`** — Detailed bill record including job retry state.
- **`GET /api/bills/:id/drive-link`** — Logs access and returns `{ googleDriveFileId, googleDriveUrl }`.
- **`GET /api/bills/:id/download`** — Securely streams file bytes through the backend using Google Drive Service Account credentials.
- **`POST /api/bills/:id/retry`** *(Admin / Super Admin)* — Re-queues a `FAILED` or `QUEUED` bill in `bill_jobs` and triggers immediate worker processing.

## Staff Management (`/api/staff`) *(Auth Required)*

- **`GET /api/staff`** — Filters: `search`, `status`, `department`; returns upload counters.
- **`GET /api/staff/:id/bills`** — Upload history for a staff member.
- **`POST /api/staff`** *(Admin / Super Admin)* — `{ name, phone_number, department, status }`; normalizes phone number cleanly.
- **`PUT /api/staff/:id`** *(Admin / Super Admin)* — Updates staff fields.
- **`DELETE /api/staff/:id?mode=deactivate|delete`** *(Admin / Super Admin)* — Soft-deactivates (`mode=deactivate`) or removes record while preserving historical bill rows.

## Settings (`/api/settings`) *(Auth Required)*

- **`GET /api/settings`** — Returns configurable non-secret runtime settings and read-only credential presence flags.
- **`PUT /api/settings`** *(Admin / Super Admin)* — Persists runtime settings in MySQL `system_settings` (`whatsapp_phone_number_id`, `meta_graph_version`, `google_drive_folder_id`, `google_drive_destination_folder`, `max_file_size_mb`, `allowed_mime_types`, `require_registered_staff`, `enable_whatsapp_confirmations`).
