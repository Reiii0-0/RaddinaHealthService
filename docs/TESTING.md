# Testing and verification

## Strategy

Raddina Health Service uses **Jest**, **Supertest**, and **`@nestjs/testing`** for end-to-end integration testing against a real PostgreSQL 17 database.

Every test run is isolated by [`backend/scripts/run-e2e.mjs`](../backend/scripts/run-e2e.mjs):
1. Creates a disposable database (`rhs_test_<timestamp>_<random>`).
2. Creates a temporary upload directory under the OS temp folder.
3. Pushes the Drizzle schema (`drizzle-kit push`).
4. Runs Jest E2E suites with `NODE_ENV=test` (throttling skipped).
5. Drops the disposable database and removes the temporary upload directory in a `finally` block.

## Integration coverage

The [backend test directory](../backend/test) covers authentication and outlet isolation, stock and sales integrity, marketplace imports and purchasing, and the KFA and prescription interfaces. For email checks, use a local Mailpit instance. Keep real patient data and supplier relays outside the test environment.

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

## Verification results

| Check | Result | Date (WIB) |
| :--- | :--- | :--- |
| `pnpm typecheck` | Passed for both packages | 2026-12-21 |
| `pnpm build` | Built both production bundles | 2026-12-21 |
| `pnpm test:e2e` | 109 tests passed across nine suites | 2026-12-21 |

The previous coverage report, dated 2026-12-10, recorded 78.25% statements, 55.25% branches, 79.48% functions, and 77.59% lines. That run passed all 68 tests and fell below Jest's 80% global threshold. The 109-test run did not collect coverage.
