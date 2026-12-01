# HORIZON V4 — Convex backend audit
Date: 2026-12-01
Branch: `migration/horizon-v4-vercel`

## Scope and inventory
Compared the current Macaly Convex source with the migration branch. The 23 path differences comprise 14 files that had been exported as JSON wrappers around unchanged source, 8 substantive backend changes, and the new `shopAccess.ts` module.

- The 14 wrapped files were restored to their embedded TypeScript contents. Their contents were verified to match the Macaly source exactly; this restoration does not change behavior.
- The 8 substantive files are `cahier.ts`, `cahier_plus.ts`, `messages.ts`, `notifications.ts`, `posts.ts`, `profiles.ts`, `schema.ts`, and `uploads.ts`.
- `shopAccess.ts` adds owner/manager/seller permission rules. Its existing Vitest test checks the pure role matrix only, not the mutations or database integration.

## Semantic review

- `cahier.ts`: compound indexes and date-range helpers; permission gates for shop sales, debt, accounting, contacts and products; idempotency receipts via `cahierOperations`; indexed lookups for debt, barcode and cash-closing data.
- `cahier_plus.ts`: indexed date/member/product/credit queries, permission gates, and more targeted cash-closing queries.
- `messages.ts`: indexed, bounded queries (500/100/1,000 records) and owned-upload consumption; pagination needs to be reflected in the UI.
- `notifications.ts`: initializes new notifications with `readAt: 0`, adds unread indexes and bounded bulk-read behavior.
- `posts.ts` and `profiles.ts`: require owned-upload consumption before attaching media.
- `schema.ts`: keeps the 29 original table definitions and adds `cahierOperations` and `uploads` (31 total), plus compound indexes.
- `uploads.ts`: introduces a 15-minute upload-intent token, claim/consume flow, 50 MB limit and purpose tracking.

## Compatibility and security blockers

1. Frontend integration is incomplete: the source still calls `generateUploadUrl()` with no purpose and expects a URL string. It does not call `claimUpload` or pass `uploadToken`; media uploads in posts, messages and profile editing will not work with this backend change.
2. Cahier writes now require `idempotencyKey`, but no matching key generation or payload is present in the frontend source. Ledger mutations will fail until the client is updated.
3. Existing notifications with `readAt` undefined are not included by the new `readAt === 0` index queries. A migration or legacy-aware query is required for unread counts and bulk-read behavior.
4. The upload claim flow does not bind the token to the storage ID returned by that particular upload URL. A caller who knows another storage ID may be able to claim it; the profile MIME check also accepts a missing content type. Review/fix this before deployment.
5. `shopMembers.unique()` assumes one matching membership record. Duplicate legacy memberships would need cleanup or a non-throwing query.
6. New indexes/tables require a deployment and generated Convex code. The independent Preview deployment is not available yet; no Live Macaly Convex deployment was used.

## Verification

- Macaly cloud quota reset was confirmed. The original eight PNG/ICO PWA icons and original `package-lock.json` were recovered to this branch.
- `npm install` succeeded in an isolated Vercel sandbox. It reconciled the lockfile with the branch's removed `@macaly/bridge` dependency, but that reconciled lockfile was not committed.
- `npm run test:run`: 4 files, 15 tests passed.
- `npx convex codegen`: blocked because no `CONVEX_DEPLOYMENT` is configured.
- `npx tsc --noEmit`: blocked by missing `convex/_generated` files.
- `npm run build`: fails resolving `@/convex/_generated/api` from `src/routes/cahier.tsx`.
- Dependency audit in the sandbox reported 10 vulnerabilities (5 moderate, 5 high).

## Vercel isolation

A separate Vercel project `horizon-v4-preview` was created; its root directory is `horizon-v4`, framework is TanStack Start, and Node was changed to 24.x. The existing `horizon-pwa` project and its production settings were not modified.

- A staging deployment from `migration/horizon-v4-vercel` was attempted: `https://horizon-v4-preview-6cxb1ocz1-chartech1.vercel.app`.
- Build logs confirmed the source path `/vercel/path0/horizon-v4`; the build stopped on the missing generated Convex API file.
- The Vercel API rejected target `preview`; staging was used on this separate project. The staging deployment is not successful.
- A production-target deployment on this new project was canceled before its build. This did not affect the existing production project.

## Next steps

1. Obtain authentication for a new, independent Convex Preview deployment; do not reuse Macaly Live credentials or data.
2. Generate `convex/_generated` against that Preview, then run typecheck/build.
3. Integrate `idempotencyKey` and the upload-intent/claim protocol in the frontend, fix legacy notifications and upload validation, and test the role enforcement in mutations.
4. Replace remaining Macaly backend services (Google auth, App Files, assistant/LLM and other bridges) only after the independent Preview is verified.
5. Synchronize the lockfile and rerun tests/build in the isolated Vercel staging project.

