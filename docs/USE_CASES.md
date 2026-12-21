# Use cases

This document lists the actors, the use cases the application implements, who may run each one, and the main flows. Every use case maps to implemented endpoints in [API_spec.md](API_spec.md) and to a test group in [TESTING.md](TESTING.md).

## Actors

| Actor | Description |
| :--- | :--- |
| **Cashier** (`CASHIER`) | Front-counter staff who sell medicines |
| **Pharmacist** (`PHARMACIST`) | Licensed pharmacist (apoteker) who runs catalog, stock, and purchasing |
| **Owner** (`OWNER`) | Pharmacy owner who manages staff, roles, and SIPA data and reviews reports |
| **Supplier** (PBF) | External distributor. Receives purchase orders by email and does not log in |

## Use case diagram

```mermaid
flowchart LR
    CSH(["Cashier"])
    PHA(["Pharmacist"])
    OWN(["Owner"])
    SUP(["Supplier (email)"])

    subgraph SYS["Raddina Health Service"]
        UC01("UC-01 Register and sign in")
        UC02("UC-02 Manage staff roles and SIPA")
        UC03("UC-03 Manage catalog and Multi-UOM prices")
        UC04("UC-04 Record supplier invoice and scan")
        UC05("UC-05 Review stock cards and batches")
        UC06("UC-06 Sell at the POS with FEFO")
        UC07("UC-07 Review Pareto ABC analytics")
        UC08("UC-08 Review Defekta reorder book")
        UC09("UC-09 Issue electronic purchase order")
        UC10("UC-10 Record expenses and read financial report")
        UC11("UC-11 Receive alerts and near-expiry digest")
    end

    CSH --- UC01
    CSH --- UC06
    CSH --- UC11
    PHA --- UC01
    PHA --- UC03
    PHA --- UC04
    PHA --- UC05
    PHA --- UC06
    PHA --- UC07
    PHA --- UC08
    PHA --- UC09
    PHA --- UC10
    PHA --- UC11
    OWN --- UC01
    OWN --- UC02
    OWN --- UC03
    OWN --- UC04
    OWN --- UC05
    OWN --- UC06
    OWN --- UC07
    OWN --- UC08
    OWN --- UC10
    OWN --- UC11
    UC09 -.-> SUP
    UC11 -.-> SUP
```

The near-expiry digest goes to the recipient given in the request, or to the caller's own email when none is given. The supplier only receives purchase order emails.

## Permission matrix

| Use case | Cashier | Pharmacist | Owner |
| :--- | :---: | :---: | :---: |
| UC-01 Register and sign in | yes | yes | yes |
| UC-02 Manage staff roles and SIPA | no | no | yes |
| UC-03 Browse catalog | yes | yes | yes |
| UC-03 Create, edit, deactivate medicine, categories, suppliers, photos | no | yes | yes |
| UC-04 Invoices and scans | no | yes | yes |
| UC-05 Stock cards and batches | no | yes | yes |
| UC-06 Preview FEFO and check out | yes | yes | yes |
| UC-06 Read sales | own only | all | all |
| UC-07 Pareto analytics and recalculation | no | yes | yes |
| UC-08 Defekta book | no | yes | yes |
| UC-09 Issue or resend purchase order | no | yes, active SIPA only | no |
| UC-09 Read purchase orders | no | yes | yes |
| UC-10 Expenses and financial report | no | yes | yes |
| UC-11 Alert bell | yes | yes | yes |
| UC-11 Send near-expiry digest | no | yes | yes |

The server enforces this matrix with `JwtAuthGuard`, `RolesGuard`, and `ActiveSipaGuard`. The front end hides screens the role cannot use, and a direct URL to a blocked screen shows an access explanation with a way back.

## Use case details

### UC-01 Register and sign in

| | |
| :--- | :--- |
| **Actors** | Any staff member |
| **Preconditions** | The user has an account, an owner registration form, or a valid staff invitation |
| **Main flow** | 1. The sign-in page reads `GET /auth/config` to decide whether to display demo account shortcuts. 2. The user submits email and password. 3. The API verifies the Argon2 hash and returns an access token (15 min) and a refresh token (7 days). 4. The app refreshes the session silently on `401` and rotates the refresh token. |
| **Alternative flows** | Public registration requires a pharmacy name. Pharmacists and cashiers need an owner invitation. Duplicate email returns `409`. Invalid credentials return `401`. Login and registration each allow up to 10 requests per minute |
| **Result** | A signed-in session. Owners can select or create an outlet. Invited staff are assigned to the outlet that issued the invitation |

### UC-02 Manage staff roles and SIPA

| | |
| :--- | :--- |
| **Actor** | Owner |
| **Main flow** | The owner invites a pharmacist or cashier to an outlet. For an existing user, the owner can manage the role, SIPA number, and SIPA expiry date |
| **Rules** | A `PHARMACIST` can issue purchase orders only while the SIPA number exists and the expiry date is after today (Jakarta) |

### UC-03 Manage catalog and Multi-UOM prices

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner (write). All roles (read) |
| **Main flow** | Search by name, SKU, or active ingredient. Filter by category, classification, Pareto class, active flag, and stock status. Create or edit a medicine with packaging rows and two price tiers. Upload a photo |
| **Alternative flows** | Photos over 5 MB return `413`. Files with the wrong signature return `400`. Deleting a referenced medicine deactivates it instead |

### UC-04 Record supplier invoice and scan

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner |
| **Main flow** | Choose supplier and invoice details. Add medicine lines with quantity, unit, lot number, expiry date, and purchase price. Save. Optionally attach a PDF or image scan. Open the scan later with **Lihat pindai** |
| **Result** | Lots are created or topped up, cost per base unit is computed, and `IN_INVOICE` stock cards are appended in one transaction |

