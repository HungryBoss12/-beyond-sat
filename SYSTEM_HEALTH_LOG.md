# BeyondSAT system health log

Cron automation records for live checks, security probes, and repo health.

## 2026-12-01

**Live site** — https://beyond-sat-v0.javazbek80.workers.dev

- Routes: `/`, `/signin`, `/dashboard`, `/signup`, `/reset-password` → **HTTP 200**
- Title: BeyondSAT — Master the Digital SAT
- `/api/health` → 404 (no dedicated route; expected)
- Security headers: CSP, HSTS (`max-age=31536000`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
- Auth surface: `POST /api/auth/preview-invite` `{}` → 404; empty body → 400; `POST /api/auth/forgot-password` `{}` → 400; `GET /api/auth/claim-invite` → 405; oversized username-login → **413**; `POST /api/telegram/webhook` → **401**

**Pentest**

- `node scripts/pentest/p1a-unauth.mjs` → **P1A_DONE** (no `[!]` flags)
- `username-login` 2MB payload logs `ODD 413` (payload limit; accepted behavior)

**Repo**

- Tests: **348/348** passed
- `npm run typecheck` → OK (after fixes below)
- `npm run build` → OK
- `npm ci` was out of sync until `npm install` (missing `lru-cache@11.5.4` in lockfile); lockfile updated
- `npm audit`: 12 vulnerabilities (10 moderate, 2 critical); no `audit fix --force` (breaking)

**DB / offline scripts**

- `.dev.vars` not present in this environment — `verify-phase1-security.mjs` and `verify-homepage-anon.mjs` not run

**Changed this run**

- Removed dead SQB branches in `draft-editor.tsx` ordinary path (TS2367; unreachable after early `variant === "sqb"` return)
- Typed orphan test rows in `load-existing-orphans.test.ts` (TS2322)
- `analysis.session.$id.tsx`: `activeSection` / `activeModule` locals for section/module switcher (TS2345 in closures)
- Resynced `package-lock.json`

**Not changed**

- npm audit vulns (unchanged count vs prior runs)
- No deploy (cron fix-only branch)