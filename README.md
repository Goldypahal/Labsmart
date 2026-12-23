# LabSmart

Diagnostic Laboratory Information Management System (LIMS) with an Express 5 + TypeScript + Prisma 7 backend (PostgreSQL) and three React/Vite portals:

- `backend/` — REST API (`/api/v1/*`, with `/api/*` aliases during transition)
- `lab-portal/` — Accessioning, result entry, verification, and reports UI
- `doctor-dashboard/` — Clinician dashboard, test requisitions, and patient EMR UI
- `patient-portal/` — Patient report access and profile UI

> **Clinical safety note:** Reference and critical ranges in `prisma/seed.ts` are explicitly marked `[UNVERIFIED - dev seed]` and must be reviewed and approved by a qualified pathologist before clinical use.

## Quick start (Docker Compose)

1. Copy `.env.example` to `.env` and fill in strong random values (never commit `.env`).
2. Start PostgreSQL, Redis, S3-compatible object storage (SeaweedFS), and the API:
   ```bash
   docker compose up -d --build
   ```
   Optional host port overrides if local ports are busy: `POSTGRES_PORT`, `REDIS_PORT`, `S3_PORT`, `API_PORT`.
3. Bootstrap roles, permissions, and the first `SUPER_ADMIN` account (one-time):
   ```bash
   docker compose exec -e ADMIN_EMAIL=admin@yourdomain.com -e ADMIN_PASSWORD='<strong-password>' api \
     ./node_modules/.bin/tsx prisma/bootstrap-admin.ts
   ```
4. Verify health and readiness:
   - `GET http://localhost:5001/health`
   - `GET http://localhost:5001/ready`

## Local development & verification

```bash
# Backend
npm --prefix backend run prisma:generate
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix backend run build

# Root tests & all portals
npm test
npm run build:all
npm run lint:all
```

Never run `prisma:seed` in production (`NODE_ENV=production` refuses to execute it).

## Documentation

- [Operations Runbook](docs/RUNBOOK.md)
- [Compliance Draft (DPDP Act & ISO 15189)](docs/COMPLIANCE_DRAFT.md)
- [CI Workflow](.github/workflows/ci.yml)