## Preservation
No changes were made to GitHub `main`, Macaly Live, or the original Vercel production project.


## Verified update — 2026-12-01

### Macaly originals and transfer

Read-only Macaly file/shell access worked after the quota reset. The eight PNG/ICO files were verified against their original Macaly Git blob hashes using `git hash-object`; all match the files on this migration branch exactly:

| Original file | Verified blob SHA-1 |
|---|---|
| `public/apple-touch-icon.png` | `86750d09291d414c2c1cc62f73b55a61d2109755` |
| `public/favicon-16.png` | `5c23f81ffc7d7cb1082a0268422cfdd2adf6bec9` |
| `public/favicon-32.png` | `07576e8e0091c203f1c5967b90d6feee0a4413bb` |
| `public/favicon.ico` | `df7e7eb71a38cc40fec584b165b1b41d31c93016` |
| `public/icon-192.png` | `64a6d54e21b13482425c3212b9b9d690a5e729d7` |
| `public/icon-512.png` | `478ddfafc16c12162744fa1bd61654b907c15f84` |
| `public/maskable-192.png` | `33c8c8bd942e6b9d2c861d15555195a1d875f0c9` |
| `public/maskable-512.png` | `2a341ba50b49b94b18502510985ab037aca13250` |

The original Macaly `package-lock.json` blob hash was also verified as `8330dae2274a2ac32b1c30042c1d9c0d638feea3`. After removing the frontend `@macaly/bridge` dependency, the branch lockfile was reconciled in commit `3cfaff93fa50419da7e19e735daf2c3480a28567`; its new blob is `a46c0a6fa66c75b81d8786f1a7f318abacf19a93`. The Macaly project itself was not modified.

### Convex source comparison

A read-only hash comparison verified 21 of the 29 original, non-generated Convex files now match Macaly exactly (including the 14 previously wrapped files restored to their embedded TypeScript source and seven other unchanged files). The eight substantive differences remain in:

- `cahier.ts`
- `cahier_plus.ts`
- `messages.ts`
- `notifications.ts`
- `posts.ts`
- `profiles.ts`
- `schema.ts`
- `uploads.ts`

The added `shopAccess.ts` is migration-only. Its role matrix is: sellers can read, record sales/debts and create contacts; managers also have accounting/stock/product write permissions; shop administration is owner-only. Its four tests cover only this pure matrix, not database enforcement.

### Frontend/backend mismatches verified

- The frontend upload helper and call sites still expect `generateUploadUrl()` to return a URL string, without a purpose. The backend now requires a purpose and returns `{ uploadUrl, uploadToken }`; the frontend does not call `claimUpload`. Post, profile and message media flows are therefore incompatible.
- Frontend Cahier calls do not pass the new `idempotencyKey` required by the backend entry mutation.
- Notifications created by the migration backend use `readAt: 0`; unread index queries omit legacy rows whose `readAt` is undefined.
- The upload claim flow does not bind a claim token to the storage ID from the specific upload URL; profile MIME validation also accepts missing content type.
- Membership lookup via `.unique()` assumes there are no duplicate legacy memberships. Message query limits need corresponding UI pagination.
- These findings are recorded for targeted fixes; no existing backend source was wholesale overwritten.

### Independent build verification

- Vercel project `horizon-v4-preview` is separate from `horizon-pwa`. Its staging build log confirms the app root is `horizon-v4/`; Node 24 is used.
- A fresh isolated sandbox install added 533 packages and `npm run test:run` passed: four files, 15 tests.
- `npx tsc --noEmit` and `npm run build` both fail because `convex/_generated/api`, `dataModel` and `server` files are absent. The build reaches Vite's module transformation, then fails resolving `@/convex/_generated/api`.
- No independent Convex Preview deployment or credentials were verified, so codegen and schema deployment remain blocked. No generated files were fabricated.
- The separate Vercel staging deployment remains failed. Neither `horizon-pwa` production settings nor GitHub `main` were changed.

### Next actions

1. Authenticate to a new independent Convex Preview and verify its URL/environment; never use Macaly Live.
2. Generate Convex code for that Preview and verify schema/index deployment.
3. Integrate frontend upload intent/claim and Cahier idempotency payloads.
4. Fix the upload validation and legacy notification/member edge cases; add mutation-level tests.
5. Replace remaining Macaly Google, App Files and assistant/LLM integrations with tested independent services.
6. Re-run install, tests, TypeScript and build, then deploy and inspect logs only on the isolated Vercel staging project.
