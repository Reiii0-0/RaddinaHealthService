# Architecture

## 1. System context

```mermaid
flowchart TB
    subgraph Users["Staff"]
        U1["Cashier"]
        U2["Pharmacist"]
        U3["Owner"]
    end
    SYS["Raddina Health Service<br/>web app and REST API"]
    SUP["Supplier (PBF)<br/>mailbox"]
    SMTP["SMTP relay<br/>Mailpit in the bundled stack"]

    U1 --> SYS
    U2 --> SYS
    U3 --> SYS
    SYS -->|"purchase order and digest emails"| SMTP
    SMTP -.->|"delivery to supplier mailbox"| SUP
```

RHS has no external API dependency. It does not call a SIPA registry, payment gateway, or BPOM service.

## 2. Containers

```mermaid
flowchart LR
    B["Browser<br/>React 19 SPA"]
    G["Caddy 2<br/>static files, /api proxy,<br/>/uploads/medicines proxy"]
    N["NestJS 11 API<br/>port 3000"]
    P[("PostgreSQL 17")]
    M["Mailpit<br/>SMTP 1025"]
    V[("uploads volume<br/>medicines/ invoices/")]

    B -->|"HTTPS"| G
    G -->|"/api/*"| N
    G -->|"/uploads/medicines/*"| N
    G -.->|"/uploads/invoices/*"| X["404 at the gateway"]
    N --> P
    N --> M
    N --> V
```

| Container | Responsibility |
| :--- | :--- |
| Caddy | Serves `frontend/dist` with immutable caching for `/assets/*`, applies single-page fallback to extensionless paths only, proxies the API, and blocks `/uploads/invoices` |
| NestJS API | Validation, authentication, authorization, business rules, transactions, email, file handling |
| PostgreSQL | System of record. Enforces constraints such as `CHECK (current_stock >= 0)` |
| Mailpit | Captures outgoing mail in the bundled stack. Replace it with a real SMTP relay to deliver to suppliers |

## 3. Backend structure

```mermaid
flowchart TD
    subgraph common["common/"]
        G1["JwtAuthGuard"]
        G2["RolesGuard"]
        G3["ActiveSipaGuard"]
        PI["FileSignatureValidationPipe"]
        EF["AllExceptionsFilter"]
        TZ["timezone.ts (Asia/Jakarta)"]
    end
    subgraph modules["modules/"]
        AUTH["auth"]
        USERS["users"]
        CAT["categories"]
        MED["medicines"]
        SUP["suppliers"]
        INV["invoices"]
        STK["inventory"]
        SAL["sales + fefo.engine"]
        ANA["analytics + pareto.engine"]
        PRO["procurement + defekta.engine"]
        EXP["expenses"]
        MAIL["mail + notifications"]
    end
    DB[("db/schema.ts<br/>Drizzle")]
    SHARED["shared/api-contracts.ts"]

    modules --> common
    modules --> DB
    modules -. "types and routes" .-> SHARED
```

- **Single contract.** [`shared/api-contracts.ts`](../shared/api-contracts.ts) holds the route table and DTO types used by both the API and the web client, so a route cannot drift between them.
- **Engines are separate from controllers.** FEFO allocation, Pareto classification, and Defekta calculation live in dedicated engine classes with the transaction handled by the calling service.
- **Global behavior** is set in [`main.ts`](../backend/src/main.ts): `ValidationPipe` with `whitelist` and `forbidNonWhitelisted`, a global exception filter that returns one error shape, CORS from `CORS_ORIGINS`, and static serving of `uploads/medicines` only.

## 4. Request lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant T as ThrottlerGuard
    participant J as JwtAuthGuard
    participant R as RolesGuard
    participant S as ActiveSipaGuard
    participant V as ValidationPipe
    participant H as Controller and service
    participant D as PostgreSQL
    participant F as AllExceptionsFilter

    C->>T: HTTP request
    T->>J: within rate limit
    J->>R: valid access token
    R->>S: role allowed (SIPA check on purchase orders only)
    S->>V: SIPA active
    V->>H: validated DTO
    H->>D: transaction
    D-->>H: rows
    H-->>C: 2xx JSON
    Note over T,H: Any rejection goes to the filter
    H-->>F: exception
    F-->>C: statusCode, errorCode, message, path, timestamp
