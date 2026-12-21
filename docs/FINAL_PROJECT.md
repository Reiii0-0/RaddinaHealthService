# Framework Programming final project [X02]

- **Student:** Farikh Muhammad Fauzan
- **Student ID (NRP):** 5025241135
- **Project:** Raddina Health Service (RHS)

This page is for the lecturer and teaching assistants reviewing the final project. Course submission material is kept here so the repository can continue as a personal project after assessment.

## Presentation and source

- **YouTube presentation (unlisted):** [Watch the presentation](https://youtu.be/CN4DSZTndvo). The final recording should demonstrate each user story, explain the source code, and keep the presenter visible throughout. The course also requests the final URL in a separate `youtube.link` file.
- **Source code:** [RHS GitHub repository](https://github.com/Reiii0-0/RaddinaHealthService)
- **Hosted demo:** [raddina.arrete.me](https://raddina.arrete.me). The host may run an earlier revision. Follow the [local setup guide](../README.md#quick-start) to run the current code.

## Workflows for assessment

| User story | Demonstration | Technical reference |
| --- | --- | --- |
| US-01 | Register an owner and first outlet, sign in, and review staff invitations and role restrictions | [Authentication and outlet API](API_spec.md#31-authentication-staff-roles-and-sipa-compliance-us-01) |
| US-02 | Search the catalog, use packaging conversions, and upload a medicine image | [Catalog use case](USE_CASES.md#uc-03-manage-catalog-and-multi-uom-prices) |
| US-03 | Receive a supplier invoice and trace the lot in the stock ledger | [Invoice and stock rules](BUSINESS_RULES.md#3-invoice-intake-and-lot-cost) |
| US-04 | Preview FEFO allocation, complete a synthetic checkout, and inspect the receipt | [FEFO rules](BUSINESS_RULES.md#1-fefo-dispensing) |
| US-05 | Review Pareto ABC classification and the Defekta reorder list | [Pareto and reordering rules](BUSINESS_RULES.md#4-pareto-abc-classification) |
| US-06 | Browse a PBF catalog, compare active offers, and review a draft purchase request. Use local Mailpit for synthetic order email | [Marketplace API](API_spec.md#4-supplier-marketplace) and [purchase order rules](BUSINESS_RULES.md#6-sipa-gate-and-purchase-orders) |

## Implementation and verification

React and Vite run the client. NestJS exposes the REST API, and Drizzle ORM manages PostgreSQL access. The source separates request validation, role and outlet checks, and business operations. The [architecture](ARCHITECTURE.md) describes these boundaries. The [security policy](../SECURITY.md) explains password hashing, session rotation, and protected uploads.

The [verification guide](TESTING.md) records 109 passing backend integration tests across nine suites on 21 December 2026. The last recorded statement coverage was 78.25% on 10 December 2026. That earlier coverage result applies to a different revision. Use only synthetic data for assessment.
