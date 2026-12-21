# REST API reference (v1)

This reference describes the core RHS endpoints. The [shared API contracts](../shared/api-contracts.ts) define paths and payload types used by the server and client.

---

## 1. General Conventions, Authorization, and Error Envelopes

### 1.1 Authentication Header
Protected endpoints require a valid JSON Web Token (JWT) in the `Authorization` request header:
```http
Authorization: Bearer <accessToken>
```
Access tokens expire after 15 minutes by default. To renew a session, send the refresh token to `POST /api/v1/auth/refresh`. Refresh tokens expire after seven days by default.

For outlet-scoped endpoints, pass the selected outlet UUID in the `X-RHS-Pharmacy` header. The API can infer the outlet if the account has exactly one. It returns `403 Forbidden` if a multi-outlet account does not specify an authorized outlet.

### 1.2 User Roles (`UserRole`) and License Verification (`ActiveSipaGuard`)
| Role | Access Scope |
| :--- | :--- |
| `OWNER` | Staff management, pharmacist role assignment, SIPA configuration, master catalog, supplier invoices, and financial reports. |
| `PHARMACIST` | Master catalog management, Multi-UOM conversion hierarchy, invoice intake, POS checkout, Pareto analytics, Defekta book, and electronic purchase orders (`no_sipa` present and `sipa_expiry_date > CURRENT_DATE`). |
| `CASHIER` | Medicine catalog search, active ingredient substitution, FEFO allocation preview, and point-of-sale cashier checkout. |

### 1.3 Standard Error Format
All errors return normalized JSON envelopes from `AllExceptionsFilter`:
```json
{
  "statusCode": 400,
  "errorCode": "BAD_REQUEST",
  "message": "Invoice processing failed. Unit \"Bottle\" is not defined for medicine \"Amoxicillin 500mg\" (SKU: MED-AMX-500). Use an existing unit or add a new conversion in the master catalog.",
  "path": "/api/v1/invoices",
  "timestamp": "2026-11-05T01:20:00.000Z"
}
```

---

## 2. Endpoint Route Directory

