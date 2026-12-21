# Business rules

Every rule below is enforced in code. File references point to the implementation.

Notation: $S_m^{\text{active}}$ is the dispensable stock of medicine $m$ in base units, $M_m$ is its minimum stock (`min_stock_base_unit`), and "today" is the business date in `Asia/Jakarta` ([`timezone.ts`](../backend/src/common/timezone.ts)).

## 0. Business date and money

- All business date comparisons (expiry, SIPA validity, due dates, reports) use `Asia/Jakarta`, never the server or browser timezone.
- A batch is dispensable when `current_stock > 0` and `expiry_date > today`. A batch that expires today is already expired.
- Whole Rupiah values are stored as `integer` or `bigint`. Cost per base unit is `numeric(14,4)`. Totals and cash amounts must stay within JavaScript safe integers.

## 1. FEFO dispensing

Implementation: [`fefo.engine.ts`](../backend/src/modules/sales/fefo.engine.ts), [`sales.service.ts`](../backend/src/modules/sales/sales.service.ts).

```mermaid
flowchart TD
    A["Cart lines + pricing tier"] --> B["Resolve UOM multiplier and official price<br/>from medicine_uom_conversions"]
    B --> C["Lock medicine IDs in sorted order,<br/>then lock eligible batch rows (FOR UPDATE)"]
    C --> D["Order batches by expiry_date, created_at, id"]
    D --> E{"Enough dispensable<br/>stock for every line?"}
    E -- "No" --> F["Roll back, return 422<br/>with same-ingredient alternatives"]
    E -- "Yes" --> G["Allocate earliest-expiring lots first,<br/>split across lots when needed"]
    G --> H{"amountPaid >= total?"}
    H -- "No" --> I["Roll back, return 400 with the shortfall"]
    H -- "Yes" --> J["Deduct batches, write sale, items, allocations,<br/>and OUT_SALE stock cards"]
    J --> K["Return receipt data from the committed rows"]
```

Rules:

1. The preview endpoint runs the same allocation in memory and writes nothing. Lines share one reservation budget per batch, so two lines cannot claim the same units.
2. Prices always come from the catalog for the selected tier (`REGULAR` or `PARTNER`). The client never sets a price.
3. Optional guards stop silent price drift: `expectedMultiplierToBase` and `expectedUnitSellingPrice` per line, and `expectedTotal` for the cart. Any mismatch returns `409` before stock changes.
4. `idempotencyKey` (1 to 128 characters, body or `Idempotency-Key` header) is scoped to the cashier and stored with a SHA-256 fingerprint of the payload. A retry with the same payload returns the original sale. The same key with a different payload returns `409`. Concurrent retries serialize on a PostgreSQL advisory lock.
5. Each allocation stores snapshots of batch number, expiry date, and unit cost, so later catalog or lot edits never rewrite history.
6. Carts hold 1 to 200 lines. Receipt numbers look like `TRX-<date>-<suffix>`.
7. A cashier reads only their own sales. Cost snapshots are hidden from cashier responses.

Alternatives returned with a `422` are catalog matches by `active_ingredient`. A pharmacist must confirm clinical suitability.

## 2. Multi-UOM and pricing

Implementation: [`medicines.service.ts`](../backend/src/modules/medicines/medicines.service.ts).

- A medicine has one base unit (for example `Tablet`) and 1 to 20 packaging rows. One row must use the base unit with multiplier `1`.
- Quantity in base units is $q_{\text{base}} = q_{\text{uom}} \times \text{multiplierToBase}$, capped at 2,147,483,647.
- Each row has a regular price and a partner price in whole Rupiah.
- The base unit cannot change once any batch, stock card, invoice, sale, or purchase order references the medicine.
- Deleting a medicine removes it only when nothing references it. Otherwise it is deactivated (`is_active = false`).
- Photos accept JPEG, PNG, or WebP up to 5 MB, checked by magic bytes, and are stored under `uploads/medicines`.

## 3. Invoice intake and lot cost

Implementation: [`invoices.service.ts`](../backend/src/modules/invoices/invoices.service.ts).

For each invoice line:

$$\text{receivedBaseQty} = \text{qtyInUom} \times \text{multiplierToBase}$$

$$\text{costPricePerBaseUnit} = \frac{\text{purchasePricePerUom}}{\text{multiplierToBase}} \quad (\text{4 decimals})$$

- The batch is created, or incremented when `(medicine, batch number, supplier)` already exists. Receiving the same lot with a different expiry date returns `409` and rolls back the whole invoice.
- When a lot is topped up, its cost becomes the weighted mean of the remaining stock value and the incoming value, rounded to 4 decimals. Stored invoice and sale snapshots do not change.
- Every receipt appends an `IN_INVOICE` row to `stock_cards` with the balance returned by the database.
- An invoice has a due date and a payment status (`UNPAID` or `PAID`). Scans (PDF, JPEG, PNG, WebP, up to 5 MB) are attached in a separate step, so a failed upload never blocks saving the invoice.
- Scans are stored under `uploads/invoices` and are readable only through `GET /api/v1/invoices/:id/scan` for `OWNER` and `PHARMACIST`.

## 4. Pareto ABC classification

Implementation: [`pareto.engine.ts`](../backend/src/modules/analytics/pareto.engine.ts).

Medicines are ranked by gross revenue $R_{(k)}$ over a window of `days` (default 90, allowed 1 to 3,650). Ties break by quantity sold, then SKU. With $C_{k-1}$ as the cumulative revenue share before item $k$:

