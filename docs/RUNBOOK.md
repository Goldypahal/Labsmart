# LabSmart Operations Runbook

## 1. Deployment & Migrations
- The production container runs `./node_modules/.bin/prisma migrate deploy && exec node dist/server.js`.
- Always run `npm --prefix backend run typecheck`, `npm --prefix backend test`, and `npm test` via CI before deploying.
- Verify readiness (`GET /ready`) returns `200 { "status": "ready", "database": "ok" }` before routing production traffic.

## 2. HTTPS Reverse Proxy
- Terminate TLS 1.2/1.3 in front of the API (e.g., Caddy, Nginx, or cloud load balancer).
- Do not expose PostgreSQL (`5432`), Redis (`6379`), or object storage (`9000`) ports publicly; `docker-compose.yml` binds them to `127.0.0.1`.
- Ensure `NODE_ENV=production` so `Strict-Transport-Security` and `Secure` cookies are enforced.

## 3. Backups & Tested Restore
- Schedule encrypted daily `pg_dump` backups of `labsmart_db` and daily snapshots of report storage (`minio_data` and `REPORT_STORAGE_DIR`).
- Retain backups per your DPDP/NABL retention schedule.
- **Quarterly restore drill:** restore the latest backup into an isolated staging database, run `prisma migrate status`, verify sample order counts and report SHA-256 checksums, and document the drill result.

## 4. Secret Rotation
- Rotate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` by updating `.env` and restarting `api` (invalidates existing sessions cleanly).
- Rotate `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, and `MINIO_ROOT_PASSWORD` in both the backing service and `.env` during a maintenance window.

## 5. Logging & Monitoring
- Structured JSON logs are emitted to stdout by `request-logger.ts` with `requestId`, `method`, `path` (query stripped), `status`, and `durationMs`. Request bodies, cookies, tokens, and PHI are excluded.
- Forward stdout logs to your log aggregator and alert on sustained `5xx` responses, failed `/ready` probes, and spikes in `429 ACCOUNT_LOCKED` / `401 TOKEN_REUSE_DETECTED`.

## 6. Staging Environment
- Maintain a separate staging Compose stack with synthetic patient data only (never copy real patient records into staging).
- Test every migration and release candidate in staging before promoting to production.
