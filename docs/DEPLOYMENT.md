# Deployment and operations

## 1. Configuration reference

Use [`backend/.env.example`](../backend/.env.example) for development and [`backend/.env.prod.example`](../backend/.env.prod.example) for production.

| Variable | Required in production | Description |
| :--- | :---: | :--- |
| `NODE_ENV` | yes | Set to `production`. Enables the strict checks below |
| `PORT` | no | API port, default `3000` |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `JWT_ACCESS_SECRET` | yes | At least 32 characters, different from the refresh secret, not the sample value |
| `JWT_REFRESH_SECRET` | yes | Same rules as above |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN` | no | Defaults `15m` and `7d` |
| `CORS_ORIGINS` | yes | Comma-separated explicit HTTPS origins. Production fails to boot with anything else |
| `UPLOAD_DIR` | no | Upload root. Contains `medicines/` and `invoices/`. Default `./uploads` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | no | Mail relay. Default targets `localhost:1025` |
| `PUBLIC_REGISTRATION_MODE` | no | `owner_managed` or `demo_open`. See [Staff enrollment](#3-staff-enrollment) |
| `BOOTSTRAP_OWNER_EMAIL`, `BOOTSTRAP_OWNER_PASSWORD`, `BOOTSTRAP_OWNER_NAME` | no | One-time first `OWNER` account. Password of at least 8 characters |
| `TEST_ADMIN_DATABASE_URL` | no | Admin connection for disposable test databases |

The front end reads `API_PROXY_TARGET` in development to proxy `/api` and `/uploads` to a backend on another port.

## 2. Production with Docker Compose

[`compose.prod.yml`](../compose.prod.yml) runs four services on one internal bridge network.

| Service | Image | Exposure |
| :--- | :--- | :--- |
| `caddy` | `caddy:2-alpine` | Publishes `GATEWAY_HTTP_PORT` (80) and `GATEWAY_HTTPS_PORT` (443) |
| `backend` | built from [`backend/Dockerfile`](../backend/Dockerfile) | Internal only. Health check on `/api/v1/health` |
| `postgres` | `postgres:17-alpine` | Internal only. Volume `pgdata_prod` |
| `mailpit` | `axllent/mailpit` | Internal only. Captures mail, delivers nothing |

Steps:

```bash
# 1. Configuration
cp backend/.env.prod.example .env.prod
#    Replace every placeholder: database password, both JWT secrets, CORS_ORIGINS, owner bootstrap.

# 2. Build the front end (Caddy serves frontend/dist)
pnpm install --frozen-lockfile
pnpm --filter frontend build

# 3. Start the stack
docker compose -f compose.prod.yml --env-file .env.prod up -d --build

# 4. Create the schema (first deployment only), from a checkout with dev dependencies
DATABASE_URL=postgresql://USER:PASSWORD@HOST:PORT/DB pnpm --filter backend db:push
#    The postgres service has no published port. Run this from a host that can reach it,
#    for example through a temporary SSH tunnel or a one-off container on the same network.

# 5. Verify
curl -fsS http://localhost/api/v1/health
```

The production image contains only the compiled API and migrations. It does not ship `drizzle-kit`, so schema creation runs from a development checkout as in step 4.

Validate the compose file at any time with `docker compose -f compose.prod.yml config --quiet`.

### Gateway behavior ([`deploy/Caddyfile`](../deploy/Caddyfile))

| Path | Behavior |
| :--- | :--- |
| `/api/*` | Proxied to the backend |
| `/uploads/medicines/*` | Proxied to the backend static handler |
| `/uploads/invoices`, `/uploads/*` | `404` at the gateway |
| `/assets/*` | Static, `Cache-Control: public, max-age=31536000, immutable`, missing files return `404` |
| Extensionless paths | Single-page fallback to `index.html` with `Cache-Control: no-cache` |
| Paths with a file extension | Static only. They never fall back to HTML |

### Health endpoint

`GET /api/v1/health` runs `SELECT 1` and checks that the idempotency columns on `purchase_orders` and `sales_transactions` exist. It returns `200` with `{"status":"ok","database":"connected","timezone":"Asia/Jakarta"}`, or `503` when the database is unreachable or a migration is missing.

## 3. Staff enrollment

| Mode | Behavior | Default |
| :--- | :--- | :--- |
| `owner_managed` | The sign-in page hides seeded demo account shortcuts. Public registration creates an owner and the first outlet | Production |
| `demo_open` | The sign-in page offers seeded demo account shortcuts. Public registration follows the same owner and outlet flow | Development, and explicit demo hosts |

To create the first Owner without the seed, set `BOOTSTRAP_OWNER_EMAIL` and `BOOTSTRAP_OWNER_PASSWORD` before the first start. The bootstrap runs once per start, creates the account only when none exists for that email, and never overwrites a password. It can also run alone: `pnpm --filter backend exec tsx src/db/bootstrap-owner.ts`.

To enroll a pharmacist or cashier, issue an invitation from the outlet as its owner. The invitee accepts the invitation and sets a password. Invitation links expire after 48 hours.

## 4. Live demo environment

The [public demo](https://raddina.arrete.me) runs on a home server behind a Cloudflare Tunnel and uses seeded demo accounts. Use only synthetic data there. The host may run an earlier revision than this repository.

## 5. Operations checklist

| Task | How |
| :--- | :--- |
| Back up the database | `pg_dump` on the `postgres` service or volume. Back up the `uploads_prod` volume too, since invoice scans live there |
| Apply a migration | Run the SQL in [`backend/migrations`](../backend/migrations) in date order. Each file is additive and idempotent |
| Rotate JWT secrets | Change both secrets and restart. All sessions end and users sign in again |
| Check mail | In the bundled stack, open the Mailpit inbox through a tunnel. Verify synthetic orders in Mailpit |
| Time zone | The containers set `TZ=Asia/Jakarta`. Business dates use Jakarta time regardless |

## 6. Known limits

- Mailpit does not deliver mail. Real supplier delivery needs a real SMTP relay and has not been verified.
- Browser tokens use bearer authentication, not HttpOnly cookies.
- Uploads live on a local volume. There is no object storage or malware scanning.
- There is no CI pipeline for deployment. The checks in [TESTING.md](TESTING.md) run on demand.


## 7. Firebase Hosting demo

Firebase Hosting serves the React build. The browser calls the NestJS API at `https://raddina.arrete.me`, which continues to use its existing PostgreSQL database. Add both Firebase Hosting origins to the API's `CORS_ORIGINS` allowlist before deploying. Keep credentials and local demo environment files out of the frontend build.

```bash
VITE_API_ORIGIN=https://raddina.arrete.me pnpm --filter frontend build
firebase deploy --only hosting --project raddina-health-service
```

The Firebase demo is available at <https://raddina-health-service.web.app>.