| Class | Condition |
| :---: | :--- |
| **A** | $R_{(k)} > 0 \land C_{k-1} < 0.80$ |
| **B** | $R_{(k)} > 0 \land 0.80 \le C_{k-1} < 0.95$ |
| **C** | $C_{k-1} \ge 0.95 \lor R_{(k)} = 0$ |

Using $C_{k-1}$ guarantees that a single dominant item still lands in class A. The recalculate endpoint persists the result to `medicines.pareto_class`.

## 5. Defekta reorder book

Implementation: [`defekta.engine.ts`](../backend/src/modules/procurement/defekta.engine.ts).

$$\bar d_m = \frac{Q_{m,30}}{30} \qquad \text{ROP}_m = \max\left(M_m,\ \lceil 7\,\bar d_m \rceil\right)$$

A medicine enters the book when $\text{ROP}_m > 0$ and $S_m^{\text{active}} \le \text{ROP}_m$. The suggested quantity is:

$$Q_m^{\text{order}} = \max\left(1,\ \max\left(2M_m,\ \lceil 14\,\bar d_m \rceil\right) - S_m^{\text{active}}\right)$$

$Q_{m,30}$ is the base quantity sold in the last 30 days. The suggested supplier is the one with the lowest unit cost in recent invoices (last 90 days, falling back to older history). When no history exists the operator chooses a supplier.

## 6. SIPA gate and purchase orders

Implementation: [`active-sipa.guard.ts`](../backend/src/common/guards/active-sipa.guard.ts), [`purchase-orders.service.ts`](../backend/src/modules/procurement/purchase-orders.service.ts).

```mermaid
stateDiagram-v2
    [*] --> ISSUED: pharmacist with active SIPA issues SP-el
    ISSUED --> SENT_EMAIL: SMTP accepts the message
    ISSUED --> ISSUED: SMTP fails, resend later
    SENT_EMAIL --> [*]
```

- Only `PHARMACIST` can issue or resend. The account must have a SIPA number and `sipa_expiry_date > today`. Otherwise the API returns `403`.
- The SP number follows `SP-YYYY-NNNN` and is assigned under a transaction advisory lock. The pharmacist's SIPA number is stored on the order as a snapshot.
- One order targets one supplier. The Defekta screen issues one order per selected supplier group. A request with duplicate medicine lines is rejected with `400`.
- `idempotencyKey` plus a SHA-256 hash of the pharmacist, supplier, sorted items, and notes make retries safe. Same key and payload returns the existing order. Same key and a different payload returns `409`.
- A failed SMTP attempt leaves the order as `ISSUED` and never claims delivery. Resending an order that is already `SENT_EMAIL` sends nothing new. A crash between SMTP acceptance and the database write can still require manual reconciliation.
- Mail goes to the SMTP host in `SMTP_HOST`. The bundled Mailpit only captures messages.

## 7. Financial report

Implementation: [`analytics.service.ts`](../backend/src/modules/analytics/analytics.service.ts). Default period is the last 30 days, maximum 366 days, in `Asia/Jakarta`.

| Figure | Definition |
| :--- | :--- |
| Revenue | Sum of sale item subtotals in the period |
| Cost of goods sold | $\sum \text{allocatedBaseQty} \times \text{unitCostPriceSnapshot}$ |
| Gross profit | Revenue minus cost of goods sold |
| Gross margin | Gross profit divided by revenue, in percent, 2 decimals |
| Purchases | Sum of supplier invoice totals dated in the period |
| Expenses | Sum of recorded `expense_entries` dated in the period |
| Result after recorded expenses | Gross profit minus expenses |
| Unpaid and overdue invoices | Unpaid invoices, and those past due date at the end of the period |

The result is an operating view from recorded data only. It is not an accounting statement or a tax report.

## 8. Alerts

Implementation: [`notifications.controller.ts`](../backend/src/modules/mail/notifications.controller.ts).

| Alert | Condition | Visible to |
| :--- | :--- | :--- |
| `OUT_OF_STOCK` | Active stock is 0 | All roles |
| `LOW_STOCK` | $0 < S^{\text{active}} \le M$ | All roles |
| `NEAR_EXPIRY` | Positive stock expiring in 1 to 90 days | All roles |
| `UNPAID_INVOICE` | Unpaid supplier invoices, urgent when past due | Owner, pharmacist |
| `SIPA_EXPIRY` | Pharmacist SIPA expired or expiring within 30 days | Owner |

## 9. Authentication and sessions

Implementation: [`auth.service.ts`](../backend/src/modules/auth/auth.service.ts).

- RHS hashes passwords with Argon2. Public registration creates an `OWNER` account and its first outlet. The API rejects role and SIPA fields in a registration request.
- Access tokens last 15 minutes. Refresh tokens last 7 days, are stored as hashes, and rotate on every use through one conditional `UPDATE ... RETURNING`. A reused token returns `401`.
- Logout revokes all active refresh tokens of the user. Refresh and logout share a per-user advisory lock so a racing refresh cannot outlive logout.
- Pharmacists and cashiers enroll through outlet invitations. The `demo_open` mode shows seeded account shortcuts. The default production mode, `owner_managed`, hides those shortcuts.
- Throttling: 300 requests per minute per client overall, 10 per minute for login and register, 30 per minute for refresh.
