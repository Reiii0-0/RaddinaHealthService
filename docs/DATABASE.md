# Database

PostgreSQL 17 managed through Drizzle ORM. The schema source of truth is [`backend/src/db/schema.ts`](../backend/src/db/schema.ts). The same diagram is kept as a standalone file in [ERD.mmd](ERD.mmd).

The schema has **16 tables** and **9 enums**.

## Entity relationship diagram

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "memiliki sesi"
    users ||--o{ pbf_invoices : "menerima faktur"
    users ||--o{ stock_cards : "mencatat mutasi"
    users ||--o{ sales_transactions : "melayani transaksi"
    users ||--o{ purchase_orders : "menerbitkan SP-el"
    users ||--o{ expense_entries : "mencatat pengeluaran"

    categories ||--o{ medicines : "mengelompokkan"

    medicines ||--o{ medicine_uom_conversions : "memiliki konversi satuan"
    medicines ||--o{ medicine_batches : "memiliki stok batch"
    medicines ||--o{ pbf_invoice_items : "tercatat pada item faktur"
    medicines ||--o{ stock_cards : "tercatat pada kartu stok"
    medicines ||--o{ sale_items : "terjual pada pos"
    medicines ||--o{ purchase_order_items : "dipesan pada SP-el"

    suppliers ||--o{ medicine_batches : "memasok batch"
    suppliers ||--o{ pbf_invoices : "menerbitkan faktur"
    suppliers ||--o{ purchase_orders : "menerima SP-el"

    pbf_invoices ||--o{ pbf_invoice_items : "memuat rincian"
    medicine_batches ||--o{ pbf_invoice_items : "dibentuk oleh"
    medicine_batches ||--o{ stock_cards : "mengalami mutasi"
    medicine_batches ||--o{ sale_item_batch_allocations : "dialokasikan secara FEFO"

    sales_transactions ||--o{ sale_items : "memuat item"
    sale_items ||--o{ sale_item_batch_allocations : "dipecah lintas batch"

    purchase_orders ||--o{ purchase_order_items : "memuat pesanan"

    users {
        uuid id PK
        varchar_255 email UK "NOT NULL"
        text password_hash "NOT NULL"
        varchar_255 full_name "NOT NULL"
        varchar_500 bio "NULLABLE"
        user_role role "OWNER | PHARMACIST | CASHIER"
        varchar_100 no_sipa "NULLABLE"
        date sipa_expiry_date "NULLABLE"
        boolean is_active "DEFAULT true"
        timestamptz created_at "NOT NULL"
        timestamptz updated_at "NOT NULL"
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK "ON DELETE CASCADE"
        varchar_255 token_hash UK "NOT NULL"
        timestamptz expires_at "NOT NULL"
        timestamptz revoked_at "NULLABLE"
        timestamptz created_at "NOT NULL"
    }

    categories {
        uuid id PK
        varchar_120 name UK "NOT NULL"
        text description "NULLABLE"
        timestamptz created_at "NOT NULL"
    }

    medicines {
        uuid id PK
        varchar_64 sku UK "NOT NULL"
        varchar_255 name "NOT NULL, INDEXED"
        uuid category_id FK "ON DELETE RESTRICT"
        varchar_255 active_ingredient "NOT NULL, INDEXED"
        varchar_32 base_unit "NOT NULL"
        drug_class classification "BEBAS..NARKOTIKA"
        pareto_class pareto_class "A | B | C"
        integer min_stock_base_unit "CHECK >= 0"
        text image_path "NULLABLE"
        boolean is_active "DEFAULT true"
        timestamptz created_at "NOT NULL"
        timestamptz updated_at "NOT NULL"
    }

    medicine_uom_conversions {
        uuid id PK
        uuid medicine_id FK "ON DELETE CASCADE"
        varchar_32 unit_name "UK(medicine_id, unit_name)"
        integer multiplier_to_base "CHECK >= 1"
        integer selling_price_regular "CHECK >= 0"
        integer selling_price_partner "CHECK >= 0"
        varchar_64 barcode "NULLABLE"
    }

    suppliers {
        uuid id PK
        varchar_32 code UK "NOT NULL"
        varchar_255 name "NOT NULL"
        varchar_255 email "NOT NULL"
        varchar_50 phone "NOT NULL"
        varchar_100 izin_pbf_no "NOT NULL"
        text address "NOT NULL"
        boolean is_active "DEFAULT true"
        timestamptz created_at "NOT NULL"
    }

    medicine_batches {
        uuid id PK
        uuid medicine_id FK "ON DELETE RESTRICT"
        uuid supplier_id FK "ON DELETE RESTRICT"
        varchar_100 batch_number "UK(medicine_id, batch_number, supplier_id)"
        date expiry_date "INDEX(medicine_id, expiry_date, created_at)"
        integer initial_stock "CHECK >= 0"
        integer current_stock "CHECK >= 0"
        numeric_14_4 cost_price_per_base_unit "NOT NULL"
        timestamptz created_at "NOT NULL"
    }

    pbf_invoices {
        uuid id PK
        varchar_100 invoice_number UK "NOT NULL"
        uuid supplier_id FK "ON DELETE RESTRICT"
        uuid received_by_user_id FK "ON DELETE RESTRICT"
        date invoice_date "NOT NULL"
        date due_date "NOT NULL"
        bigint total_amount "NOT NULL"
        text scan_file_path "NULLABLE"
        payment_status payment_status "UNPAID | PAID"
        text notes "NULLABLE"
        timestamptz created_at "NOT NULL"
    }

    pbf_invoice_items {
        uuid id PK
        uuid invoice_id FK "ON DELETE CASCADE"
        uuid medicine_id FK "ON DELETE RESTRICT"
        uuid batch_id FK "ON DELETE RESTRICT"
        varchar_100 batch_number "NOT NULL"
        date expiry_date "NOT NULL"
        varchar_32 uom_unit_name "NOT NULL"
        integer qty_in_uom "NOT NULL"
        integer multiplier_to_base "NOT NULL"
        integer received_base_qty "NOT NULL"
        integer purchase_price_per_uom "NOT NULL"
        numeric_14_4 cost_price_per_base_unit "NOT NULL"
        bigint line_total "NOT NULL"
    }

    stock_cards {
        uuid id PK
        uuid medicine_id FK "ON DELETE RESTRICT"
        uuid batch_id FK "ON DELETE RESTRICT"
        uuid actor_user_id FK "ON DELETE RESTRICT"
        stock_movement_type movement_type "IN_INVOICE | OUT_SALE | ADJUSTMENT"
        varchar_100 reference_id "NOT NULL"
        integer qty_change "NOT NULL"
        integer balance_after "CHECK >= 0"
        text notes "NULLABLE"
        timestamptz created_at "INDEX(medicine_id, created_at)"
    }

    sales_transactions {
        uuid id PK
        varchar_64 receipt_number UK "NOT NULL"
        varchar_256 idempotency_key UK "NULLABLE; cashier-scoped key"
        varchar_64 request_hash "NULLABLE; SHA-256 checkout payload"
        uuid cashier_id FK "ON DELETE RESTRICT"
        pricing_tier pricing_tier "REGULAR | PARTNER"
        varchar_255 customer_name "NULLABLE"
        payment_method payment_method "CASH | QRIS | DEBIT"
        bigint total_amount "NOT NULL"
        bigint amount_paid "NOT NULL"
        bigint change_amount "NOT NULL"
        timestamptz created_at "NOT NULL"
    }

    sale_items {
        uuid id PK
        uuid sale_id FK "ON DELETE CASCADE"
        uuid medicine_id FK "ON DELETE RESTRICT"
        varchar_32 uom_unit_name "NOT NULL"
        integer qty_in_uom "NOT NULL"
        integer multiplier_to_base "NOT NULL"
        integer total_base_qty "NOT NULL"
        integer unit_selling_price "NOT NULL"
        bigint subtotal "NOT NULL"
    }

    sale_item_batch_allocations {
        uuid id PK
        uuid sale_item_id FK "ON DELETE CASCADE"
        uuid batch_id FK "ON DELETE RESTRICT"
        varchar_100 batch_number_snapshot "NOT NULL"
        date expiry_date_snapshot "NOT NULL"
        integer allocated_base_qty "CHECK > 0"
        numeric_14_4 unit_cost_price_snapshot "NOT NULL"
    }

    purchase_orders {
        uuid id PK
        varchar_64 sp_number UK "NOT NULL"
        varchar_256 idempotency_key UK "NULLABLE; kunci percobaan penerbitan"
        varchar_64 request_hash "NULLABLE; SHA-256 isi pesanan"
        uuid supplier_id FK "ON DELETE RESTRICT"
        uuid pharmacist_id FK "ON DELETE RESTRICT"
        varchar_100 pharmacist_sipa_snapshot "NOT NULL"
        po_status status "ISSUED | SENT_EMAIL | RECEIVED"
        timestamptz email_sent_at "NULLABLE"
        text notes "NULLABLE"
        timestamptz created_at "NOT NULL"
    }

    purchase_order_items {
        uuid id PK
        uuid purchase_order_id FK "ON DELETE CASCADE"
        uuid medicine_id FK "ON DELETE RESTRICT"
        integer ordered_base_qty "CHECK > 0"
        numeric_14_4 estimated_unit_cost "NULLABLE"
    }

    expense_entries {
        uuid id PK
        date expense_date "NOT NULL; INDEX"
        expense_category category "RENT | UTILITIES | SALARY | SUPPLIES | TRANSPORT | MAINTENANCE | TAX | OTHER"
        varchar_255 description "NOT NULL"
        bigint amount "CHECK > 0"
        payment_method payment_method "CASH | QRIS | DEBIT"
        uuid recorded_by_user_id FK "ON DELETE RESTRICT"
        timestamptz created_at "NOT NULL"
    }
```

## Enums

| Enum | Values |
| :--- | :--- |
| `user_role` | `OWNER`, `PHARMACIST`, `CASHIER` |
| `drug_class` | `BEBAS`, `BEBAS_TERBATAS`, `KERAS`, `PSIKOTROPIKA`, `NARKOTIKA` |
| `pareto_class` | `A`, `B`, `C` |
| `payment_status` | `UNPAID`, `PAID` |
| `stock_movement_type` | `IN_INVOICE`, `OUT_SALE`, `ADJUSTMENT` |
| `pricing_tier` | `REGULAR`, `PARTNER` |
| `payment_method` | `CASH`, `QRIS`, `DEBIT` |
| `expense_category` | `RENT`, `UTILITIES`, `SALARY`, `SUPPLIES`, `TRANSPORT`, `MAINTENANCE`, `TAX`, `OTHER` |
| `po_status` | `ISSUED`, `SENT_EMAIL`, `RECEIVED` |

`ADJUSTMENT` and `RECEIVED` exist in the schema. No endpoint writes them yet, so they are reserved values.

## Table dictionary

### Identity

| Table | Purpose | Notable constraints |
| :--- | :--- | :--- |
| `users` | Staff accounts, role, bio, SIPA number and expiry | Unique email. Role defaults to `CASHIER` |
| `refresh_tokens` | Hashed refresh tokens with expiry and revocation time | Unique token hash. Cascade delete with the user |

### Catalog

| Table | Purpose | Notable constraints |
| :--- | :--- | :--- |
| `categories` | Medicine categories | Unique name |
| `medicines` | Master medicines with active ingredient, base unit, classification, Pareto class, minimum stock, photo path | Unique SKU. `min_stock_base_unit >= 0`. Indexes on name and active ingredient |
| `medicine_uom_conversions` | Packaging units, multiplier to base unit, regular and partner price, barcode | Unique `(medicine, unit)`. Multiplier `>= 1`. Prices `>= 0` |

### Supply and stock

| Table | Purpose | Notable constraints |
| :--- | :--- | :--- |
| `suppliers` | PBF distributors with contact and license number | Unique code |
| `medicine_batches` | Lots with expiry date, stock, and cost per base unit `numeric(14,4)` | Unique `(medicine, batch number, supplier)`. Stock `>= 0`. FEFO index on `(medicine, expiry, created_at)` |
| `pbf_invoices` | Supplier invoices with dates, total, payment status, scan path | Unique invoice number |
| `pbf_invoice_items` | Invoice lines with unit snapshot, base quantity, cost per base unit | Cascade delete with the invoice |
| `stock_cards` | Append-only ledger of stock movements with actor, reference, and balance after | `balance_after >= 0`. Index on `(medicine, created_at)` |

### Sales

| Table | Purpose | Notable constraints |
| :--- | :--- | :--- |
| `sales_transactions` | Receipts with tier, payment method, totals, idempotency key and payload hash | Unique receipt number and idempotency key |
| `sale_items` | Lines with unit, multiplier, base quantity, price, subtotal | Cascade delete with the sale |
| `sale_item_batch_allocations` | Lot split per line with batch number, expiry, and unit cost snapshots | `allocated_base_qty > 0` |

### Procurement and finance

| Table | Purpose | Notable constraints |
| :--- | :--- | :--- |
| `purchase_orders` | SP-el with supplier, pharmacist, SIPA snapshot, status, email time, idempotency key and hash | Unique SP number and idempotency key |
| `purchase_order_items` | Ordered base quantity and estimated unit cost | `ordered_base_qty > 0` |
| `expense_entries` | Recorded expenses with date, category, amount, payment method, recorder | `amount > 0`. Index on date |

## Referential policy

- Business records use `ON DELETE RESTRICT` toward users, medicines, batches, and suppliers, so history cannot be orphaned.
- Child rows that make no sense alone (`refresh_tokens`, UOM rows, invoice items, sale items, allocations, order items) use `ON DELETE CASCADE`.

## Migrations

Run `pnpm db:push` to create or update a development database from `schema.ts`. Databases created before a column existed apply these additive, idempotent SQL files, in date order:

| File | Adds |
| :--- | :--- |
| [`20261122_checkout_idempotency.sql`](../backend/migrations/20261122_checkout_idempotency.sql) | Checkout idempotency key and payload hash |
| [`20261207_po_idempotency.sql`](../backend/migrations/20261207_po_idempotency.sql) | Purchase order idempotency key and payload hash |
| [`20261208_expense_entries.sql`](../backend/migrations/20261208_expense_entries.sql) | `expense_category` enum and `expense_entries` table |
| [`20261208_user_bio.sql`](../backend/migrations/20261208_user_bio.sql) | `users.bio` |
| [`20261217_marketplace_offer_imports.sql`](../backend/migrations/20261217_marketplace_offer_imports.sql) | PBF offer import previews and row mappings |
| [`20261217_marketplace_supplier_products.sql`](../backend/migrations/20261217_marketplace_supplier_products.sql) | Mapped supplier products and package snapshots |
| [`20261217_supplier_offer_publications.sql`](../backend/migrations/20261217_supplier_offer_publications.sql) | Immutable PBF offer versions and publication links |
| [`20261218_marketplace_purchase_requests.sql`](../backend/migrations/20261218_marketplace_purchase_requests.sql) | Marketplace request reviews, purchase order snapshots, and email attempts |
| [`20261218_marketplace_invoice_receipts.sql`](../backend/migrations/20261218_marketplace_invoice_receipts.sql) | Purchase order links on invoices, receipt line links, and idempotent receipt attempts |

Back up the database before applying schema changes. `drizzle-kit push` can ask interactive questions on destructive changes, so review its plan first.

## Seed data

`pnpm db:seed` wipes the demo tables and inserts synthetic data: 4 categories, 3 suppliers, 6 medicines with Multi-UOM prices and lots (one lot expires in 28 days), and the four [demo accounts](../README.md#demo-accounts). Never run the seed against a database that holds real data.
