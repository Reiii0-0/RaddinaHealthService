# Raddina Health Service (RHS)

> [!IMPORTANT]
> **For lecturers and teaching assistants**
>
> ## [Open the final project guide](docs/FINAL_PROJECT.md)
> The guide contains the student details, YouTube presentation, and assessment evidence.

Raddina Health Service is a pharmacy operations application for Indonesia. It covers point-of-sale transactions with first-expiry, first-out (FEFO) stock allocation, inventory, and purchasing from pharmaceutical wholesalers (PBF).

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A5%2022-339933)
![NestJS](https://img.shields.io/badge/NestJS-11-E0234E)
![React](https://img.shields.io/badge/React-19-61DAFB)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6)

The [live demo](https://raddina.arrete.me) uses synthetic data. Sign in with a [demo account](#demo-accounts). The hosted demo may run an earlier revision than this repository.
> RHS is a Framework Programming final project (PBKK `[X02]`). The prototype has no pharmacy system certification. RHS checks the stored pharmacist license (SIPA) details locally. See [docs/PRODUCT.md](docs/PRODUCT.md) for scope and limits.

---

## Contents

- [What it does](#what-it-does)
- [Roles](#roles)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Demo accounts](#demo-accounts)
- [Testing and quality gates](#testing-and-quality-gates)
- [Project layout](#project-layout)
- [Documentation](#documentation)
- [License](#license)

---

## What it does

| Capability | Behavior | Details |
| :--- | :--- | :--- |
| **Authentication and RBAC** | Argon2 password hashes, 15 minute access JWT, rotating 7 day refresh token, three roles | [Use cases](docs/USE_CASES.md) |
| **Medicine catalog** | Multi-UOM packaging (for example Box, Strip, Tablet), regular and partner prices, active ingredient search, photo upload | [Business rules](docs/BUSINESS_RULES.md#2-multi-uom-and-pricing) |
| **Supplier invoice intake** | Per-lot stock with expiry, weighted average cost per base unit, optional PDF or image scan | [Business rules](docs/BUSINESS_RULES.md#3-invoice-intake-and-lot-cost) |
| **Append-only stock cards** | Every stock movement writes an immutable ledger row with actor, reference, and resulting balance | [Database](docs/DATABASE.md) |
| **POS cashier with FEFO** | Earliest-expiring lots are allocated first inside one locked transaction. Short stock returns `422` with same-ingredient alternatives | [Business rules](docs/BUSINESS_RULES.md#1-fefo-dispensing) |
| **Receipts** | 80 mm browser print layout built from the server response, with lot traceability per line | [Design system](docs/DESIGN_SYSTEM.md) |
| **Pareto ABC analytics** | 80/20 revenue classification over a selectable window, persisted to the catalog | [Business rules](docs/BUSINESS_RULES.md#4-pareto-abc-classification) |
| **Supplier marketplace** | Browse supplier catalogs and compare active offers. Add an eligible offer directly to the cart, then review the purchase request before issuance | [Business rules](docs/BUSINESS_RULES.md#6-sipa-gate-and-purchase-orders) |
| **Defekta reorder book** | Reorder point and recommended quantity per medicine, with the cheapest recent supplier suggested | [Business rules](docs/BUSINESS_RULES.md#5-defekta-reorder-book) |
| **Electronic purchase orders (SP-el)** | Issued only by a pharmacist with an unexpired SIPA, emailed to the supplier, idempotent per attempt | [Business rules](docs/BUSINESS_RULES.md#6-sipa-gate-and-purchase-orders) |
| **Financial report and expenses** | Revenue, cost of goods sold, gross margin, purchases, recorded expenses, and unpaid supplier invoices for a chosen period | [Business rules](docs/BUSINESS_RULES.md#7-financial-report) |
| **Notifications** | In-app alert bell (low stock, out of stock, near expiry, unpaid invoices, SIPA expiry) and an emailed near-expiry digest | [API](docs/API_spec.md) |
| **Protected invoice scans** | Scans are never served statically. They stream through an RBAC endpoint with `no-store` caching | [Security](SECURITY.md) |

## Roles

| Role | Can do |
| :--- | :--- |
| `CASHIER` | Search medicines, preview FEFO, check out sales, read own receipts |
| `PHARMACIST` | Everything a cashier can, plus catalog, suppliers, invoices, stock cards, analytics, expenses, financial report. Issues SP-el only while the stored SIPA is active |
| `OWNER` | Select or create an outlet, manage staff and SIPA details, and review purchasing and inventory. Only a pharmacist with an active SIPA can issue SP-el |

The full permission matrix is in [docs/USE_CASES.md](docs/USE_CASES.md#permission-matrix).

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser"]
        SPA["React 19 SPA<br/>Vite, Tailwind CSS v4, Zustand"]
    end
    subgraph Gateway["Gateway"]
        GW["Caddy (production)<br/>Vite proxy (development)"]
    end
    subgraph Server["NestJS 11 API"]
        GUARDS["JwtAuthGuard, RolesGuard,<br/>ActiveSipaGuard, Throttler"]
        MODS["Domain modules<br/>auth, users, medicines, sales,<br/>invoices, inventory, analytics,<br/>procurement, expenses, mail"]
        ENG["Engines<br/>FEFO, Pareto, Defekta"]
    end
    DB[("PostgreSQL 17<br/>Drizzle ORM")]
    SMTP["SMTP<br/>Mailpit"]
    FS[("Upload volume<br/>medicines, invoices")]

    SPA -->|"HTTPS /api/v1"| GW
    GW --> GUARDS --> MODS --> ENG
    MODS --> DB
    ENG --> DB
    MODS --> SMTP
    MODS --> FS
```

More diagrams (request lifecycle, checkout sequence, purchase order states, deployment) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Layer | Technology |
| :--- | :--- |
| Backend | NestJS 11 on Express, `class-validator`, `@nestjs/throttler`, Multer, Nodemailer |
| Database | PostgreSQL 17, Drizzle ORM, row locks with `SELECT ... FOR UPDATE`, advisory locks for idempotency |
| Money | Whole Rupiah as `integer` or `bigint`. Per-unit cost as `numeric(14,4)` |
| Frontend | React 19, Vite 6, Tailwind CSS v4, Zustand, Sonner, Lucide icons |
| 3D | Three.js, loaded only after an explicit click in the stock drawer |
| Auth | Argon2, JWT access token plus rotating hashed refresh token |
| Tests | Jest, Supertest, `@nestjs/testing`, isolated temporary database per run |
| Delivery | Docker Compose (`compose.prod.yml`) with Caddy, PostgreSQL, Mailpit, backend |

## Quick start

The project requires Node.js 22 or later and Docker with Compose. The lockfile targets pnpm 12.11.2.

```bash
# 1. PostgreSQL 17 (localhost:5432) and Mailpit (SMTP 1025, inbox http://localhost:8025)
docker compose up -d

# 2. Dependencies
pnpm install --frozen-lockfile

# 3. Environment, schema, and demo data
cp backend/.env.example backend/.env
pnpm db:push
pnpm db:seed

# 4. Run API (http://localhost:3000) and web app (http://localhost:5173)
pnpm dev
```

Check the API: `curl http://localhost:3000/api/v1/health` returns `{"status":"ok","database":"connected","timezone":"Asia/Jakarta"}`.

Databases created before the additive migrations in [backend/migrations](backend/migrations) must apply those SQL files first. Back up the database before any schema change.

Production setup is covered in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Demo accounts

Created by `pnpm db:seed`. Development and demo use only.

| Role | Email | Password | SIPA |
| :--- | :--- | :--- | :--- |
| Owner | `owner@raddina.id` | `RaddinaOwner123!` | Not required |
| Pharmacist | `apt.rina@raddina.id` | `RaddinaApt123!` | Active until 2028-12-31 |
| Pharmacist (expired) | `apt.expired@raddina.id` | `RaddinaExp123!` | Expired 2024-01-01, SP-el returns `403` |
| Cashier | `kasir.budi@raddina.id` | `RaddinaKasir123!` | Not required |

Owner registration creates an account and its first pharmacy outlet. Pharmacists and cashiers join an outlet through an owner invitation. The default production mode, `owner_managed`, hides the demo account shortcuts. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#3-staff-enrollment).

## Testing and quality gates

```bash
pnpm typecheck     # backend and frontend, tsc --noEmit
pnpm test:e2e      # Supertest suites on a disposable rhs_test_* database
pnpm test:cov      # same suites with coverage
pnpm build         # production bundles
```

The runner creates a fresh database and upload directory for every run and removes both afterwards. It needs a PostgreSQL user that may create databases (`TEST_ADMIN_DATABASE_URL`, or the local `DATABASE_URL`). The [testing guide](docs/TESTING.md) records the latest integration results and the earlier coverage baseline.

## Project layout

```text
RaddinaHealthService/
├── backend/                 NestJS API
│   ├── src/
│   │   ├── common/          guards, decorators, pipes, exception filter, timezone helpers
│   │   ├── db/              Drizzle schema, connection, seed, owner bootstrap
│   │   └── modules/         auth, users, categories, medicines, suppliers, invoices,
│   │                        inventory, sales, analytics, expenses, procurement, mail
│   ├── migrations/          additive, idempotent SQL migrations
│   ├── scripts/run-e2e.mjs  disposable-database test runner
│   └── test/                E2E suites
├── frontend/                React SPA
│   └── src/                 pages, components (pos, inventory, layout, shared), lib, stores
├── shared/api-contracts.ts  route table and DTO types used by both sides
├── deploy/Caddyfile         production gateway
├── compose.prod.yml         production stack
├── docker-compose.yml       local PostgreSQL and Mailpit
└── docs/                    architecture, use cases, API, database, business rules, deployment, testing
```

## Documentation

| Document | Purpose |
| :--- | :--- |
| [docs/README.md](docs/README.md) | Documentation index |
| [docs/PRODUCT.md](docs/PRODUCT.md) | Scope, users, and verification boundaries |
| [docs/USE_CASES.md](docs/USE_CASES.md) | Actors, use cases, permission matrix, sequence diagrams |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, request lifecycle, security layers |
| [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) | FEFO, cost, Pareto, Defekta, SIPA, and report formulas |
| [docs/DATABASE.md](docs/DATABASE.md) | Entity relationship diagram and table dictionary |
| [docs/API_spec.md](docs/API_spec.md) | REST endpoint reference |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Configuration, Docker Compose, gateway, and operations |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy and latest results |
| [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Visual tokens, copy rules, interaction standards |
| [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md) | Project governance |

## License

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