```

Error messages follow three parts: what failed, why with the numbers involved, and how to recover.

## 5. Session handling

```mermaid
sequenceDiagram
    autonumber
    participant W as Web app
    participant A as API
    participant D as PostgreSQL

    W->>A: POST /auth/login
    A->>D: verify Argon2 hash, insert hashed refresh token
    A-->>W: access token (15 min) and refresh token (7 days)
    W->>A: request with Bearer access token
    A-->>W: 401 (expired)
    W->>A: POST /auth/refresh
    A->>D: UPDATE refresh token SET revoked_at WHERE active RETURNING, insert replacement
    A-->>W: new token pair
    W->>A: retry the original request once
```

The web client tags every request with a session epoch. If the user logs out or another user signs in while a refresh is in flight, the late result is discarded and never restores old tokens.

## 6. Concurrency and integrity

| Concern | Mechanism |
| :--- | :--- |
| Overselling under concurrent checkouts | Medicine rows locked in sorted order, then eligible batch rows `FOR UPDATE`, inside one transaction |
| Negative stock | `CHECK (current_stock >= 0)` and `CHECK (balance_after >= 0)` |
| Duplicate checkout on retry | Cashier-scoped idempotency key, payload hash, `pg_advisory_xact_lock` |
| Duplicate purchase order on retry | Idempotency key and payload hash on `purchase_orders` |
| Duplicate lot receipt races | `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on `(medicine, batch, supplier)` |
| SP number collisions | Sequence computed under a transaction advisory lock |
| Refresh token reuse | Conditional `UPDATE ... RETURNING` plus per-user advisory lock shared with logout |
| History drift | Snapshots of price, cost, batch number, expiry, and SIPA number on sale allocations and purchase orders |
| Ledger tampering | `stock_cards` is append-only by design: the code only inserts into it |

## 7. Security layers

| Layer | Control |
| :--- | :--- |
| Transport | HTTPS at the gateway. Production CORS accepts only explicit HTTPS origins and fails to boot otherwise |
| Secrets | Production refuses to boot with sample JWT secrets, secrets shorter than 32 characters, or equal access and refresh secrets |
| Authentication | Argon2 hashes, short-lived access token, hashed rotating refresh token |
| Authorization | Role guards on every protected route, SIPA guard on purchase orders, cashier sales scoped to own records |
| Input | Whitelisted DTOs, size caps on carts and quantities, parameterized queries through Drizzle |
| Uploads | 5 MB cap, magic-byte check, canonical extension from the verified type, invoice scans served only through an authorized endpoint with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff` |
| Abuse | Global rate limit of 300 per minute, tighter limits on login, register, and refresh |
| Registration | Public registration creates an owner and the first outlet. The `owner_managed` mode hides demo account shortcuts |

Limits: browser tokens use bearer authentication and are not in HttpOnly cookies. The signature check is not an image decoder or a malware scanner. See [SECURITY.md](../SECURITY.md).

## 8. Front end structure

```mermaid
flowchart TD
    APP["App.tsx<br/>route table, role gate"]
    SHELL["AppShell<br/>forest green rail, mobile drawer,<br/>notification bell, shortcut guide"]
    subgraph pages["pages/"]
        P1["PosCashierPage"]
        P2["MedicinesPage"]
        P3["PbfInvoicesPage"]
        P4["StockCardsPage"]
        P5["ParetoDefektaPage"]
        P6["FinancialReportsPage"]
        P7["UsersSipaPage"]
        P8["LoginPage, RegisterPage"]
    end
    LIB["lib/api-client.ts<br/>typed fetch, refresh, error mapping"]
    ST["stores/<br/>auth.store, pos-cart.store (Zustand)"]

    APP --> SHELL --> pages
    pages --> LIB
    pages --> ST
```

- `App.tsx` defines authenticated routes. The outlet workspace renders the child routes for the selected pharmacy.
- Three.js is imported only by the medicine 3D viewer and loads after an explicit click. The sign-in and POS screens load no Three.js code.
- Language is Indonesian, tabular numbers are used for money and quantities, and keyboard shortcuts run with no animation delay. See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## 9. Deployment topology

```mermaid
flowchart LR
    I(("Internet")) -->|"443/80"| CADDY
    subgraph compose["compose.prod.yml (internal bridge network)"]
        CADDY["caddy"]
        BE["backend"]
        PG[("postgres<br/>volume pgdata_prod")]
        MP["mailpit"]
        UP[("volume uploads_prod")]
    end
    CADDY --> BE
    BE --> PG
    BE --> MP
    BE --- UP
```

Only the gateway publishes ports. PostgreSQL and Mailpit have no public port. Details are in [DEPLOYMENT.md](DEPLOYMENT.md).
