server: ubuntu@server

# Deployment: vng-notion-worker (customer 4261737)

- Coolify app `261130-kmong-4261737-vng-notion-intranet` (uuid 12uelkclhr8uxwyr962kgxzz), built by Coolify from GitHub `main` of bf-dev/261130-kmong-4261737-vng-notion-intranet (Dockerfile at repo root).
- Health: `http://100.80.6.63:8614/health` (also `ssh server-gate probe 8614 /health`). Returns version, cycles, lastError, delivery mode (`dry-run` or `live`).
- Redeploy: commit and push to main, then `~/workspace/scripts/nw-deploy/nw-deploy deploy 261130-kmong-4261737-vng-notion-intranet --force`. There is NO server folder for this app (`ssh server-gate marker` exits 4), so `task_deploy` / `server-deploy` fail with "not on the server".
- Env change: edit the project `.env` on main, run (from the project dir) `nw-deploy env 261130-kmong-4261737-vng-notion-intranet --file .env` (upserts all keys, prints names only; stdin `--file -` is refused), then `nw-deploy deploy ... --force`. Status/logs/rollback: `~/workspace/scripts/nw-deploy/nw-deploy status|logs|rollback 261130-kmong-4261737-vng-notion-intranet`.
- Env lives in the Coolify app (mirrored in the gitignored project `.env`): NOTION_TOKEN, DS_* data source ids, CONTENT_SID_NOTICE/LEAVE/SUBSTITUTE, TWILIO_ACCOUNT_SID/AUTH_TOKEN/WHATSAPP_FROM (same VNG sender as projects/260817-kmong-4261737-vng-qr-attendance), TWILIO_DELIVERY_ENABLED (1 = live since 2026-12-01, 0 = dry run), ALLOWED_TO (empty since 2026-12-01 = all 수신자 numbers; a comma list restricts), POLL_SECONDS, SETTLE_SECONDS, PORT=8614.
- Never `docker compose up` this on main or by hand on the server; `docker-compose.yml` is for local tests only.
