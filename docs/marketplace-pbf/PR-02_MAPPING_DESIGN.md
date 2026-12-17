# PR-02 mapping design

## Problem

PR-02 connects a valid supplier CSV row to an active RHS medicine and one of its package conversions. The server must preserve the package the staff member confirmed, notice changes to the active PBF mapping or medicine catalog, and reject stale or conflicting updates. Medicine UOM row IDs are unstable because editing a medicine replaces its conversion rows. The Stage 2 contract therefore identifies a conversion by medicine ID and normalized unit name, while copying the base unit and multiplier.

## Usage

The preview loads four derived row states and their whole-import summary. A staff member opens a valid row, searches active medicines, selects a catalog conversion, compares the CSV price per pack with the price per base unit, then confirms explicitly. Confirmation sends `medicineId`, `catalogUnitName`, the base unit and multiplier the staff member reviewed, and the active `expectedMappingRevision` (or `null` when there is no mapping).

For a PBF row with 100 tablets per box, selecting `kotak` at multiplier 100 creates revision 1. A later CSV claiming 120 tablets keeps the old package visible and needs review. Selecting the old multiplier returns `PACK_SIZE_MISMATCH`; selecting a current 120 conversion with a newer observation creates revision 2. An identical retry returns the existing revision.

## Shape

- `supplier_products` stores the current mapping for one exact `(supplierId, supplierSku)` key: package label and size, source observation time, medicine FK, normalized catalog unit key, base unit, multiplier, revision, confirmer and confirmation time. The normalized key allows up to 96 characters because case conversion may expand a 32-character UOM label. The row snapshot retains the canonical display label. A per-product row lock serializes writes to that supplier SKU. Medicine and supplier rows are read under compatible locks while confirming so their activity and conversion facts cannot change midway through the transaction.
- Each valid import row stores an immutable typed `mappingSnapshot` JSON value when it becomes ready. The snapshot contains the active product ID and revision, the supplier package facts, medicine identity/display facts, catalog unit, base unit, multiplier, observation and confirmer. It never stores a UOM row UUID.
- Preview status is a discriminated union: `INVALID`, `VALID_UNMAPPED`, `MAPPING_REVIEW_REQUIRED` with `PACKAGE_CHANGED`, `MAPPING_CHANGED` or `CATALOG_CHANGED`, and `READY_TO_PUBLISH`. A pure projector compares CSV facts, the row snapshot, the current product mapping and the current catalog. GET does not write. It projects all rows in an import (bounded to 2,000), computes summary counts, then filters and paginates.
- The existing Marketplace module owns import mapping, its projection and transaction. The controller owns request validation and the existing OWNER/PHARMACIST boundary. Shared API contracts define the route and wire types. The import page owns local, unconfirmed selection and refreshes the preview after success or conflict. Medicine search and detail reuse existing APIs.
- Exact SKU matching preserves case and leading zeros after the Stage 1 parser trims outer whitespace. Package labels compare exactly after CSV parsing; unit names compare trimmed and case-insensitively. If two catalog units normalize to the same key, the mapping is ambiguous and the server rejects it until the catalog is corrected. Multipliers compare exactly. A changed package label or size must come from a strictly newer `observedAt` than the active package observation.
- If a mapped medicine is deactivated, preview changes to `CATALOG_CHANGED`. A mapped medicine follows the catalog's existing reference policy and is soft-deactivated rather than hard-deleted. The FK remains restrictive as a data-integrity backstop.
- PR-03 copies the validated row snapshot into its immutable offer version. Mapping changes after publication do not rewrite that version. PR-02 does not write stock.

## Synthesis decision

The base is Candidate 1: one current `supplier_products` record plus the required per-row copied snapshot and a live preview projection. It follows the contract's explicit row-copy requirement and keeps PR-02 to one new mapping table. Candidate 2's append-only mapping-revision table was rejected for this stage: it adds a revision journal and composite row binding while the contract only needs the active revision and import-row snapshot; PR-03 will own immutable published offer versions. The per-product locking and explicit catalog-delete handling were grafted into the selected shape. The design rubric favored contract fit, stable catalog identity, atomic retries, a small module boundary and a direct PR-03 handoff. A separate cross-family judge was unavailable because no local `pstack-models.mdc` was present and the configured agent surface exposes only GPT-family models.

## Tradeoffs accepted

- We accept a small JSON snapshot on each ready import row in exchange for keeping the historical facts visible after the active mapping changes.
- We accept recalculating preview status across at most 2,000 rows per GET in exchange for avoiding stale persisted status counters and catalog-to-import fan-out writes.
- We accept soft-deactivating a mapped medicine in exchange for preserving a valid relational reference and allowing the mapping to be corrected explicitly.
- We accept exact package-label comparison after parser trimming because the contract only defines normalization for catalog unit names.

## Alternatives considered

- **Append-only mapping revisions referenced by import rows.** This gives normalized revision history and a strong FK snapshot, but it adds a table, composite binding and latest-revision query while duplicating the immutable history PR-03 will need for published offers.
- **Persisted row statuses and summary counters.** Reads are cheaper, but every mapping, medicine activation, or UOM change would need to find and rewrite affected imports. The live projector keeps that policy in Marketplace.

## Open questions and risks

- A maximum-size preview and confirmation should be measured before merge; GET projection reads the full bounded import to keep counts accurate.
- Catalog soft-deactivation and conversion-change states need explicit database-backed coverage so stale mappings never appear ready.

## Next implementation step

Add the active supplier product table, import-row snapshot column, Stage 2 shared types and mapping endpoint contract, then implement the pure projector before the transactional PUT.
