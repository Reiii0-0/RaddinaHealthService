# Changelog

## Unreleased

- Owners can register a pharmacy, select an outlet, and invite pharmacists or cashiers.
- Owners and pharmacists can browse supplier catalogs, compare active offers, and add eligible products to the cart before reviewing a purchase request.
- The medicine catalog supports KFA links. RHS also includes a local prescription simulation for the SATUSEHAT workflow.

## [1.0.0] - 2026-12-10

### Added
- **Authentication & RBAC**: Argon2 password hashing, JWT access/refresh token rotation, `owner_managed` vs `demo_open` registration modes, and `OWNER` / `PHARMACIST` / `CASHIER` role guards.
- **SIPA Compliance**: `ActiveSipaGuard` enforcing active pharmacist license (`no_sipa` and `sipa_expiry_date > today` in `Asia/Jakarta`) for electronic purchase orders (SP-el).
- **Multi-UOM Catalog & Pricing**: Packaging conversions (`Box`, `Strip`, `Tablet`) with integer multipliers, regular/partner pricing tiers, active ingredient search, and photo uploads.
- **Supplier Invoices & Stock Cards**: Transactional PBF invoice intake, weighted-average HPP calculation, append-only `stock_cards` ledger, and RBAC-protected invoice scan streaming.
- **POS Cashier & FEFO Engine**: Atomic `SELECT ... FOR UPDATE` batch allocation by earliest expiry, `422` shortage responses with same-ingredient alternatives, idempotent checkout, and 80 mm thermal receipt print layout.
- **Analytics, Defekta & Financial Reports**: Pareto ABC (80/20) classification, automated Defekta reorder suggestions, idempotent SP-el email dispatch, expense tracking, and period financial reports.
- **Production Delivery**: `compose.prod.yml` with Caddy gateway, PostgreSQL 17, Mailpit, and `/api/v1/health` readiness endpoint.
