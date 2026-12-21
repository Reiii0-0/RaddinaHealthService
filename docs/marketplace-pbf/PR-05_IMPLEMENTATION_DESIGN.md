# PR-05: Receiving invoices against marketplace purchase orders

## Scope

Receive invoices against a marketplace purchase order, including partial receipts, multiple batches on one invoice, remaining-quantity progress in Pesanan terbaru, and retries that do not duplicate stock. Manual invoices continue through the separate `POST /api/v1/invoices` route.

## Testable acceptance criteria

Given a requirement for 100 boxes, purchase order A for 60 boxes, purchase order B for 40 boxes, and 100 tablets per box:

1. The purchase-order A context shows 60 boxes remaining. The new invoice quantity field is blank.
2. Receiving an invoice for 45 boxes adds 4,500 tablets to stock. A has 15 boxes remaining, B has 40 remaining, and the total outstanding quantity is 55.
3. Replaying the same payload with the same `Idempotency-Key` returns the same invoice. It creates no new batch, invoice line, or stock card.
4. A separate invoice for 15 boxes brings total stock additions to 6,000 tablets. A is complete, B has 40 boxes remaining, and the total outstanding quantity is 40.
5. Two concurrent submissions that each exceed the remaining quantity cannot make the received quantity exceed the purchase-order quantity.
6. A regression test confirms that the manual invoice flow still adds stock once without a purchase-order link.
7. The UI opens the form from Pesanan terbaru, displays the purchase-order snapshot and current progress, and lets one purchase-order line be split across several batches.

## Data model

- `pbf_invoices.purchase_order_id` is nullable. It points to the source purchase order for marketplace receipts.
- `pbf_invoice_items.purchase_order_item_id` is nullable. It links each batch receipt to its source purchase-order line.
- A receipt-attempt table stores the unique idempotency key, normalized payload hash, purchase order, resulting invoice, and progress at commit time.
- Existing purchase-order lines hold snapshots of quantity, package name, conversion factor, and offer price. Catalog changes after issuance do not alter these snapshots. Receipt rejects snapshots that no longer match the active conversion.
- The system calculates progress from invoice lines linked to purchase-order lines. Email, payment, and sales status do not affect receipt progress.

Example receipt request: `invoiceNumber`, `invoiceDate`, `dueDate`, and `items[]` containing `purchaseOrderItemId`, `batchNumber`, `expiryDate`, `qtyInUom`, and `purchasePricePerUom`. The server reads the supplier, medicine, unit, and conversion factor from the saved purchase order.

## Architecture decisions

1. **InvoicesService remains the owner of stock posting.** Moving batch and stock-card writes into ProcurementService would create two owners for stock transactions. Receipt validates the purchase order, then uses the existing invoice-posting flow.
2. **The receipt controller lives in InvoicesModule under a Procurement route.** InvoicesModule does not import ProcurementModule, which avoids a module cycle. The route follows the `/api/v1/procurement/purchase-orders/:id/receipts` contract.
3. **Idempotency replays stored results.** A transaction lock on the key and payload hash makes a replay return the invoice ID and progress captured at posting time. Reusing a key with a different payload returns a conflict. The invoice, lines, batches, stock cards, purchase-order links, and retry result commit together.
4. **Locks use a stable order.** Acquire the receipt key, invoice-number key, purchase-order lines sorted by ID, then medicine rows sorted by ID. Sum the quantities across every batch for each purchase-order line before checking the remaining quantity.
5. **The existing invoice page owns the UI.** `?purchaseOrderId=` opens the context from Pesanan terbaru. The supplier and product snapshots are locked. Actual quantities start blank. The staff member can correct the actual price and add several batches to one purchase-order line.
6. **The request summary aggregates receipts per supplier.** Each purchase-order group calculates received and outstanding quantities from linked invoice lines. Receiving 45 + 15 boxes against PBF A does not close PBF B's remaining quantity.
7. **Retry attempts persist until the outcome is known.** The tab saves the payload and `Idempotency-Key` in `sessionStorage` before POST. It removes the key only after a successful response passes shape validation or the server returns a definite transaction rejection. A 401/403 response, network failure, truncated 2xx response, or key conflict retains the attempt.
8. **Staff can resolve batch-expiry conflicts.** A rejection because an existing batch number has a different expiry date returns `RECEIPT_BATCH_CONFLICT`. The UI reopens the fields, and a new key is created after the staff member corrects the data.
9. **The server rejects blank prices.** Implicit numeric conversion must not turn an empty string into a price of Rp0. An explicit zero remains valid.

## Worklist and evidence

1. Add the schema, constraints, and shared contracts. Reconcile Drizzle against every current column.
2. Add the receipt-context GET endpoint, OWNER/PHARMACIST access validation, idempotent receipt POST, and progress to request and invoice-detail queries.
3. Add the action from Pesanan terbaru, purchase-order context, multi-batch input, safe retry, and progress refresh. Track each panel by purchase-order key. Remove only the attempt whose key matches the response.
4. Add behavioral tests for 45 + replay + 15, multiple batches, payload/key/invoice-number/expiry conflicts, blank prices, quantity overflow, items from another purchase order, changed conversions, access control, rollback, concurrency, and manual-invoice regression.
5. Run typecheck, build, backend suite, migration from the PR-04 baseline, the Impeccable detector, and headless UI checks at 1440×900, 1280×800, and 768×1024. Record any evidence that could not be produced.

## Decision record

The detailed decisions and verification results are recorded in sequence in `docs/marketplace-pbf/decisions.tsv`.
