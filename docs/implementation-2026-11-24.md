# Three-plan implementation — 2026-11-24

Implemented on `feat/editor-images-connectors`, preserving the pre-existing local main commit. The three plans were integrated locally in dependency order rather than waiting for three separate merges to origin/main. Nothing has been deployed or pushed.

## Implemented

1. **Editor foundation:** Clerk-optional app auth context, no-login editor support, accessible status/style landmarks, isolated Chrome E2E environment, six shared helpers and eight real editor scenarios.
2. **Image files:** owner-scoped file records and dedupe; byte validation; database fallback and S3 storage; public capability URLs; image compression, batch paste/drop, legacy data-URL migration and undo-history rewriting; distinct PNG errors. Async insertion and migration wait for active canvas gestures/text editing to finish. Upload cache includes authenticated owner identity.
3. **Diagramming:** connector labels and typography, AI edge labels, label-aware culling/PNG bounds, automatic elbow routing, normalized outline anchors, linked-node modifier-arrow shortcuts and help text. Legacy curve control-point double-click remains reset-only.

## Corrections made during implementation

- Construct clipboard/drop events in the browser realm, preserving the shared helper API.
- Measure label sizes with numeric Konva getters and give label backgrounds a hit region; preserve additive selection.
- Rotate unit side normals correctly, route back-to-back free ends without immediate reversals, and extend stubs beyond bound boxes.
- Resolve visible endpoints before detached connector drag/copy; keep curve control points in their existing stored format.
- Isolate image upload caches by owner, defer async image scene mutations during gestures, reject queued callback failures without stranding subsequent work.
- Store immutable cache metadata on S3 board-image objects. Verification uses the actual AWS SDK against a local HTTP fixture, including concurrent upload conflict cleanup.

## Verification

- `bun test`: 388 passed, 0 failed; 9,971 assertions.
- `bunx tsc --noEmit`: passed.
- `bunx tsc -p tsconfig.e2e.json --noEmit`: passed.
- Strict TypeScript check of new file routes, article-reference SQL and storage adapter: passed.
- `bun run build`: passed; existing >500 kB vendor chunk warning remains.
- `bun run test:e2e -- --workers=1`: all 28 tests passed in installed Chrome; 0 failed/skipped (40.1 seconds). Includes editor/harness, image race, diagram interactions, all routing PNG bounds, public read-only and curve reset regressions.
- Fresh isolated local PostgreSQL database: full migration sequence applied; `scripts/verify-board-files.ts` passed, covering uploads, reads, dedupe, CORS, invalid files and article-reference list projection.
- `scripts/verify-board-files-s3.ts`: passed with actual SDK HTTP writes, reads, redirect, metadata and losing-upload deletes against a disposable in-process fixture.
- Curve handle regression: observed the unintended textarea in a failing Chrome test; guard fix passed the same test and preserves one-step undo.
- Read-only review of foundation and full implementation completed; significant findings corrected and tested.

## Deployment and acceptance boundaries

Run the new `0014_mute_starhawk.sql` migration using the normal `bun run db:migrate` deployment process before serving the updated file API. This session applied it only to a new local verification database, not to an existing user database or production.

The S3 HTTP fixture validates application integration; it does not validate a real bucket's public-host/CORS configuration. Board image URLs are intentionally public capabilities with random IDs, as specified. Files are retained independently of board deletion to preserve references/history; no automatic garbage collector is introduced.

Chrome automated tests use the installed Chrome channel. Manual Chrome/Codex plugin acceptance could not be performed: browser access host unavailable; native app access returned `cgWindowNotFound`. The user was asked to open/reconnect Chrome. Authenticated Clerk flows and a real cloud bucket remain unverified.

Known retained limitation: if a pointer is released outside the browser without a pointerup/pointercancel, queued image mutations wait for a subsequent release/unmount. Clearing on blur without cancelling the canvas preview would reintroduce lost-image writes. Existing no-login limitations in non-editor routes and pre-existing topbar/minimap overlap are outside these plans.

Original plan files and the recovered prototype patch are preserved separately; the executable implementation is in source and tests.