### UC-05 Review stock cards and batches

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner |
| **Main flow** | Filter the ledger by medicine, lot, movement type, search text, and date range. The drawer on the catalog shows lots in FEFO order with expiry status |

### UC-06 Sell at the POS with FEFO

```mermaid
sequenceDiagram
    autonumber
    actor C as Cashier
    participant W as Web app
    participant A as API
    participant D as PostgreSQL

    C->>W: Search medicine (F1), add line, choose unit (F4) and tier (F2)
    W->>A: POST /sales/preview-fefo
    A->>D: Read eligible lots (no writes)
    A-->>W: Allocation per lot, totals, shortages, alternatives
    C->>W: Pay and print (F8), enter cash received
    W->>A: POST /sales/checkout (idempotencyKey, expected total)
    A->>D: BEGIN, lock medicines then lots (FOR UPDATE)
    A->>D: Allocate FEFO, deduct lots, insert sale, items, allocations, stock cards
    alt stock is short
        A-->>W: 422 with same-ingredient alternatives
    else payment is below total
        A-->>W: 400 with the shortfall
    else success
        A->>D: COMMIT
        A-->>W: 201 receipt data
        W-->>C: Print 80 mm receipt
    end
```

| | |
| :--- | :--- |
| **Actors** | Cashier, Pharmacist, Owner |
| **Alternative flows** | Price or packaging changed since the preview returns `409` and the app reloads the preview. A network retry with the same key returns the original receipt. Payment methods are `CASH`, `QRIS`, and `DEBIT` and are recorded only. No payment gateway is integrated |
| **Keyboard** | `F1` search, `F2` price tier, `F4` unit, `F8` pay, `Esc` close dialogs |
| **Mobile** | Search sits at the top, the cart is a single column, and a fixed bottom bar shows the total and **Lanjut bayar** |

### UC-07 Review Pareto ABC analytics

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner |
| **Main flow** | Pick a window of 7, 30, or 90 days. The page shows a ranked chart with medicine names, revenue, cumulative share, and A, B, C classes. Recalculating persists the class to the catalog |
| **Note** | Changing the window reloads only the Pareto tab. It never resets the Defekta draft |

### UC-08 Review Defekta reorder book

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner |
| **Main flow** | The book lists medicines at or below their reorder point with suggested quantity and supplier. The user selects lines and adjusts quantities and suppliers. The draft survives tab switches and reloads in the same browser session |

### UC-09 Issue electronic purchase order

```mermaid
sequenceDiagram
    autonumber
    actor P as Pharmacist
    participant W as Web app
    participant A as API
    participant D as PostgreSQL
    participant M as SMTP
    actor S as Supplier

    P->>W: Select Defekta lines, confirm issue
    W->>A: POST /procurement/purchase-orders (idempotencyKey per supplier)
    A->>A: JwtAuthGuard, RolesGuard(PHARMACIST), ActiveSipaGuard
    alt SIPA missing or expired
        A-->>W: 403 with recovery steps
    else allowed
        A->>D: Lock, check key and hash, assign SP-YYYY-NNNN, insert order and items
        A->>M: Send HTML purchase order
        alt SMTP accepts
            A->>D: status = SENT_EMAIL, email_sent_at
            M-->>S: Email with SP number and pharmacist SIPA
        else SMTP fails
            A-->>W: 201 with status ISSUED, resend available
        end
        A-->>W: Order data
    end
```

| | |
| :--- | :--- |
| **Actor** | Pharmacist with active SIPA |
| **Alternative flows** | With several suppliers selected, a failed group stays selected with its key, and succeeded groups are removed, so a retry never duplicates a committed order. **Resend** retries mail for an `ISSUED` order |

### UC-10 Record expenses and read financial report

| | |
| :--- | :--- |
| **Actors** | Pharmacist, Owner |
| **Main flow** | Record an expense with date, category, description, amount, and payment method. Pick a period (default last 30 days, maximum 366). The report shows revenue, cost of goods sold, gross profit and margin, purchases, expenses, unpaid and overdue supplier invoices, a daily trend, payment mix, and top products |

### UC-11 Receive alerts and near-expiry digest

| | |
| :--- | :--- |
| **Actors** | All roles (bell). Pharmacist and Owner (digest) |
| **Main flow** | The notification bell lists active alerts for the role. The digest scans lots expiring within 90 days and emails a summary to the `recipient` query value, or to the caller's own email when it is empty |

## Traceability

| Use case | Primary screens | Primary endpoints |
| :--- | :--- | :--- |
| UC-01 | `LoginPage`, `RegisterPage` | `/auth/config`, `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me` |
| UC-02 | `UsersSipaPage` | `/users`, `/users/:id/role` |
| UC-03 | `MedicinesPage` | `/medicines`, `/categories`, `/suppliers` |
| UC-04 | `PbfInvoicesPage` | `/invoices`, `/invoices/:id/scan` |
| UC-05 | `StockCardsPage`, stock drawer | `/inventory/batches`, `/inventory/stock-cards` |
| UC-06 | `PosCashierPage` | `/sales/preview-fefo`, `/sales/checkout`, `/sales` |
| UC-07, UC-08, UC-09 | `ParetoDefektaPage` | `/analytics/pareto`, `/procurement/defekta`, `/procurement/purchase-orders` |
| UC-10 | `FinancialReportsPage` | `/expenses`, `/analytics/financial-report` |
| UC-11 | `NotificationBell` | `/notifications`, `/notifications/near-expiry-digest` |
