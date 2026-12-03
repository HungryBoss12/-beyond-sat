# BeyondSAT system health log

Nightly cron notes: live probes, test/build gates, unauth pentest (P1A), and repo fixes.

## 2026-12-03

- **Live site:** `https://beyond-sat-v0.javazbek80.workers.dev` — HTTP **200** on `/`, `/signin`, `/dashboard`, `/signup`, `/reset-password`; title `BeyondSAT — Master the Digital SAT`
- **Headers:** CSP, HSTS (`max-age=31536000`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
- **`/api/health`:** 404 (no dedicated route)
- **Auth surface probes:** `POST /api/auth/forgot-password` `{}` → 400; `GET /api/auth/claim-invite` → 405; `POST /api/auth/preview-invite` `{}` → 404; empty body → 400; username-login ~2MB → 413; `/api/telegram/webhook` → 401
- **P1A unauth pentest:** **P1A_DONE** — no `[!]` flags on public API surface
- **Tests:** 348/348 pass (`vitest run`)
- **Typecheck / build:** pass after re-applying typecheck fixes (regressed on `main` before this run)
- **npm audit:** 17 vulnerabilities (10 moderate, 4 high, 3 critical); no `npm audit fix --force`
- **npm ci:** lockfile resynced via `npm install` (`lru-cache` / lock drift on branch)
- **DB scripts:** `verify-phase1-security` / homepage anon checks skipped — no `.dev.vars` in cron env
- **Security spot-check:** no `eval()` in `src/`; `dangerouslySetInnerHTML` limited to KaTeX (`MathText`), chart helper, and root boot script
- **Fixed (typecheck):** removed dead SQB branches in `draft-editor.tsx` ordinary path; orphan test row typing; `analysis.session.$id` `activeSection` / `activeModule` after search-params guard
- **Added/restored:** `SYSTEM_HEALTH_LOG.md` with this entry; `package-lock.json` resync
- **Branch:** `cursor/system-health-and-security-f8d5`

## 2026-12-02

- **Live site:** `https://beyond-sat-v0.javazbek80.workers.dev` — HTTP **200** on `/`, `/signin`, `/dashboard`, `/signup`, `/reset-password`; title `BeyondSAT — Master the Digital SAT`
- **Headers:** CSP, HSTS (`max-age=31536000`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
- **`/api/health`:** 404 (no dedicated route)
- **Auth surface probes:** forgot-password `{}` → 400; claim-invite GET → 405; preview-invite POST `{}` → 404; preview-invite empty body → 400; username-login ~2MB → 413; `/api/telegram/webhook` → 401
- **P1A unauth pentest:** skipped — no `.dev.vars` in cron env
- **Tests:** 348/348 pass (`vitest run`)
- **Typecheck / build:** pass after re-applying typecheck fixes (regressed on `main` before this run)
- **npm audit:** 17 vulnerabilities (10 moderate, 4 high, 3 critical); no `npm audit fix --force`
- **npm ci:** lockfile resynced via `npm install` (lock out of sync with `package.json` on branch)
- **DB scripts:** `verify-phase1-security` / homepage anon checks skipped — no `.dev.vars` in cron env
- **Security spot-check:** no `eval()` in `src/`; `dangerouslySetInnerHTML` limited to KaTeX (`MathText`), chart helper, and root boot script
- **Fixed (typecheck):** removed dead SQB branches in `draft-editor.tsx` ordinary path; orphan test row typing; `analysis.session.$id` `activeSection` / `activeModule` after search-params guard
- **Added/restored:** `SYSTEM_HEALTH_LOG.md` with this entry
- **Branch:** `cursor/site-health-security-check-f2f8`