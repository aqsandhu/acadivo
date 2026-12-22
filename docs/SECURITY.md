# Acadivo security overview

How the current code protects data. The independent review of the code (findings and fixes) is
in [SECURITY_REVIEW.md](./SECURITY_REVIEW.md). Report a vulnerability privately to the project
owner — do not open a public issue (the repository is public).

## Authentication

| Control | Implementation |
|---|---|
| Passwords | bcrypt, cost 12; rule: ≥ 8 characters with a letter and a number. Never logged or returned. |
| First password | Accounts are created without a usable password (`passwordSetupRequired`); the owner of the phone on record sets it with a 6-digit SMS OTP. |
| OTP codes | 6 digits, stored as keyed HMAC hashes, 5-minute expiry, 5 attempts, 60 s resend cooldown, 5 sends per hour per purpose; per-IP limit (`RATE_LIMIT_OTP_IP_MAX`). Email reset tokens: 32 random bytes, hashed, 30 minutes, single use. |
| Access token | JWT (`JWT_ACCESS_SECRET`), 15 minutes by default, `type: access` only — refresh/reset/2FA-pending tokens are rejected by the API. Blacklisted on logout. |
| Refresh token | Rotating, stored hashed in `RefreshToken`, grouped in families; reuse of an old token revokes the whole family (stolen-token detection). Sessions listed and revocable (`/auth/sessions`). |
| Session freshness | `authMiddleware` reloads the user on every request: deactivated users, deleted or suspended schools, role changes and password changes (tokens issued earlier) are refused immediately. |
| Lockout | Repeated wrong passwords lock the account for 15 minutes; failed attempts are limited per account + IP (`RATE_LIMIT_AUTH_MAX`) and per IP (`RATE_LIMIT_AUTH_IP_MAX`, generous because Pakistani carriers share IPs). Constant-time comparison against a dummy hash for unknown IDs. |
| 2FA | Optional TOTP (authenticator app) with hashed recovery codes; secrets encrypted. |
| Login history | `LoginHistory` (success/failure, IP, user agent). |

Clients: the website keeps tokens in `localStorage` (bearer auth to a separate API origin) plus a
non-secret role cookie used only for page redirects; the mobile app keeps them in Android
Keystore / iOS Keychain. Both refresh the access token once on 401.

## Authorization (RBAC + ownership)

- Six roles: `SUPER_ADMIN`, `PRINCIPAL`, `ADMIN`, `TEACHER`, `STUDENT`, `PARENT`.
- Every router is mounted behind `authMiddleware` → `tenantGuard()` → `authorize(...roles)`, and the
  module routers check the role again. The allowed roles of every endpoint are listed in
  `docs/openapi.yaml` (`x-roles`) and a test keeps that list equal to the code.
- Ownership on top of the role: a student only sees themselves, a parent only children linked in
  `StudentParent`, a teacher only classes/sections assigned to them; records of other schools answer 404.
- Super-admin sub-accounts carry granular permissions (`requireSuperAdminPermission`); platform
  settings are owner-only.

## Tenant isolation

Shared PostgreSQL schema with `tenantId` on every school table. The token's tenant, the tenant guard
(rejects any request naming another tenant) and explicit `tenantId` filters in every query enforce it;
jobs run per school with `runWithTenant()`. Details: [DATABASE.md](./DATABASE.md#tenant-isolation).

## Data protection

- **In transit**: HTTPS required in production (`enforceHTTPS`: redirect GET, refuse other plain-HTTP
  requests, HSTS); TLS terminated at nginx / load balancer; mobile release builds are HTTPS-only.
- **At rest**: CNIC/B-Form numbers and 2FA secrets are encrypted with AES-256-GCM (`ENCRYPTION_KEY`);
  CNIC search uses a keyed hash. Passwords, OTPs, refresh tokens and recovery codes are stored only as
  hashes. Disk/database encryption is provided by the host (turn it on for managed Postgres and volumes).
- **Minimum exposure**: API responses never include password hashes, secrets or stack traces; errors
  return a code and a safe message only.
- **Files**: upload type and size checks, per-tenant folders, documents served as downloads with
  `nosniff`; PDFs are served only after an ownership check.
- **Backups**: daily `pg_dump` (`BACKUP_DIR`) — copy off-site; keep `ENCRYPTION_KEY` separately.

## Web protections

- `helmet`: CSP `default-src 'none'` on the API, `frame-ancestors 'none'`, no referrer, no MIME sniffing.
- CORS allow-list (`WEB_URL`, `CORS_ORIGINS`); credentials only for allowed origins.
- Bearer tokens (not cookies) for API auth, so classic CSRF does not apply.
- Request bodies limited to 1 MB; input sanitised; Zod validation on every input with field-level errors.
- Prisma parameterised queries (no string-built SQL).
- Rate limits: global per IP, writes, uploads, login and OTP.

## Auditing and monitoring

- `AuditLog` records every successful state-changing request (actor, entity, IP, user agent, severity)
  plus security events (logins, password changes, permission changes); super admins with `AUDIT_VIEW`
  can read it.
- Prometheus metrics (`/api/v1/metrics`, bearer `METRICS_TOKEN` in production), health probes, Winston logs.

## Operator checklist

- [ ] Strong, different `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`; `ENCRYPTION_KEY` set and backed up.
- [ ] `NODE_ENV=production`, `TRUST_PROXY=true`, HTTPS certificate, HSTS.
- [ ] `CORS_ORIGINS` limited to your own domains; Swagger UI left off (`API_DOCS_ENABLED` unset).
- [ ] `METRICS_TOKEN` set; Grafana/Prometheus not exposed publicly.
- [ ] Database and Redis on a private network with passwords; host disk encryption on.
- [ ] `BACKUP_DIR` set and copied off-site; restore tested.
- [ ] Owner account has 2FA on; super-admin team has only the permissions they need.
- [ ] Never commit `.env`, Firebase files, keystores or service-account keys.
