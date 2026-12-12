# Cattenbox engineering review and optimization roadmap

Reviewed on 2026-12-12 against `main` at `a6e98d5`. The build and workspace changes landed in [PR #80](https://github.com/cattenbox/cattenboard/pull/80). This revision covers drag and snap performance. The next priority is to measure board and article list queries.

The original review and estimates follow. The [workspace results](#application-shell-and-route-loading) and [drag results](#canvas-dragging-and-snapping) record subsequent changes, regression checks and measurements.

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

At `a0c2ffc`, [CanvasBoard](../src/features/board/components/CanvasBoard.tsx) rebuilt every target's bounds on each single-shape move. Group drags captured targets once and could keep snapping to a position a collaborator had changed or deleted.

Both paths now create a [drag session](../src/features/board/dragAlignment.ts) at gesture start. The first move with snapping enabled prepares the targets. Local previews reuse them. When the canonical shape list changes, the session walks it in board order and recalculates bounds only for new or changed geometry. This includes article height changes caused by title wrapping. Holding Cmd or Ctrl skips the lookup. Releasing the key uses the latest snapshot.

[Alignment snapping](../src/features/board/alignmentSnap.ts) scans the cached bounds directly and extends guides without building arrays of matching shapes. Keeping the full board preserves alignment with distant objects. The six-pixel threshold follows zoom. Equal distances still favor the first moving edge, then board order, then the first target edge.

#### Snap timings

Run [`bun scripts/benchmark-drag.ts`](../scripts/benchmark-drag.ts) with Bun 1.4.5. The comparison used macOS on Apple silicon and the same grid of rectangles for both versions. The baseline reproduced the two candidate preparation paths at `a0c2ffc` using that revision's snap function. The moving shapes were excluded from the candidates. The original review's exact-match benchmark included the moving rectangle and omitted candidate preparation, so its timings are not directly comparable.

All times are in milliseconds, shown as **before → after**. Each row covers 50 fresh sessions after 10 warm-ups and 200 moves within one session after 50 warm-ups. Timing includes bounds preparation and guide computation. It excludes rendering, event dispatch and network activity.

| Targets | Selection | First snap median | Subsequent move median | Subsequent move p95 |
| ---: | --- | ---: | ---: | ---: |
| 1,000 | Single | 0.158 → 0.149 | 0.179 → 0.027 | 0.369 → 0.046 |
| 1,000 | Two shapes | 0.205 → 0.120 | 0.037 → 0.015 | 0.062 → 0.020 |
| 5,000 | Single | 1.013 → 0.832 | 1.005 → 0.060 | 1.406 → 0.099 |
| 5,000 | Two shapes | 1.053 → 0.845 | 0.186 → 0.073 | 0.367 → 0.100 |
| 10,000 | Single | 1.889 → 1.538 | 2.039 → 0.116 | 2.470 → 0.194 |
| 10,000 | Two shapes | 2.064 → 1.574 | 0.458 → 0.146 | 0.666 → 0.199 |

#### Chrome comparison

A temporary production build of the [canvas harness](../e2e/canvasHarness.tsx) included both canvas versions, allowed 10,000 shapes and held the committed shape list stable during previews. Chrome 158 ran through the Codex extension at 1,736 × 966 CSS pixels, device pixel ratio 2, 100% board zoom and no network throttling. After one warm-up per version, the test alternated versions for four drags each. Each drag moved the same rectangle 444 pixels right and 200 down, then undid the move.

| Shapes | Mousemove median | Mousemove p95 | Frame interval median | Frame interval p95 | Frame samples |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 5.9 → 4.6 ms | 9.0 → 9.1 ms | 8.5 → 8.5 ms | 17.0 → 17.1 ms | 29 → 30 |
| 10,000 | 33.5 → 24.5 ms | 47.3 → 35.1 ms | 49.9 → 41.7 ms | 74.7 → 58.3 ms | 32 → 33 |

Mousemove durations cover 32 events per version and size, measured from window capture through the canvas handlers. Frame intervals come from successive animation callbacks during the drag. At 10,000 shapes the longest interval fell from 85.7 to 66.6 ms, but intervals above 25 ms remained common (24 of 32 before, 26 of 33 after). These short local runs cannot establish sustained frame rates or memory use. Profile preview updates and drawing on longer traces before adding a spatial index.

#### Regression checks

- [Snap tests](../tests/alignmentSnap.test.ts) and [drag tests](../tests/dragAlignment.test.ts) cover edge priority, guide spans, zoom, modifiers, frame children, rotation, article layout and target order. Two in-memory Yjs stores exercise peer moves, additions and deletions during a local preview.
- A separate comparison against `a0c2ffc` produced identical offsets and ordered guides for 20,000 generated inputs. Chrome checks covered single and group drops, undo and redo. Live multiplayer sessions were outside this comparison.
- Bun passed 928 tests across 132 files. The production build and frontend, server, worker, editor and canvas type checks passed. The full `tsconfig.e2e.json` check reported the same 41 errors in five unrelated test files on both revisions.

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
