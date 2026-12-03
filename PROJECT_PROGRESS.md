# AI Career Agent — Project Progress Tracker

**Current Working Branch**: `fix/p0-critical-repairs` (branched from `720b59f`)  
**Current Milestone**: P0 Critical Repair Sprint (Completed & Verified)  
**Next Milestone**: P1 Remediation Sprint (Profile DTO Validation, `/health` & `/jobs/metrics`, Dockerfile/CI, Real AI/CRUD Modules)

---

## Milestone Status Overview

| Phase         | Milestone                                              | Status      | Key Deliverables / Changes                                                                                                                                                     |
| ------------- | ------------------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Phase 0**   | Workspace & Monorepo Foundation                        | **DONE**    | Turborepo, NestJS backend, Next.js 15 frontend, Prisma ORM, shared tooling                                                                                                     |
| **Phase 1**   | Auth, Profile & Security Foundation                    | **DONE**    | Refresh token rotation, replay detection, stateless JWT migration, `Profile` persistence, `DELETE /users/me` anonymization                                                     |
| **Phase 2**   | Candidate Profile System                               | **DONE**    | Registration `fullName` validation, atomic profile creation, complete candidate profile CRUD, completion sync                                                                  |
| **Phase 3–5** | Resume Management, Job Pipeline & Discovery            | **PARTIAL** | Real Job Collection adapters, PostgreSQL job search/filtering, Resume CRUD + versioning; AI parsing/optimizer/cover-letter/tracker modules remain unbacked or heuristic-only   |
| **P0 Sprint** | Critical Security, Dependency & Data-Loss Repairs      | **DONE**    | P0-A Resume File Security, P0-B Admin/CORS/Helmet/Throttler/CSRF, P0-C Critical Dependency Upgrades, P0-D Resume Builder Persistence, P0-E Cloudinary/Account Deletion Cleanup |
| **P1 Sprint** | Validation, Health/Docker/CI & Core Feature Completion | **OPEN**    | Fix 7 Profile `PUT` DTOs, `/health` + `/jobs/metrics` order, API Dockerfile/CI tests, wire/gate mocked frontend modules                                                        |

---

## P0 Critical Repair Log (December 3, 2026)

### P0-A. Resume File Security

- Enforced strict extension mapping (`MIME_TO_EXT`) ignoring `file.originalname`, magic-byte signature validation (`PDF`, `DOCX`, `DOC`), and `5MB` Multer limits (`files: 1`) on resume uploads and new versions.
- Hardened local path resolution (`path.resolve`, rejecting `\0`/`\`/`..`, enforcing exact 2-segment `<userId>/<fileName>`) and DB ownership verification (`prisma.resume.findFirst`).
- Served local downloads with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store`.

### P0-B. Admin Secret, CORS, Helmet, Rate Limiting & CSRF

- Removed `"dev-admin-key"` fallback from `AdminGuard`, enforced `crypto.timingSafeEqual`, and failed API startup in `NODE_ENV=production` when `ADMIN_API_KEY` is missing.
- Locked down CORS to explicit trusted origins (removed `*` and open `*.vercel.app` regex), enabled `helmet`, added global (`120/min`) + targeted `@Throttle` rate limiting, and added Origin/Referer + `aca-csrf-token`/`X-CSRF-Token` CSRF protection (defaulting cookies to `SameSite=Lax` unless `COOKIE_SAME_SITE=none`).
- Added `/api/v1/:path*` proxy rewrite in `apps/web/next.config.ts` (when `INTERNAL_API_URL` is set) and added CSRF header injection + `401` refresh retry to `apiClient.upload()`.

### P0-C. Production Dependencies

- Upgraded `next` & `eslint-config-next` to `^15.5.29`, installed `helmet@^8.3.0` and `@nestjs/throttler@^6.8.0`, and applied `npm audit fix --omit=dev`.
- Reduced `npm audit --omit=dev` advisories from `18` (`3` critical, `13` high, `2` moderate) to `6` (`0` critical, `5` high, `1` moderate — all requiring breaking major-version changes: `prisma@6.12.0` downgrade for `effect`/`@prisma/config`, `next@16.5.0` upgrade for `postcss`, `zod@4.6.7` upgrade).

### P0-D. Resume Builder Data-Loss Fix

- Fixed `toResume()` in `apps/web/src/features/resume/services/resume.service.ts` to map `customSections`/`themeConfig` and version snapshots (`contentSnapshot`/`themeSnapshot`) instead of leaving `content` undefined.
- Removed silent mock fallbacks on `create`/`update` failures and ensured `builderService.saveResume` & `loadResume` preserve user data and themes without overwriting with `MOCK_PROFILE`.

### P0-E. Storage & Account-Deletion Cleanup

- Fixed `ResumeStorageService.deleteFile()` to parse Cloudinary `public_id` and `resource_type` (`image`/`raw`/`video`) with fallback retry, stopped logging raw storage keys, and added ownership helper `belongsToUser()`.
- Implemented post-commit retryable `UsersService.dispatchStorageCleanup` (`3` attempts, filtered by deleted user ownership) and rollback cleanup when resume upload/version transactions fail.

---

## Latest Verification Summary (`fix/p0-critical-repairs`)

- **Backend Tests**: `21` suites, `144` tests passed (`npm --workspace=@ai-career-agent/api test`)
- **Backend Type-Check & Build**: `tsc --noEmit` (`0` errors) and `prisma generate && nest build` passed
- **Frontend Tests**: `4` suites, `25` tests passed (`npm --workspace=@ai-career-agent/web test`)
- **Frontend Type-Check, Lint & Build**: `tsc --noEmit` (`0` errors), `eslint . --max-warnings 0` (`0` warnings/errors), `next build` (`46/46` routes compiled cleanly)
- **Production Dependency Audit**: `npm audit --omit=dev` -> `0` critical, `5` high, `1` moderate (`6` total; down from `18`)