| # | Contract Key (`API_ROUTES`) | Method & Path | Authorization Guard | Success Status |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `AUTH.REGISTER` | `POST /api/v1/auth/register` | Public (`@Public()`) | `201 Created` |
| 2 | `AUTH.LOGIN` | `POST /api/v1/auth/login` | Public (`@Public()`) | `200 OK` |
| 3 | `AUTH.REFRESH` | `POST /api/v1/auth/refresh` | Public (`@Public()`) | `200 OK` |
| 4 | `AUTH.LOGOUT` | `POST /api/v1/auth/logout` | `JwtAuthGuard` | `200 OK` |
| 5 | `AUTH.ME` | `GET /api/v1/auth/me` | `JwtAuthGuard` | `200 OK` |
| 6 | `USERS.LIST` | `GET /api/v1/users` | `JwtAuthGuard`, `RolesGuard` (`OWNER`) | `200 OK` |
| 7 | `USERS.UPDATE_ROLE_SIPA` | `PATCH /api/v1/users/:id/role` | `JwtAuthGuard`, `RolesGuard` (`OWNER`) | `200 OK` |
| 8 | `CATEGORIES.LIST` | `GET /api/v1/categories` | `JwtAuthGuard` | `200 OK` |
| 9 | `CATEGORIES.CREATE` | `POST /api/v1/categories` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 10 | `MEDICINES.LIST` | `GET /api/v1/medicines` | `JwtAuthGuard` | `200 OK` |
| 11 | `MEDICINES.DETAIL` | `GET /api/v1/medicines/:id` | `JwtAuthGuard` | `200 OK` |
| 12 | `MEDICINES.CREATE` | `POST /api/v1/medicines` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 13 | `MEDICINES.UPDATE` | `PATCH /api/v1/medicines/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 14 | `MEDICINES.DELETE` | `DELETE /api/v1/medicines/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 15 | `MEDICINES.UPLOAD_IMAGE` | `POST /api/v1/medicines/:id/image` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 16 | `SUPPLIERS.LIST` | `GET /api/v1/suppliers` | `JwtAuthGuard` | `200 OK` |
| 17 | `SUPPLIERS.CREATE` | `POST /api/v1/suppliers` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 18 | `SUPPLIERS.UPDATE` | `PATCH /api/v1/suppliers/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 19 | `INVOICES.LIST` | `GET /api/v1/invoices` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 20 | `INVOICES.DETAIL` | `GET /api/v1/invoices/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 21 | `INVOICES.CREATE` | `POST /api/v1/invoices` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 22 | `INVOICES.UPLOAD_SCAN` | `POST /api/v1/invoices/:id/scan` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `201 Created` |
| 23 | `INVENTORY.BATCHES` | `GET /api/v1/inventory/batches` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 24 | `INVENTORY.STOCK_CARDS` | `GET /api/v1/inventory/stock-cards` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 25 | `SALES.PREVIEW_FEFO` | `POST /api/v1/sales/preview-fefo` | `JwtAuthGuard` | `200 OK` |
| 26 | `SALES.CHECKOUT` | `POST /api/v1/sales/checkout` | `JwtAuthGuard` | `201 Created` |
| 27 | `SALES.LIST` | `GET /api/v1/sales` | `JwtAuthGuard` | `200 OK` |
| 28 | `SALES.DETAIL` | `GET /api/v1/sales/:id` | `JwtAuthGuard` | `200 OK` |
| 29 | `ANALYTICS.PARETO` | `GET /api/v1/analytics/pareto` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 30 | `ANALYTICS.RECALCULATE_PARETO` | `POST /api/v1/analytics/pareto/recalculate` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 31 | `PROCUREMENT.DEFEKTA` | `GET /api/v1/procurement/defekta` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 32 | `PROCUREMENT.PURCHASE_ORDERS` | `GET /api/v1/procurement/purchase-orders` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 33 | `PROCUREMENT.PURCHASE_ORDERS` | `POST /api/v1/procurement/purchase-orders` | `JwtAuthGuard`, `RolesGuard` (`PHARMACIST`), `ActiveSipaGuard` | `201 Created` |
| 34 | `NOTIFICATIONS.NEAR_EXPIRY_DIGEST` | `POST /api/v1/notifications/near-expiry-digest` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 35 | `CATEGORIES.UPDATE` | `PATCH /api/v1/categories/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 36 | `PROCUREMENT.PURCHASE_ORDER_DETAIL` | `GET /api/v1/procurement/purchase-orders/:id` | `JwtAuthGuard`, `RolesGuard` (`OWNER`, `PHARMACIST`) | `200 OK` |
| 37 | `PROCUREMENT.RESEND_PURCHASE_ORDER` | `POST /api/v1/procurement/purchase-orders/:id/resend` | `JwtAuthGuard`, `RolesGuard` (`PHARMACIST`), `ActiveSipaGuard` | `200 OK` |

---

## 3. Domain Route Specifications (US-01 through US-06)

### 3.1 Authentication, Staff Roles, and SIPA Compliance (US-01)

#### `POST /api/v1/auth/register`
Creates an `OWNER` account and provisions its first pharmacy outlet. Supply `email`, `password` (8 to 128 characters), `fullName`, and `pharmacyName` (up to 120 characters). The server returns `201 Created` with an `AuthTokenResponseDto` and the owner profile.

The API returns `400 Bad Request` when the pharmacy name is missing or a client supplies fields such as `role`, `noSipa`, or `sipaExpiryDate`. An email already in use returns `409 Conflict`.

#### Outlet access and staff invitations

| Method and path | Access or result |
| :--- | :--- |
| `GET /api/v1/auth/config` | Public. Returns the enrollment mode and whether to show demo account shortcuts |
| `GET /api/v1/outlets` | Lists the outlets available to the authenticated user |
| `POST /api/v1/outlets` | Creates an outlet for an authenticated workspace owner |
| `POST /api/v1/outlets/:id/staff-invitations` | An outlet owner invites a pharmacist or cashier |
| `GET /api/v1/auth/staff-invitations/:token` | Public route that requires a valid invitation token |
| `POST /api/v1/auth/staff-invitations/:token/accept` | Accepts the invitation, sets the password, and returns a session |

#### `POST /api/v1/auth/login`
Authenticates user credentials and issues an `accessToken` and `refreshToken` pair.
- **Request Body (`LoginRequestDto`)**:
  ```json
  {
    "email": "pharmacist@raddina.id",
    "password": "Password123!"
  }
  ```
- **Response `200 OK`**: Returns `AuthTokenResponseDto`.
- **Errors**: `401 Unauthorized` (invalid email or password).

#### `POST /api/v1/auth/refresh`
Rotates the session with one conditional `UPDATE ... RETURNING` and inserts the replacement refresh token in the same transaction. Concurrent uses of one token yield one successful rotation; subsequent uses return `401`. Refresh and logout serialize on a shared per-user advisory lock, so a concurrent rotation cannot leave a replacement token active after logout has completed.
- **Request Body**: `{ "refreshToken": "<token>" }`
- **Response `200 OK`**: Returns `AuthTokenResponseDto`.

#### `POST /api/v1/auth/logout`
Revokes all active refresh tokens for the caller.
- **Response `200 OK`**: `{ "message": "Sesi pengguna berhasil diakhiri dan refresh token telah dicabut." }`

#### `GET /api/v1/auth/me`
Returns the authenticated profile and calculates `isSipaActive` (`role === 'PHARMACIST' && noSipa !== null && sipaExpiryDate > CURRENT_DATE`).

#### `GET /api/v1/users` and `PATCH /api/v1/users/:id/role`
Owner-only endpoints. Used to list staff and promote an account to `PHARMACIST` with a registered SIPA license number and expiration date.
- **Request Body `PATCH /api/v1/users/:id/role` (`UpdateUserRoleSipaRequestDto`)**:
  ```json
  {
    "role": "PHARMACIST",
    "noSipa": "19940817/SIPA_35.78/2025/2088",
    "sipaExpiryDate": "2028-12-31"
  }
  ```
- **Response `200 OK`**: Returns `AuthUserDto`.

---

### 3.2 Categories, Master Medicines, Multi-UOM, and Photo Uploads (US-02)

#### `GET /api/v1/categories` and `POST /api/v1/categories`
- `GET`: Returns medicine categories ordered by name ascending.
- `PATCH /api/v1/categories/:id`: Updates category name and description, rejects duplicate names (`409`) and unknown IDs (`404`). Requires `name` in the request.
- `POST`: Creates a category (`@Roles('OWNER', 'PHARMACIST')`). Rejects duplicates with `409 Conflict`.

#### `GET /api/v1/medicines`
Returns a paginated list (`PaginatedResponse<MedicineSummaryDto>`) including packaging conversions (`uomConversions`), total active dispensable stock in base units (`totalActiveStockBaseUnit`), and earliest batch expiration date (`earliestExpiryDate`).
- **Query Parameters**:
  - `search`: Case-insensitive search on `name`, `sku`, or `activeIngredient`.
  - `activeIngredient`: Filter by active ingredient for generic substitution.
  - `categoryId`: Filter by category UUID.
  - `classification`: Filter by regulatory tier (`BEBAS`, `BEBAS_TERBATAS`, `KERAS`, etc.).
  - `paretoClass`: Filter by Pareto class (`A`, `B`, `C`).
  - `isActive`: `true` or `false`.
  - `stockStatus`: `ALL`, `LOW` (positive stock at or below minimum), `EMPTY` (no dispensable stock), `AVAILABLE` (positive dispensable stock), or `NEAR_ED` (positive stock expiring in 1 to 90 days). `OUT` aliases `EMPTY`; `LOW_STOCK` aliases `LOW`. Filters apply before pagination and count.
  - `page` (default `1`) and `limit` (default `20`, maximum `100`).

#### `GET /api/v1/medicines/:id`
Returns medicine details including UOM conversions and batches sorted by FEFO. `costPricePerBaseUnit` is omitted from batch rows for `CASHIER`. Returns `404 Not Found` if the ID does not exist.

#### `POST /api/v1/medicines` and `PATCH /api/v1/medicines/:id`
Creates or updates a medicine record and packaging hierarchy in an atomic `db.transaction`. Requires a packaging unit matching `baseUnit` with `multiplierToBase === 1`. Changing `baseUnit` after any batch, stock card, invoice, sale, or purchase order exists returns `409`, even if current stock is zero. Stock writers and catalog updates lock the medicine row to avoid a concurrent unit change.
- **Request Body `POST /api/v1/medicines` (`CreateMedicineRequestDto`)**:
  ```json
  {
    "sku": "MED-AMX-500",
    "name": "Amoxicillin Trihydrate 500 mg",
    "categoryId": "11111111-1111-1111-1111-111111111111",
    "activeIngredient": "Amoxicillin Trihydrate 500 mg",
    "baseUnit": "Tablet",
    "classification": "KERAS",
    "minStockBaseUnit": 100,
    "uomConversions": [
      {
        "unitName": "Tablet",
        "multiplierToBase": 1,
        "sellingPriceRegular": 1200,
        "sellingPricePartner": 1000,
        "barcode": "8991002003011"
      },
      {
        "unitName": "Strip",
        "multiplierToBase": 10,
        "sellingPriceRegular": 11500,
        "sellingPricePartner": 9500,
        "barcode": "8991002003012"
      }
    ]
  }
  ```

#### `DELETE /api/v1/medicines/:id`
Permanently deletes a medicine (`mode: "HARD_DELETE"`) if no batches or transactions reference it, or deactivates the record (`isActive = false`, `mode: "SOFT_DEACTIVATE"`) if historical records exist.

#### `POST /api/v1/medicines/:id/image`
Uploads a packaging photograph (`multipart/form-data`, form field `file`).
- Files larger than 5 MB return **`413 Payload Too Large`**.
- Files lacking JPEG, PNG, or WebP magic bytes return **`400 Bad Request`**.
- Valid files are saved to `/uploads/medicines/<uuid>.<ext>` and return **`201 Created`**.

---

### 3.3 Suppliers, Invoices, Batches, and Stock Cards (US-03)

#### `GET /api/v1/suppliers`, `POST /api/v1/suppliers`, and `PATCH /api/v1/suppliers/:id`
Manages authorized pharmaceutical distributors including company name, tax/license code, procurement email, phone, and distribution address.

#### `GET /api/v1/invoices` and `GET /api/v1/invoices/:id`
Retrieves distributor intake invoices with nested item rows.

#### `POST /api/v1/invoices`
Records received shipments inside a database transaction:
1. Validates `uomUnitName` against configured conversions for each medicine.
2. Calculates `receivedBaseQty = qtyInUom * multiplierToBase` and base unit cost `costPricePerBaseUnit = (purchasePricePerUom / multiplierToBase).toFixed(4)`.
3. Atomically inserts or increments `medicine_batches` for matching `(medicineId, batchNumber, supplierId)` using `ON CONFLICT ... DO UPDATE ... RETURNING`. Ledger balances come from the returned row, including concurrent receipts. A different expiry date for the same lot returns `409` and rolls back the entire invoice. The lot HPP is the weighted mean of remaining stock value and incoming stock value, rounded to 4 decimals; historical invoice and sale cost snapshots remain unchanged.
4. Writes records to `pbf_invoices` and `pbf_invoice_items`.
5. Appends immutable audit records to `stock_cards` with `movementType: 'IN_INVOICE'`.

#### `POST /api/v1/invoices/:id/scan`
Uploads a physical invoice scan (`multipart/form-data`, form field `file`). Accepts PDF, JPEG, PNG, or WebP up to 5 MB with binary signature validation.

#### `GET /api/v1/inventory/batches`
Requires `OWNER` or `PHARMACIST`. Returns batches sorted by FEFO (`expiryDate ASC, createdAt ASC`) with `daysUntilExpiry` and `expiryStatus` (`ACTIVE`, `NEAR_EXPIRY`, `EXPIRED`).

#### `GET /api/v1/inventory/stock-cards`
Returns paginated stock card records (`PaginatedResponse<StockCardEntryDto>`) sorted newest first (`createdAt DESC`). Requires `OWNER` or `PHARMACIST`. Supports `medicineId`, `batchId`, `movementType`, `search` (medicine name/SKU, batch, reference, or actor), `dateFrom`, and `dateTo` (inclusive calendar dates, `YYYY-MM-DD`). Filters and counts use the same joined records. `page` defaults to 1 and `limit` defaults to 30, capped at 100.

---

### 3.4 POS Cashier Station and FEFO Allocation (US-04)

#### `POST /api/v1/sales/preview-fefo`
Calculates an in-memory FEFO simulation for a cart without writing to the database. Returns batch allocation breakdowns, shortage quantities, and catalog alternatives sharing the same active ingredient. All cart lines share a per-batch reservation budget, so multiple UOM lines cannot each claim the same available units. Alternatives are catalog matches and require a pharmacist to confirm suitability.

#### `POST /api/v1/sales/checkout`
Optional `idempotencyKey` (1 to 128 characters) can be supplied in the body or `Idempotency-Key` header. If both are present they must match. The key is namespaced by the authenticated cashier and persisted with a SHA-256 fingerprint of the checkout payload. Concurrent retries with the same key and payload return the original `SaleDetailDto`, without another sale or stock deduction. Reusing a key with a different payload returns `409`. Keep the same key when retrying an uncertain network result.

Cart lines may also include `expectedMultiplierToBase` and `expectedUnitSellingPrice` copied from the verified server preview. A changed multiplier or per-UOM price returns `409`, including changes that keep the total equal. Optional `expectedTotal` is the whole-Rupiah total confirmed by the cashier. If server prices now produce a different total, checkout returns `409` before stock changes. The client must refresh its preview and request confirmation again.

Executes checkout in one transaction, locking medicine IDs in sorted order before batch rows (`SELECT ... FOR UPDATE`):
1. Filters unexpired batches (`current_stock > 0 AND expiry_date > CURRENT_DATE`).
2. Sorts batches by `expiry_date ASC, created_at ASC, id ASC`.
3. If active stock is insufficient, rolls back and returns **`422 Unprocessable Entity`** with generic alternatives.
4. Enforces official prices from `medicine_uom_conversions` according to `pricingTier`.
5. Deducts batch balances, stores allocation records in `sale_item_batch_allocations`, and appends `OUT_SALE` records to `stock_cards`.

#### `GET /api/v1/sales` and `GET /api/v1/sales/:id`
Returns `PaginatedResponse<SaleSummaryDto>` for the list and `SaleDetailDto` for details. Canonical fields are `cashierName`, `items[].batchAllocations`, and optional `unitCostPrice` on allocations. `CASHIER` can read only their own transactions; another cashier's sale returns `404`. Allocation HPP is omitted from cashier detail and checkout responses. Owners and pharmacists can read all sales.

---

### 3.5 Pareto ABC Analytics, Defekta, and Electronic Purchase Orders (US-05 and US-06)

#### `GET /api/v1/analytics/pareto` and `POST /api/v1/analytics/pareto/recalculate`
Calculates gross revenue contributions over a selectable window (default 90 days) and assigns Pareto tiers using cumulative revenue prior to item $k$ ($C_{k-1}$):
- Class `A`: $R_{(k)} > 0 \land C_{k-1} < 0.80$
- Class `B`: $R_{(k)} > 0 \land 0.80 \le C_{k-1} < 0.95$
- Class `C`: $C_{k-1} \ge 0.95 \lor R_{(k)} = 0$

`days` must be a finite integer between 1 and 3,650. `GET` accepts the query parameter. Recalculation accepts `{ "days": 7 }` in the body or `?days=7` (query takes precedence); its response includes effective `days`, `updatedCount`, `summary`, and `items`. Invalid periods return `400`. Recalculation persists updated tiers to `medicines.pareto_class`. Both endpoints require `OWNER` or `PHARMACIST`. Ratios in analytics responses range from 0 to 1; format them as percentages once.

#### `GET /api/v1/procurement/defekta`
Returns medicines requiring reordering using:
- Average daily consumption: $\bar{d}_m = Q_{m, 30} / 30$
- Reorder point: $\text{ROP}_m = \max(M_m, \lceil 7 \times \bar{d}_m \rceil)$
- Qualification condition: $\text{ROP}_m > 0 \land S_m^{\text{active}} \le \text{ROP}_m$
- Recommended quantity: $Q_m^{\text{order}} = \max(1, \max(2 \times M_m, \lceil 14 \times \bar{d}_m \rceil) - S_m^{\text{active}})$
- Recommends the lowest unit-cost distributor from invoices in the last 90 days; if none exists for the medicine, the current engine falls back to older invoice history. A null recommendation requires the operator to choose a supplier.

#### `GET /api/v1/procurement/purchase-orders` and `POST /api/v1/procurement/purchase-orders`
- `GET`: Lists issued purchase orders.
- `POST`: Protected by `JwtAuthGuard`, `RolesGuard('PHARMACIST')`, and `ActiveSipaGuard`. If the pharmacist holds an expired license or no SIPA number, the request is rejected with **`403 Forbidden`**. If active, creates the order with a unique `SP-YYYY-NNNN` number assigned under a transaction advisory lock, then attempts SMTP delivery. Successful delivery returns `SENT_EMAIL` and `emailSentAt`; a failed SMTP attempt returns the saved order as `ISSUED`, without claiming delivery. Duplicate medicine lines are rejected with `400`.

#### `POST /api/v1/procurement/purchase-orders/:id/resend`
Requires a pharmacist with active SIPA. Retries SMTP delivery for the existing `ISSUED` order, preserving its ID and SP number. Requests for an already sent or received order return the existing status without another email. Concurrent retry requests are serialized. SMTP delivery and database persistence cannot form one atomic transaction: a server crash after SMTP accepts an email can still require manual delivery reconciliation.

#### `POST /api/v1/notifications/near-expiry-digest`
Scans for batches with remaining shelf life under 90 days and dispatches a summary digest to pharmacy management.


## 4. Supplier marketplace

Owners and pharmacists can query the directory at `GET /api/v1/marketplace/suppliers` and browse products at `GET /api/v1/marketplace/catalog`. The active offers endpoint, `GET /api/v1/marketplace/offers`, requires a `medicineId`. A reference snapshot has its own endpoint, `GET /api/v1/marketplace/reference-snapshot`. A catalog entry needs an active offer before it can be ordered.

`POST /api/v1/marketplace/selections/validate` checks the selected offers before the request proceeds. Review, issuance, email retry, and receipt use the procurement routes in the [shared contract](../shared/api-contracts.ts). Issuance requires a pharmacist with an active SIPA.

## 5. Bounds and runtime configuration

- Invoice and sale carts permit 1 to 200 lines. A medicine permits 1 to 20 UOM rows. Quantity and UOM multiplier inputs are capped at 1,000,000; computed base quantity cannot exceed 2,147,483,647. Whole-Rupiah UOM prices fit PostgreSQL integer storage. Totals and cash payments must remain safe JavaScript integers.
- Purchase-order `estimatedUnitCost` is a nonnegative decimal string with at most 10 integer digits and 4 decimals. Scientific notation, `NaN`, `Infinity`, and negative values are rejected with `400`.
- Global API throttling permits 300 requests per minute per tracker. Register/login permit 10 requests per minute and refresh permits 30; isolated tests skip throttling.
- Production requires nondefault access and refresh secrets of at least 32 characters, an explicit database URL, and explicit HTTPS CORS origins. Development sample secrets are rejected in production. Browser tokens still use bearer authentication; this reference does not claim HttpOnly-cookie protection.
- Uploads use `UPLOAD_DIR` or the local `uploads` directory. Accepted content receives a canonical `.jpg`, `.png`, `.webp`, or `.pdf` extension based on its verified signature, regardless of its submitted filename. Signature checks do not constitute a full image decoder or malware scan.
