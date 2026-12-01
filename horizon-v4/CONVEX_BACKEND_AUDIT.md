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
