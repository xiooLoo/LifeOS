# Compose Infrastructure — LifeOS local Docker deployment (`local-dev`)

This directory holds the reviewed Docker assets for the **local development
deployment** on the Mac (`local-dev`). It is **not** a `nas-prod` deployment:
per the blueprint, `nas-prod` requires a separate approval with real data
directories, network ingress and TLS termination.

## Files

| File | Purpose |
|---|---|
| `docker-compose.yml` | Services `db`, `db-init`, `api-init`, `api`, `web`; project name `lifeos-local` |
| `Dockerfile.api` | `node:26.15.1-bookworm-slim@sha256:…` runtime image (non-root `node`, port 3100) |
| `Dockerfile.web` | `nginxinc/nginx-unprivileged:1.29-alpine@sha256:…` static site + reverse proxy (non-root, port 8080) |
| `Dockerfile.db-init` | `postgres:18.7@sha256:…` one-shot role + migration runner |
| `nginx.conf` | SPA fallback, security headers/CSP, `/api/` proxy to `api:3100`, hashed asset caching |

Build context bundles are assembled by `scripts/docker/build.sh` under
`$HOME/.cache/lifeos/docker-build/` (never stored in the source repository).
See `docs/engineering/P4-10_BUILD_DOCKER_DEPLOY.md` for the full report.

## Topology

```text
host 127.0.0.1:8080 → web (app network)
                        └─ /api/* → api:3100
api (app + db networks, internal db network)
  └─ db:5432 (internal only, no published port)
db-init (one-shot) → api-init (one-shot) → api → web
```

- Networks: `db` (`internal: true`), `app`.
- Volumes: `lifeos-local-pgdata` → `/var/lib/postgresql` (PostgreSQL 18 layout),
  `lifeos-local-storage` → `/data/storage` (POSIX vault).
- Credentials: generated on first `up` into `$HOME/.cache/lifeos/docker.env`
  (mode 600, outside the repo). Random hex DB passwords; local synthetic Owner
  `owner` / `lifeos-local-demo-2026`.
- Hardening: `read_only` root filesystem + `tmpfs: /tmp` + `cap_drop: [ALL]` +
  `no-new-privileges` for `db-init`, `api-init`, `api`, `web`; no Docker socket
  mounts; non-root processes verified (postgres UID 999, node UID 1000, nginx UID 101).

## Commands

Run from the NAS source tree (requires Docker Desktop running):

```bash
pnpm build         # build API/web bundles + Docker images (alias: bash scripts/docker/build.sh)
pnpm docker:up     # start the stack, wait until healthy, print URL/credentials
pnpm docker:down   # stop containers, keep volumes
pnpm docker:down -- --reset   # stop and remove volumes (wipe local Docker data)
```

Manual compose invocation (from the Mac runtime mirror):

```bash
docker compose -p lifeos-local \
  -f "$HOME/.cache/lifeos/runtime/infrastructure/compose/docker-compose.yml" \
  --env-file "$HOME/.cache/lifeos/docker.env" ps
```

## Initialization semantics

- `db-init` creates/updates the unprivileged `lifeos_app` role, grants
  `CONNECT, TEMPORARY`, and applies migrations `0001`–`0006` only when their
  schema objects are missing. Safe on every restart.
- `api-init` creates the active OWNER only when none exists and seeds synthetic
  demo data only when the workspace has no entries/documents. Safe on every
  restart; volumes preserve data across `docker compose down`/`up`.

## Rules for changes

- Pin base images by tag **and digest**; never use `latest`.
- Never publish PostgreSQL, API or management ports to non-loopback interfaces.
- Never mount the Docker socket; keep `cap_drop`/`read_only`/non-root defaults.
- Never commit `docker.env` or any real secret; keep data in named volumes.
- `nas-prod` remains out of scope until separately approved with real ingress,
  data locations and backup/restore plan.
