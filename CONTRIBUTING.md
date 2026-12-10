# Contributing to Raddina Health Service

## Development workflow

1. Start local PostgreSQL 17 and Mailpit:
   ```bash
   docker compose up -d
   ```
2. Install dependencies:
   ```bash
   pnpm install
   ```
3. Copy `backend/.env.example` to `backend/.env`, push the schema, and seed demo data:
   ```bash
   cp backend/.env.example backend/.env
   pnpm db:push
   pnpm db:seed
   ```
4. Run both servers:
   ```bash
   pnpm dev
   ```

## Code standards

- **Type safety**: Both `backend` and `frontend` must pass `pnpm typecheck` (`tsc --noEmit`) with zero errors.
- **Shared contracts**: All API routes and DTO types live in [`shared/api-contracts.ts`](shared/api-contracts.ts). Update the contract first before changing a controller or API client.
- **Database schema**: [`backend/src/db/schema.ts`](backend/src/db/schema.ts) is the source of truth. Additive SQL migrations in `backend/migrations/` must be idempotent.
- **Business dates**: Use `Asia/Jakarta` helpers in [`backend/src/common/timezone.ts`](backend/src/common/timezone.ts) and [`frontend/src/lib/formatters.ts`](frontend/src/lib/formatters.ts) for all expiry, SIPA, and report date comparisons.
- **UI copy**: Indonesian operational copy, sentence case, no em dashes, and three-part error messages (what failed, why, how to recover).

## Verification before commit

Run all quality gates:

```bash
pnpm typecheck
pnpm test:cov
pnpm build
```

All E2E tests run against a disposable `rhs_test_*` database created by `backend/scripts/run-e2e.mjs` and never touch your development database.
