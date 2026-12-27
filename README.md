# Spendora

**Spendora** is a responsive personal finance and spend analysis web application built with **Next.js (TypeScript)**, **Node.js / Express.js (TypeScript)**, **PostgreSQL**, and **Redis**, implementing the Spendora PRD & Software Requirements Specification (Version 1.0).

## Architecture Overview

```text
Browser / Mobile Browser
  -> Next.js Frontend (apps/web)
  -> Express REST API v1 (apps/api)
       ├─ PostgreSQL (transactions, NUMERIC money, sessions, RBAC, budgets, audit_events, idempotency, export_jobs)
       └─ Redis (dashboard/category cache, sliding rate-limits, async export queue)
  -> Background Worker (apps/api/src/worker.ts)
       └─ Processes CSV/JSON export jobs with bounded retries & DLQ escalation
```

## Workspace Structure

- `packages/shared`: Shared Zod schemas, RBAC permissions, exact minor-unit monetary math, cursor pagination encoding, and API error/response contracts.
- `apps/api`: Versioned REST API (`/api/v1`), SQL migrations (`migrations/001_initial_schema.sql`), Argon2id auth, HttpOnly session + CSRF protection, Redis circuit-breaker cache, rate limiter, structured Pino logging, P50/P95/P99 latency metrics, and background export worker.
- `apps/web`: Mobile-first Next.js App Router UI with Landing/Sign-In/Register (`/`), Dashboard (`/dashboard`), Transactions (`/transactions`), Budgets (`/budgets`), Reports & Exports (`/reports`), Settings & Security (`/settings`), and Operations/DLQ (`/admin`).
- `scripts/`: Encrypted PostgreSQL backup (`backup-db.sh`) and restore drill (`restore-db.sh`) utilities.

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and adjust credentials if needed.
2. Start PostgreSQL and Redis (or run the full stack via Docker):
   ```bash
   docker compose up -d postgres redis
   ```
3. Install dependencies, run migrations, and seed demo data:
   ```bash
   npm install
   npm run migrate
   npm run seed
   ```
4. Start the API, worker, and frontend in separate terminals:
   ```bash
   npm run dev:api
   npm run dev:worker
   npm run dev:web
   ```
5. Open `http://localhost:3000`.
   - Demo user: `demo@spendora.app` / `SpendoraDemo123!`
   - Demo admin: `admin@spendora.app` / `SpendoraAdmin123!`

## Verification Commands

```bash
npm run typecheck
npm test
npm run build
```

## Browser Support Matrix

| Platform | Supported Versions |
| --- | --- |
| Desktop Chrome / Edge / Firefox / Safari | Current & previous major version |
| Mobile Chrome (Android) / Safari (iOS) | Current & previous major version |
| Viewport widths tested | Small phone (360px), Large phone (430px), Tablet (768px), Desktop (1280px+) |

## Operational Baseline (SLOs, RPO & RTO)

- **API Availability Target**: 99.9%
- **P95 Read Latency Target**: < 250 ms (cached dashboard/categories), < 400 ms (paginated transaction search)
- **RPO / RTO**: 1 hour RPO via automated encrypted backups; < 30 minutes RTO verified via `scripts/restore-db.sh`.
