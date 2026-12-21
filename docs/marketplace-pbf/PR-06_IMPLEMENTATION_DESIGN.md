# PR-06: Verifying the marketplace flow through checkout

## Scope

PR-06 completes PBF marketplace E2E verification. It adds sales behavior checks for stock received in PR-05, plus a headless Brave browser harness that prepares local data and captures UI evidence. The scenario uncovered and fixed a checkout UI issue: a modal effect cleared the receipt after the successful response reset the attempt key. No database schema or API contract changed.

## Acceptance criteria

The criteria pass when the following conditions are proven against a temporary local database:

1. The system publishes two PBF offers for a requirement of 100 boxes, then accepts allocation A 60 and B 40.
2. Two purchase orders are issued. Receiving 45 and then 15 boxes for PBF A adds 6,000 tablets to stock, while PBF B still has 40 boxes outstanding.
3. The cashier sells one box (100 tablets) from received stock. The FEFO preview and checkout use the prices and conversion factors confirmed by the server.
4. The checkout response references the same batch shown in the preview. The transaction has one receipt, and the stock card records one 100-tablet issue.
5. PBF A has exactly 5,900 tablets after the sale, while total invoice receipts remain 6,000 tablets. Replaying the same checkout key creates no second transaction or stock card.
6. The browser scenario runs with `/usr/bin/brave` and `headless: true`. Screenshots show the offers, review, orders, partial and complete receipts, checkout, receipt, and stock card.
7. Typecheck, build, all E2E tests and coverage, and the Impeccable check pass on the merged revision. The runner must use only loopback application URLs and databases. SP emails are accepted only by a local SMTP sink.

## Work sequence and checkpoints

1. **Grounding.** Use `shared/api-contracts.ts` as the source for the checkout contract. Use `backend/src/db/schema.ts` for transaction, batch, allocation, and stock-card fields. Avoid edits to the shared contract or schema.
2. **API scenario.** Add checkout to the existing 45 + 15 receipt test because each `beforeEach` clears the data. Compare checkout FEFO allocation with the preview, then verify stock and stock-card entries.
3. **Browser harness.** Run fixtures against a temporary database with a validated PostgreSQL address and no query overrides. Bind the backend and Vite to `127.0.0.1`, run the UI in headless Brave, and save a screenshot for each stage in `docs/marketplace-pbf/evidence/pr06/`.
4. **Pre-merge verification.** Run targeted tests, the Impeccable visual lint, build, typecheck, and an independent review. Then open and merge the `marketplace-pbf-pr06` pull request.
5. **Post-merge verification.** Run the full suite on `main` and repeat the headless screenshot run with a new temporary database. Compare the evidence against the acceptance criteria.

### Throughput checkpoint

- **Blocking step:** Inspect the checkout contract, FEFO order, stock-card format, and local database guard before changing tests or starting the stack.
- **Independent work:** The backend tests and screenshot harness use separate files. The parent integrates the changes, runs local verification, and reviews the diff.
- **Shared mutable state:** All work uses the `marketplace-pbf-pr06` branch and worktree. The database uses the `rhs_test_` prefix and is dropped after each run. Screenshots go to a temporary directory first and enter the project evidence folder only after all ten images are present.
- **Smallest safe decomposition:** One backend integration test and one headless Brave harness. Runtime changes are limited to checkout receipt-state storage and the host bind option. No new module or database migration is added.

## Screenshot manifest

The screenshots capture application data rather than mockups:

- `00-impor-csv-mapping.png`: Original CSV rows after medicine and package mapping in the import UI.
- `01-marketplace-offers.png`: PBF A and B offers in the catalog.
- `02-review-60-40.png`: Review for 100 boxes allocated 60/40.
- `03-pesanan-terbaru.png`: Two issued purchase orders, with group details A 0/60 and B 0/40 expanded.
- `04-terima-45-sisa-15-40.png`: A progress at 45/60, 15 remaining for A, and 40 still outstanding for B.
- `05-terima-faktur-lengkap-a60.png`: A's second invoice saved. The invoice page shows 60/60 across two receipts of 45 + 15.
- `06-pesanan-lengkap-a60-b40.png`: After A is complete, Pesanan terbaru shows A 60/60 and B 0/40.
- `07-kasir-keranjang.png`: One box, a verified total, and sufficient stock in the cashier's cart.
- `08-struk-kasir.png`: Successful payment and receipt number.
- `09-kartu-stok-setelah-jual.png`: Stock card with the invoice receipt and sale issue.

## Results and evidence limits

### Before merge

- `marketplace-purchase-orders.e2e-spec.ts`: 8/8 tests passed against a temporary database.
- Brave 158 headless ran the UI flow from upload, mapping, and publication of both PBF CSV files through the stock card. Ten screenshots were saved in `docs/marketplace-pbf/evidence/pr06/`.
- The scenario allocated 60/40 between PBF A and B. PBF A received 45 then 15 boxes. PBF B remained at 0/40. A cashier bought one box (100 tablets). Stock increased by 6,000 tablets, decreased by 100 tablets, and ended at 5,900 tablets.
- Screenshots were captured at 1440×900. Overflow checks passed for each captured state at 1440×900, 1280×800, and 768×1024.
- The runner rejects URLs with query strings or fragments, non-loopback hosts, source databases other than `/raddina_health_db`, and protocols other than PostgreSQL. The backend and Vite bind only to `127.0.0.1`.
- If Brave fails, the previous screenshots remain intact. The new set is copied from staging only after all ten images exist.
- The `rhs_test_pr06_visual_*` database, temporary uploads, and local server processes are removed after the run. The SP email is accepted by a local SMTP sink using the `.invalid` domain.

### Screenshots from the run

| File | Evidence |
| --- | --- |
| `00-impor-csv-mapping.png` | The CSV appears in the preview after medicine and package mapping. |
| `01-marketplace-offers.png` | Two offers are available. The 10,000-tablet requirement is split into 6,000 and 4,000 tablets. |
| `02-review-60-40.png` | The draft review shows 60 boxes and 40 boxes, totaling Rp2.040.000. |
| `03-pesanan-terbaru.png` | Two purchase orders are issued. Expanded details show A 0/60 and B 0/40. |
| `04-terima-45-sisa-15-40.png` | After the first invoice, A has 45 received and 15 outstanding. B still has 40 outstanding. |
| `05-terima-faktur-lengkap-a60.png` | A's second invoice is saved. The invoice page shows 60/60 across two invoices of 45 + 15. |
| `06-pesanan-lengkap-a60-b40.png` | After A is complete, Pesanan terbaru shows A 60/60 and B 0/40. |
| `07-kasir-keranjang.png` | The cashier's cart contains one box at the server-verified price. |
| `08-struk-kasir.png` | The receipt shows one box, 100 tablets from the received lot, and Rp1.000. |
| `09-kartu-stok-setelah-jual.png` | The stock card records an issue of 100 tablets and a balance of 5,900 tablets. |

Both PBF CSV files, package mappings, and publication ran through the UI. The tests did not email external PBFs. Visual testing used a local SMTP sink. Backend tests used an email mock.
