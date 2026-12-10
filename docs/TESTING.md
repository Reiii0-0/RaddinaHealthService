# Testing and verification

## Strategy

Raddina Health Service uses **Jest**, **Supertest**, and **`@nestjs/testing`** for end-to-end integration testing against a real PostgreSQL 17 database.

Every test run is isolated by [`backend/scripts/run-e2e.mjs`](../backend/scripts/run-e2e.mjs):
1. Creates a disposable database (`rhs_test_<timestamp>_<random>`).
2. Creates a temporary upload directory under the OS temp folder.
3. Pushes the Drizzle schema (`drizzle-kit push`).
4. Runs Jest E2E suites with `NODE_ENV=test` (throttling skipped).
5. Drops the disposable database and removes the temporary upload directory in a `finally` block.

## Test suites

| Suite | Scope | Cases |
| :--- | :--- | :---: |
| [`backend/test/app.e2e-spec.ts`](../backend/test/app.e2e-spec.ts) | US-01 through US-06 workflows, token rotation, file upload validation, concurrent checkout | 40 |
| [`backend/test/integrity.e2e-spec.ts`](../backend/test/integrity.e2e-spec.ts) | Health check, auth config, protected invoice scans, PO idempotency, checkout idempotency, price drift | 28 |

## Commands

```bash
# Typecheck backend and frontend
pnpm typecheck

# Run E2E suites
pnpm test:e2e

# Run E2E suites with coverage
pnpm test:cov

# Build production bundles
pnpm build
```

## Latest verification results (2026-12-10)

| Check | Result | Notes |
| :--- | :--- | :--- |
| `pnpm typecheck` | **Passed** (exit 0) | Both `backend` and `frontend` compiled with zero TypeScript errors |
| `pnpm test:e2e` | **Passed** | 2 suites, 68/68 test cases passed |
| `pnpm test:cov` | **68/68 passed** | Statements `78.25%`, Branches `55.25%`, Functions `79.48%`, Lines `77.59%` |

Note on coverage: `test:cov` satisfies the 70% course requirement, but exits with code 1 against Jest's internal 80% global threshold because newer modules (`expenses`, `analytics` financial report, `notifications`, `bootstrap-owner`) do not yet have dedicated E2E cases.
