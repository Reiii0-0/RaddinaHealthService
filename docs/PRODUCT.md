# Product Scope: Raddina Health Service

## Platform

Web application for the Framework Programming final project.

## Purpose

Raddina Health Service (RHS) is an academic pharmacy-operations prototype. It demonstrates stock receiving, stock traceability, FEFO checkout, basic sales analytics, and pharmacist-gated electronic purchase orders using a React frontend and a NestJS API.

The project is not a certified pharmacy system, a clinical decision tool, or a production deployment. A stored SIPA number and expiry date are checked by application rules; the app does not query a government registry. No BPOM or Kemenkes certification has been established.

## Users and workflows

1. **Cashier:** Search medicines and active ingredients, choose a packaging unit and price tier, preview eligible FEFO stock, complete a sale, and print or retrieve its receipt.
2. **Pharmacist:** Maintain catalog and supplier data, receive PBF invoices, inspect batches and stock history, review Pareto/Defekta reports, and issue purchase orders when their stored SIPA is active.
3. **Owner:** Manage staff roles and SIPA data, review inventory and sales reports, and inspect stock history.

## Implemented capabilities

- **FEFO checkout:** The backend locks medicines and eligible lots in a transaction, allocates the earliest-expiring lots, records the sale and stock ledger, and rejects insufficient stock.
- **Multi-UOM catalog:** Medicine packaging units map to a base unit with integer multipliers and regular/partner prices.
- **Invoice intake and stock history:** Supplier invoices create or increment lot stock atomically and append stock-card entries.
- **Pareto and Defekta:** Sales history informs the ABC classification and reorder suggestions.
- **SP-el:** Pharmacist role and stored license expiry are checked before an order is issued. SMTP delivery status distinguishes saved orders from sent mail.
- **Uploads:** Medicine photos and invoice scans have size and file-signature checks. These checks are not malware scanning or full content validation.
- **3D viewers:** Optional Three.js illustrations show dosage-form models. They are interface visuals, not medical references.

## Product and verification boundaries

- Local mail delivery was checked using Mailpit. Delivery to real PBF addresses has not been verified.
- Receipt layout can be opened through browser print. A physical thermal printer has not been tested.
- Payment methods are transaction records. No payment gateway integration is claimed.
- Alternative medicines are catalog matches by active ingredient. Clinical equivalence must be confirmed by a pharmacist.
- Fixtures and verification use synthetic data; no production patient data is included.
- The latest recorded code and UI evidence is summarized in [STATUS_PROYEK_2026-12-07.md](docs/STATUS_PROYEK_2026-12-07.md) and [IMPLEMENTATION_REPORT_2026-11-22.md](docs/IMPLEMENTATION_REPORT_2026-11-22.md).

## Interface direction

The design target is a calm, legible operational workspace with visible keyboard actions, clear status text, responsive navigation, and accessible dialogs. The current interface supports the main workflows and mobile layouts. Its visual hierarchy and composition still need refinement before calling the design polished.
