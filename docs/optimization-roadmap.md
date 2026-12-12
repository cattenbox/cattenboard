# Cattenbox engineering review and optimization roadmap

Reviewed on 2026-12-12 against `main` at `a6e98d5`. The first two P0 changes have been implemented locally. The next focus is dragging and snapping.

The original review and estimates follow. The [workspace results](#application-shell-and-route-loading) record the changes, regression checks and measurements since that review.

## Priorities

Estimates are rough engineering days for one developer. Some work overlaps, particularly the application shell and route changes. Revisit estimates after collecting baseline measurements.

| Priority | Work | Estimate | Evidence of completion |
| --- | --- | ---: | --- |
| P0 | Restore build and CI coverage | 1–2 days | A clean checkout passes the build, type checks and core editor tests |
| P0 | Move board state out of the application root | 5–8 days | Board switching, saving and navigation pass regression tests |
| P0 | Reduce drag and snap work | 3–5 days | Large-board traces improve while snap results stay consistent |
| P1 | Reduce list query costs | 2–4 days | Query plans and response sizes improve on large projects |
| P1 | Reduce initial route payloads | 2–3 days | Landing and public routes load fewer editor dependencies |
| P1 | Verify collaboration recovery | 4–7 days | Reconnected clients converge and acknowledged edits survive restarts |
| P1 | Verify AI job transitions and accounting | 3–5 days | Retries and duplicate callbacks produce one intended result and charge |
| P2 | Separate MCP and editor responsibilities | 3–5 days | Existing tool contracts and editing workflows pass regression tests |

## Evidence and limits at the reviewed revision

The review covered selected source files, build configuration, CI workflows, four test files and a local snapping microbenchmark. The working tree was clean at review time.

- **Passed** — 30 tests across [alignment snapping](../tests/alignmentSnap.test.ts), [board saving](../tests/boardSave.test.ts), [layout checks](../tests/boardLayoutCheck.test.ts) and [article save state](../tests/articleSaveState.test.ts).
- **Blocked locally** — the frontend type check reported unresolved imports. The installed Bun version was 1.2.4, while [package.json](../package.json) and [CI](../.github/workflows/ci.yml) specify 1.4.5. Ten direct dependencies were missing locally, including Yjs, TipTap collaboration extensions and Trigger.dev packages. Repeat the check after a frozen install before attributing errors to the revision.
- **Unverified** — the full build, complete test suite, Chrome user flows, production query plans and deployed assets. The performance targets below are provisional. Collaboration and AI failure scenarios are test cases, with no confirmed data loss or duplicate billing observed in this review.

## Phase 1 — Establish a reliable baseline

### Build and release checks

1. Match the pinned Bun version, run `bun install --frozen-lockfile`, then repeat the checks in [CI](../.github/workflows/ci.yml). Record any remaining errors separately from installation failures.
2. Add a server type-check configuration covering the full backend. The [root configuration](../tsconfig.json) includes the frontend and shared code. The [worker configuration](../tsconfig.trigger.json) explicitly includes only selected server modules alongside the worker and shared code.
3. Run a small editor smoke suite on pull requests. The current CI invokes Bun tests and the build, while the [Playwright suite](../playwright.config.ts) has a separate entry point. Schedule longer collaboration, AI, mobile and large-board scenarios separately. Track flaky failures and execution time.
4. Inspect the final [Docker image](../Dockerfile) after a production build. [Vite](../vite.config.ts) creates hidden source maps and [Hono](../server/app.ts) serves the assets directory. Verify Sentry receives the maps and exclude them from public assets. Check whether the direct Darwin ARM dependencies are necessary on a clean Linux build.

### Measurement protocol

Record the commit, device, browser version, viewport, device pixel ratio, network profile and fixture for each comparison. Use identical fixtures before and after a change. Report cold and warm loads separately. Record frame times during a repeatable interaction, including long frames and memory growth.

| Scenario | Provisional target |
| --- | --- |
| Cold landing page | Under 250 KB of initial compressed JavaScript and LCP under 2.5 s |
| Interaction and visual stability | INP under 200 ms and CLS under 0.1 at the 75th percentile of real visits |
| Board opening | First successful edit within 3 s on the agreed reference board |
| Drag with 1,000 shapes | Approximately 60 FPS on a 60 Hz display |
| Zoom with 5,000 shapes | At least 50 FPS |
| Pan with 10,000 shapes | At least 40 FPS |
| Repeated navigation through 100 images | Memory settles after cache eviction |

## Phase 2 — Reduce work on common paths

### Application shell and route loading

The [route tree](../src/routeTree.tsx) now loads the workspace on the first workspace route or command palette request. Landing, public and sign-in routes can start without the workspace. Once started, the workspace stays mounted during client-side navigation to track AI jobs and outgoing saves. [App.tsx](../src/App.tsx) dropped from 4,784 to 2,335 lines. It still coordinates AI actions and dialogs.

- [Board sessions](../src/features/board/useBoardSession.ts) own route changes, loading and document identity. Changing the board or access scope cancels old loads and detaches the previous room.
- [Editor state](../src/features/board/useBoardEditor.ts), [article split views](../src/features/board/useBoardArticles.ts), [file operations](../src/features/board/useBoardFiles.ts), [media](../src/features/board/useBoardMedia.ts), [presence](../src/features/collaboration/useBoardPresence.ts) and [draft review](../src/features/collaboration/useBoardDraftReview.ts) have separate hooks.
- [Persistence](../src/features/board/useBoardPersistence.ts) submits pending local edits on navigation. The [save client](../src/features/board/boardSaveClient.ts) serializes saves per board. Reopening a board replaces the revision baseline, so a late response cannot overwrite it.
- In no-login mode, edited boards and split-view drafts stay in memory for the lifetime of the tab. Refreshing or closing the tab discards them. Shared documents continue to use their own access scope.

#### Production build comparison

Both builds used Bun 1.4.5, the same installed dependencies, a test API endpoint and no Clerk key, Sentry DSN or analytics script. For each route, sum the gzip size of each unique JavaScript file referenced by the HTML entry, module preloads, the route component, its workspace if applicable and their static imports. The totals exclude CSS, fonts, data requests and tools opened later.

| Route | Before, gzip bytes | After, gzip bytes | Reduction |
| --- | ---: | ---: | ---: |
| Landing | 951,266 | 392,572 | 58.7% |
| Public board | 988,549 | 557,091 | 43.6% |
| Public article | 951,991 | 387,131 | 59.3% |
| Workspace home | 973,987 | 836,193 | 14.1% |
| Board editor | 1,037,335 | 1,009,654 | 2.7% |

The landing page still exceeds the provisional 250 KB target. The board editor now spans 44 files, up from 36. Measure request waterfalls, execution time and time to first edit on a reference device before drawing conclusions about runtime performance.

#### Verification

Bun passed 918 tests across 131 files. The frontend, server, worker and editor test types passed, as did the production build. The [save-client tests](../tests/boardSaveClient.test.ts) cover delayed replies, per-board queues and a reopened board's revision. The [editor suite](../e2e/editor.e2e.ts) now includes switching during a pending save, split-view restoration and opening a template from a cold landing page.

Chrome checks through the Codex extension covered editing, undo, back and forward navigation, template creation and reopening a changed split-view draft. Local simulated responses covered delayed saves, an obsolete shared-board load and anonymous access to a public board. The standalone Playwright runner and live cloud services were outside this local verification.

### Canvas dragging and snapping

[CanvasBoard.tsx](../src/features/board/components/CanvasBoard.tsx) already uses viewport culling, image caching and animation-frame scheduling. During single-shape dragging, the handler still filters the canonical shape list and calculates other shapes’ bounds on each move. [computeAlignmentSnap](../src/features/board/alignmentSnap.ts) then builds coordinate arrays and scans for guides.

The local Bun microbenchmark used synthetic rectangles, 50 warm-up calls and 200 timed calls per size. Each moving rectangle was also present in the candidates, so this workload favors exact matches. The timings exclude candidate preparation, React updates, Konva drawing and network activity.

| Candidates | Median | P95 |
| ---: | ---: | ---: |
| 100 | 0.035 ms | 0.162 ms |
| 1,000 | 0.093 ms | 0.270 ms |
| 5,000 | 0.409 ms | 0.729 ms |
| 10,000 | 0.760 ms | 1.166 ms |

First cache candidate bounds at drag start, following the existing group-drag approach. Invalidate affected entries when remote edits move, remove or add shapes. Compare complete frame traces before adding a spatial index. If scans still dominate, evaluate separate X and Y coordinate indexes for alignment and a spatial index for viewport or selection queries. Distant shapes can share an alignment axis, so restricting snapping to nearby rectangles can change behavior.

Cover ties, zoom-dependent thresholds, offscreen alignment, modifier-key bypass, multi-selection and remote edits during a drag.

### Board and article lists

The [board list](../server/routes/boards.ts) evaluates a [JSONB expression](../server/boardArticleRefs.ts) against snapshots to find article references. The [article list](../server/routes/articles.ts) reads document content to extract embedded board IDs. Both return all matching project entries. The [article picker](../src/components/ArticleInsertModal.tsx) and [editor](../src/features/articles/components/ArticleEditor.tsx) use these references to prevent circular embedding.

1. Measure query time, rows scanned, content bytes read and API response sizes on small and large projects. Use representative data and `EXPLAIN (ANALYZE, BUFFERS)` in a test database.
2. Add stable cursor pagination, initially 30–50 records per page, with an ID tie-breaker. Update pickers and search so later pages remain discoverable. Verify indexes against actual query plans.
3. If content extraction dominates, materialize references on write. Preserve workspace and owner identity, reference direction, and the distinction between a linked board and an embedded board. Account for ordinary saves, collaborative snapshots, draft merges and version restores.
4. Backfill existing records and compare derived references with current extraction results before switching reads. Keep the existing read path available during rollout. Verify circular-reference checks across page boundaries.

## Phase 3 — Verify recovery and consistency

### Multiplayer editing

Use the [multiplayer specification](tech-spec-multiplayer-ai-harness.md) and existing [multiplayer scenarios](../e2e/multiplayer.e2e.ts) to exercise the [room manager](../server/collaboration/roomManager.ts), [Yjs persistence](../server/collaboration/yjsPersistence.ts) and [client store](../src/features/collaboration/BoardCollaborationStore.ts).

| Scenario | Expected outcome |
| --- | --- |
| Edit offline, reconnect and reopen | Clients converge and the reopened board contains the merged edits |
| Restart the server after an acknowledged update | The recovered room includes that update |
| Edit the same shape from two tabs | Both clients converge without repeated writes |
| Merge a draft while another editor works | Concurrent edits survive or the user sees a conflict |
| Revoke editing permission during a session | Subsequent unauthorized writes are rejected |
| Keep a busy room open for an extended period | Memory and pending updates stay bounded after compaction |

Track active rooms, connections, document bytes, pending writes, compaction duration, reconnect success and recovery latency. Use these measurements to select the next persistence or room-management change.

### AI jobs and accounting

Use [shared job definitions](../shared/aiJobs.ts) and the [durable worker specification](tech-spec-trigger-durable-worker.md) as the starting point. Trace transitions across [job storage](../server/aiJobs.ts), [internal routes](../server/routes/internalAiJobs.ts), [worker execution](../trigger/lib/workflowCore.ts) and [client updates](../src/features/ai-jobs/useAiJobStream.ts).

For both supported execution modes, test duplicate callbacks, retries after a partial commit, cancellation during processing, stalled runs, refresh during review and delayed events after completion. Verify the persisted status, visible result, draft count and usage ledger together. Apply existing refund eligibility rules. Track completion time, retry rate, stalled jobs, cost per successful task and reconciliation failures by task type.

## Phase 4 — Follow-up work

Split [MCP routes](../server/routes/mcp.ts) by tool family while keeping authorization, validation and draft policy consistent. Extract [article editor](../src/features/articles/components/ArticleEditor.tsx) features behind independently testable boundaries. Protect tool schemas, draft review, undo history and collaborative editing with regression tests.

For product work, prioritize direct navigation between linked boards and articles, visible offline and sync status, and easier navigation on large boards. Evaluate selection-scoped AI edits, partial version recovery and mobile review workflows against observed user friction. Reassess broader features such as template libraries and presentation mode after the core workflows have measurable baselines.
