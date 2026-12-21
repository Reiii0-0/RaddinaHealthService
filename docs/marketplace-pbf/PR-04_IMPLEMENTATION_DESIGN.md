# PR-04 Marketplace PBF: review, issuance, and email recovery

## Scope and boundaries

Connect the validated PR-03 selections to a purchase request, with one purchase order per PBF. The pharmacist reviews the draft and server-calculated subtotals, issues the purchase orders, and can reopen the request and its orders after a reload. The system records email delivery results for each order. Invoice receipt and stock changes remain in PR-05.

Source contracts: `docs/reports/marketplace-pbf-mvp/KONTRAK_REVIEW_DAN_PENERBITAN_SP_TAHAP_4.md`, the Stage 4–5 backlog, and the Stage 3 selection contract.

## Caller and data model

```text
POST /api/v1/procurement/marketplace-requests/review
GET  /api/v1/procurement/marketplace-requests/reviews/:token
POST /api/v1/procurement/marketplace-requests/issue
GET  /api/v1/procurement/marketplace-requests
GET  /api/v1/procurement/marketplace-requests/:requestId
POST /api/v1/procurement/purchase-orders/:purchaseOrderId/resend
```

- A review accepts `origin`, the base-unit requirements, and offer versions with package quantities. The server reloads PBF, product name, price, multiplier, package contents, and subtotal from the catalog snapshot and recalculates each value.
- The server stores a random review-token hash with the review snapshot and its owner. A GET request using the token restores the page after a reload without accepting client-side changes.
- Issuance uses an `Idempotency-Key`. Each attempt stores a payload hash. The system links the request, requirement rows, PBF group status, purchase order, and purchase-order line snapshots before attempting email delivery.
- `marketplace_purchase_requests` groups requirements. `marketplace_purchase_request_requirements` provides stable identities for PR-05. `marketplace_purchase_request_groups` stores each PBF outcome and purchase-order ID. Purchase-order lines store the requirement FK, offer version, package quantity, package label, package contents, and price per package.
- `marketplace_purchase_issue_attempts` records replays and follow-up confirmations. `marketplace_purchase_email_attempts` records each resend with its key, hash, status, timestamp, result code, and 60-second lease. If a lease expires during an active attempt, the system changes the status to `DELIVERY_UNKNOWN` and rejects a retry to avoid possibly sending the email twice.
- The received quantity is zero in PR-04. The unordered quantity equals the requirement minus the quantity on issued purchase orders. The outstanding quantity remains equal to the ordered quantity until PR-05 links invoices.

## Design candidates

### A. Reuse the manual purchase-order flow without a dedicated boundary

Call `createPurchaseOrder` once per PBF, then save the marketplace relationship and attempt email delivery as in the existing flow. This requires fewer changes. However, replaying an `ISSUED` order could send another email, while separate purchase-order and group writes could allow duplicates.

### B. Generate purchase-order numbers and lines in MarketplaceService

Marketplace would create purchase orders directly, which makes it easy to save snapshots and group status at once. However, this duplicates purchase-order numbering, SIPA validation, medicine validation, and email rules already owned by Procurement.

### C. Orchestrate marketplace issuance through a dedicated Procurement service boundary

Marketplace stores review tokens, requirements, allocations, and idempotent attempts. `PurchaseOrdersService` adds a marketplace-specific internal operation that reuses the existing purchase-order number generator and validation, then saves the purchase order, line snapshots, and group link in one transaction without sending email automatically. The existing manual purchase-order callers retain their current flow. The same service sends marketplace email through a recorded attempt.

## Decision

Choose C. This keeps purchase-order numbering and validation under one owner while giving the marketplace the state it needs to prevent duplicate purchase orders and emails. Email is always attempted after the purchase-order transaction commits. An issuance replay reads the stored result and does not call SMTP. A resend opens a new attempt only after a definite failure. An unknown result or an active delivery blocks another send.

Issue-time offer checks revalidate each group against its latest immutable offer version. A changed group enters `REVIEW_REQUIRED`, while other groups proceed. A follow-up review recalculates the remaining requirements, excludes PBFs that already have a purchase order, and uses a new token and issuance key.

## Transaction sequence

1. Review reads offer versions, active mappings, the catalog, suppliers, and requirements from one snapshot. An initial review can proceed only with complete allocations. The server saves the snapshot before returning a token.
2. Issuance locks the idempotency key, checks for a replay before checking the token status, then locks the token and request. Reusing a key with different content returns 409. Reusing a confirmed token with a different key also returns 409.
3. Issuance creates or reuses one request and its requirement rows. Each supplier group has one unique row and at most one `purchaseOrderId`.
4. The system revalidates each group. A valid group creates its purchase order and line metadata in a Procurement transaction. A stale group is saved as `REVIEW_REQUIRED`. A technical error before order creation is saved as `ISSUE_FAILED`.
5. After saving the purchase order, the system records an email attempt as `IN_PROGRESS` with a 60-second lease before calling SMTP. An accepted SMTP response sets `SENT`. An explicit rejection sets `FAILED`. A timeout, an error without evidence of rejection, or an expired lease sets `DELIVERY_UNKNOWN`. A replay does not resend email. The system may retry `FAILED` with a new key. It must not retry `DELIVERY_UNKNOWN` automatically.
6. Request lists and details calculate summaries from saved requirements and purchase orders, rather than browser state. Email status and product-receipt progress use separate fields.

## User interface

The PBF marketplace provides an SP draft review page after complete allocation validation. The review token appears in the URL so the page can reopen after a reload, including follow-up reviews linked to an earlier request. The confirmation page shows each PBF purchase-order number and email result, and stays visible until the response reaches a terminal state. `Pesanan terbaru` groups purchase orders under one request and distinguishes orders that are not issued, email failures, sent emails, and quantities awaiting receipt. Below 1024 pixels, the package and price details stack vertically so horizontal scrolling does not hide the subtotal. The interface follows the current Marketplace and Defekta visual patterns and uses specific action labels.

## PR-04 verification

- The existing manual purchase-order flow still passes.
- A 60/40 review calculates Rp1.200.000 + Rp840.000 = Rp2.040.000.
- Both unique purchase orders can be reopened. Stock remains zero, and replaying issuance does not send another email.
- Cashiers and pharmacists without active SIPA cannot issue purchase orders.
- Changing PBF B's offer version preserves PBF A's allocation and marks B for review. The follow-up review calculates Rp22.000 × 40 = Rp880.000.
- SMTP success, definite rejection, a single-order retry, retry replay, and unknown delivery results retain separate statuses.
- TypeScript, E2E and coverage, the build, the Impeccable detector, and headless Chromium UI checks are run. Tests use only a test database and synthetic SMTP.
- The PR-04 migration is applied to a temporary database with the PR-03 schema. The PR-04 Drizzle schema is then reconciled against that database.

## Evidence boundary

PR-04 does not email real PBFs, receive invoices, change stock, or claim a performance budget before measuring against an equivalent baseline.
