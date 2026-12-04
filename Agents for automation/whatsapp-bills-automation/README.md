# WhatsApp Bills Automation System

Production-ready automation platform built with **Node.js**, **Express.js**, **MySQL**, **Official Meta WhatsApp Cloud API**, **Google Drive API**, and **React + Vite + Tailwind CSS**.

## Core Capabilities

- **Official Meta WhatsApp Cloud API Webhook (`GET/POST /webhook`):** Verifies webhook challenges and `X-Hub-Signature-256` HMAC signatures, returns HTTP `200` quickly, and persists all events in MySQL.
- **Staff Sender Authorization:** Normalized E.164 phone matching against MySQL `staff`; unknown/inactive senders are rejected, audited, and visible in the dashboard without touching Google Drive.
- **Automated Google Drive Archiving:** Automatically checks/creates `Business Bills/<YYYY>/<MM>/<Staff-Name>/`, preserves original filenames, prevents duplicate uploads, stores sender/bill metadata, and keeps Drive permissions private.
- **Persistent MySQL Job Queue & Exponential Backoff:** Idempotent background processing with startup recovery for stale jobs, automatic exponential retries, permanent failure tracking, and manual admin retry (`POST /api/bills/:id/retry`).
- **SaaS Admin Dashboard:** Responsive emerald-and-white React interface with Overview KPIs, searchable/filterable All Bills table, Staff Management & upload histories, Failed & Rejected audit views, Recharts Analytics, Settings, and Admin Profile (`bcrypt` + `HttpOnly` JWT cookies).

## Documentation

- [Setup & Configuration Guide (Windows PowerShell)](./docs/SETUP.md)
- [REST API Reference](./docs/API.md)
- [Hostinger Deployment & Operations Guide](./docs/DEPLOYMENT.md)

## Quick Commands (PowerShell)

```powershell
# Backend tests
cd backend
npm install
npm test

# Frontend build
cd ..\frontend
npm install
npm run build
```
