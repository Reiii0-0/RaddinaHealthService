# Security Policy

## Reporting a vulnerability

If you discover a security issue in Raddina Health Service, please report it privately to the maintainer (`kuuhakuframe@gmail.com`) rather than opening a public issue.

## Implemented security controls

- **Password hashing**: Argon2 (`argon2` package) for all user passwords.
- **JWT & session rotation**: Short-lived access tokens (15 minutes) and hashed, rotating refresh tokens (7 days) serialized with PostgreSQL advisory locks.
- **Access control**: `JwtAuthGuard` authenticates requests and checks outlet membership. Routes can enforce role permissions through `RolesGuard` and active pharmacist licensing through `ActiveSipaGuard`.
- **Protected invoice scans**: Invoice scans are stored outside static web roots and streamed only through `GET /api/v1/invoices/:id/scan` for `OWNER` and `PHARMACIST` with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- **Upload validation**: Multer + magic-byte signature validation (`FileSignatureValidationPipe`), 5 MB size limit, and canonical extensions.
- **Rate limiting**: Global `@nestjs/throttler` (300 req/min) with stricter limits on `/auth/login`, `/auth/register`, and `/auth/refresh`.
- **Production startup guards**: Refuses to boot in `production` with default JWT secrets, secrets under 32 characters, or non-HTTPS `CORS_ORIGINS`.

## Known boundaries

- Browser authentication uses bearer tokens in client state rather than `HttpOnly` cookies.
- File signature validation checks magic bytes and is not a full image decoder or malware scanner.
- SIPA license checks validate against stored database records only, not a government registry.
