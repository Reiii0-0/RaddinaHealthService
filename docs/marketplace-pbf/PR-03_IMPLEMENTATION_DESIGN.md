# PR-03 Marketplace publication design

## Goal and boundaries

Add publication review, immutable offer versions, current offer comparison, and read-only selection validation on top of PR-02. Defekta can open the comparison with a medicine and requested base quantity. PR-03 does not create a purchase order, send email, reserve supplier stock, or change RHS inventory. The existing direct purchase-order path stays available until PR-04 connects validated selections to SP review.

## Grounded shape

- PR-02 stores one active `supplier_products` mapping per PBF SKU and confirmed mapping snapshots on import rows. The CSV parser rejects duplicate supplier SKUs in an import. [Schema](../../backend/src/db/schema.ts) · [CSV parser](../../backend/src/modules/marketplace/offer-csv-parser.ts) · [Mapping projection](../../backend/src/modules/marketplace/offer-import-mapping.ts)
- Mapping confirmation serializes with `pg_advisory_xact_lock(hashtextextended(JSON.stringify(['marketplace-supplier-product', supplierId, supplierSku]), 0))`, then locks the active product and reads the medicine conversion. Publication must use the same SKU lock before comparing the review again. [MarketplaceService](../../backend/src/modules/marketplace/marketplace.service.ts)
- Medicine updates lock the medicine before replacing UOM conversions. Publication locks products and then medicine/catalog rows in stable order, matching the shared objects that can make a mapping stale. [MedicinesService](../../backend/src/modules/medicines/medicines.service.ts)
- Stage 3 requires the newest published version per PBF + supplier SKU to win before medicine and eligibility filtering. An expired latest version blocks selection; older valid versions never become a fallback. [Stage 3 contract](../../docs/reports/marketplace-pbf-mvp/KONTRAK_PUBLIKASI_DAN_MARKETPLACE_TAHAP_3.md)

## Design candidates

### A. Append-only versions with a stored publication receipt

Write immutable `supplier_offer_versions` and one `supplier_offer_publications` row containing the request hash and exact response JSON. Enforce one version per import row and one receipt per `(importId, idempotencyKey)`. Derive each SKU's latest version from `(observedAt DESC, publicationOrder DESC)`; use a monotonic `bigserial` sequence for publication order. For a medicine query, find versioned SKU identities that have a snapshot for the requested medicine, load all versions for those identities, choose each identity's winner, then filter winners back to the requested medicine. This prevents a previous medicine's version from reappearing after a newer remap.

**Strengths:** the public API has a small write shape; receipts replay the original response even after newer prices arrive; history has one source of truth and no pointer to repair.

**Cost:** current-offer reads rank/index history. Pilot volume should be measured before adding a materialized head.

### B. Current-head projection plus publication journal

Write immutable versions and publication header/member rows, then update a `supplier_offer_heads` pointer per supplier product in the same transaction. Rebuild idempotent responses from journal members instead of storing the response JSON. Marketplace reads use the pointer and avoid ranking history.

**Strengths:** fast current-offer reads and a normalized publication journal.

**Cost:** publication must keep a second current-state representation synchronized; the composite foreign key, pointer transition rules, and repair path add pilot complexity. Journal reconstruction also expands the replay query surface.

## Synthesis decision

Use candidate A for the pilot. Its durable receipt directly satisfies replay after a review becomes stale, while the unique import-row constraint prevents duplicate versions. Defer the head projection until measured read latency justifies a second current-state representation. Use the monotonic version sequence instead of timestamps or random UUID ordering for equal observation times.

## Caller and type sketch

```ts
GET  /api/v1/marketplace/offer-imports/:id/publication-review
POST /api/v1/marketplace/offer-imports/:id/publish
GET  /api/v1/marketplace/offers?medicineId=:id
POST /api/v1/marketplace/selections/validate

reviewPublication(importId): MarketplacePublicationReviewDto
publishImport(importId, userId, key, request): PublishMarketplaceOfferImportResponseDto
listOffers(medicineId): MarketplaceOffersResponseDto
validateSelection(request): ValidateMarketplaceSelectionResponseDto
```

`publishedOfferVersionId` is added to each import preview row so a reload can identify published rows. The review response also returns `latestPublication`, ordered by the highest persisted version sequence, so the last complete receipt can be reopened without browser storage. The same receipt remains replayable through its idempotency key.

## Transaction sketch

1. Review uses one `REPEATABLE READ READ ONLY` snapshot, projects mapping readiness, loads each SKU's current version, classifies rows, and hashes normalized facts into an opaque review token. The token excludes the server clock because time-based offer expiry does not change whether a CSV row can be published.
2. Publish uses `READ COMMITTED`. Acquire a transaction lock for `(importId, idempotencyKey)` and replay a matching stored receipt before checking the review token. A matching key with a different canonical request hash returns `409 IDEMPOTENCY_KEY_CONFLICT`.
3. For a new key, read and share-lock the supplier, lock every parse-valid SKU from the import with the exact PR-02 advisory key in sorted order, then share-lock product and medicine rows. Re-read the rows and current versions after locks. A different token returns `409 PUBLICATION_REVIEW_STALE` before any version or receipt is written.
4. Validate that publish and exclude IDs are unique, disjoint, exhaustive over all unpublished review rows, and that at least one row is published. Insert publication, immutable snapshots, and exact response in one transaction.
5. All offer reads select the winner by observation time then publication order before checking active supplier, medicine, mapping, expiry, stock, or minimum quantity. Selection validation reads the same facts in one read-only snapshot, uses integer multiplication, and never writes.

## Principal risks and verification

- Historical medicine references use `ON DELETE RESTRICT`. Medicine deletion must treat offer-version references as a reason to soft-deactivate, just as it does for active supplier mappings.
- Marketplace reads must not filter only on the current `supplier_products.medicine_id` before choosing the newest version; a remap otherwise resurrects an older offer.
- A version is `UNCHANGED` only when observation time, all normalized offer values, and the confirmed mapping identity/revision match. Remapping away and back creates a new revision and must permit a replacement version.
- Verify stored-result replay after another version is published, stale-token no-write behavior, `validUntil` exact-boundary expiry, remap behavior, PBF/medicine inactive behavior, availability unknown/zero, minimum and stock boundaries, 60/40 totals, and no stock/SP side effects.
- The architect runner setting was not available in this host. Two independent backend expert agents produced candidates A and B; the lead compared and selected A. Cross-family review is unavailable in the configured model menu.
