# Cattenbox engineering review and optimization roadmap

Reviewed on 2026-12-12 against `main` at `a6e98d5`. The build and workspace changes landed in [PR #80](https://github.com/cattenbox/cattenboard/pull/80). The drag and snap changes landed in [PR #81](https://github.com/cattenbox/cattenboard/pull/81). List and initial route optimizations landed in [PR #82](https://github.com/cattenbox/cattenboard/pull/82). Commit `82afb82` covers collaboration recovery and AI job accounting. The [Phase 4 changes](#phase-4--follow-up-work) cover the remaining engineering priority and three navigation and sync improvements. The [Chrome checks](#chrome-regression-checks) cover search, article navigation, synchronization and version previews.

The original review and estimates follow. The [workspace](#application-shell-and-route-loading), [route payload](#initial-route-payloads), [drag](#canvas-dragging-and-snapping), [list](#board-and-article-lists), [multiplayer](#multiplayer-editing) and [AI job](#ai-jobs-and-accounting) sections record subsequent changes, regression checks and measurements.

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

After the workspace extraction, the landing page still exceeded the provisional 250 KB target. The board editor spanned 44 files, up from 36. Measure request waterfalls, execution time and time to first edit on a reference device before drawing conclusions about runtime performance.

#### Verification

Bun passed 918 tests across 131 files. The frontend, server, worker and editor test types passed, as did the production build. The [save-client tests](../tests/boardSaveClient.test.ts) cover delayed replies, per-board queues and a reopened board's revision. The [editor suite](../e2e/editor.e2e.ts) now includes switching during a pending save, split-view restoration and opening a template from a cold landing page.

Chrome checks through the Codex extension covered editing, undo, back and forward navigation, template creation and reopening a changed split-view draft. Local simulated responses covered delayed saves, an obsolete shared-board load and anonymous access to a public board. The standalone Playwright runner and live cloud services were outside this local verification.

#### Initial route payloads

On 2026-12-13 the baseline was `d74838b` plus the [project list changes](#board-and-article-lists) in this checkout. Both builds used Bun 1.4.5, the same installed packages and a same-origin API with analytics disabled. These are separate comparisons from the earlier workspace extraction.

- The [landing page](../src/components/LandingPage.tsx) uses CSS transitions and a one-time intersection observer for section entrances. It respects reduced motion. The shared [theme settings](../src/lib/themeColor.ts) no longer import the dropdown menu.
- The [public board](../src/features/board/components/PublicBoardView.tsx) loads the [sanitized article body](../src/features/articles/components/PublicArticleBody.tsx) when a reader opens an article. The standalone article page keeps its reading progress effect and heading navigation.
- The [split pane](../src/features/board/components/BoardArticleSplitPane.tsx) loads the rich text editor when needed. [Vite](../vite.config.ts) keeps Floating UI and Yjs separate from TipTap so menus and board collaboration can start independently.
- Without a Clerk key, the landing page and public views skip the Clerk React entry. Without a DSN, the build drops [Sentry initialization and React error handlers](../src/instrument.ts). Configured builds still initialize monitoring before rendering.

The table sums gzip bytes once per JavaScript file. Each row starts with a fresh page load. The file counts and percentage reductions refer to builds without either service. The last column uses test values for both Clerk and Sentry and includes only bundled JavaScript. It excludes scripts fetched by those services at runtime.

| Route | JS files before → after | No services, gzip bytes before → after | Reduction | Both services, gzip bytes before → after |
| --- | ---: | ---: | ---: | ---: |
| Landing | 13 → 16 | 395,354 → 224,629 | 43.2% | 435,010 → 382,094 |
| Public board | 24 → 25 | 561,440 → 370,757 | 34.0% | 601,083 → 528,230 |
| Public article | 12 → 11 | 389,954 → 239,917 | 38.5% | 429,613 → 397,380 |
| Workspace home | 41 → 49 | 843,781 → 587,796 | 30.3% | 883,407 → 723,660 |
| Board without a split pane | 45 → 48 | 1,019,102 → 726,696 | 28.7% | 1,058,717 → 862,552 |

Only the build without services met the 250,000-byte landing target. Most routes now request more files. On the test board, opening the split editor for the first time added six files totaling 201,837 gzip bytes. Reading a linked article on a public board added one file of 13,512 gzip bytes. Measure LCP, first edit and the cost of opening the split pane on a throttled reference device before inferring a latency improvement.

#### Route regression checks

Run `bun run build --manifest` and then [`bun scripts/check-route-payloads.ts`](../scripts/check-route-payloads.ts). Add `--clerk` or `--sentry` to the second command for each configured service. The script follows the entry and route components' static imports, checks source maps for unexpected dependencies and rejects circular chunk imports. A trial split left the canvas and its React renderer in mutually dependent files and broke both board views in Chrome. [CI](../.github/workflows/ci.yml) now checks the build without services against the landing budget and repeats the dependency checks with Clerk configured.

Chrome through the Codex extension requested exactly the predicted JavaScript files on all five cold routes before and after the change. Local servers disabled caching and supplied sample public data. Checks covered language switching, the theme menu, scrolling to pricing, article heading navigation, reading a board's linked article, reopening a split draft with its title and body intact, and creating a board with an article from a template. The configured builds were checked offline. Live sign-in, telemetry delivery and production timing remain unverified.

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
- Bun passed 928 tests across 132 files. The production build and frontend, server, worker, editor and canvas type checks passed. The full `tsconfig.e2e.json` check reported the same 41 errors in five unrelated test files on both revisions. [Phase 4](#phase-4--follow-up-work) fixes these fixtures and adds the check to CI.

### Board and article lists

The [board](../server/routes/boards.ts) and [article](../server/routes/articles.ts) endpoints now support cursor pagination. Home lists and the article sidebar request 40 summaries at a time with `includeReferences=false`. These queries omit both the board snapshot expression and the article body. The two insertion pickers request reference data only when open.

#### API and compatibility

- Pass `limit` from 1 to 100. A paged response contains `nextCursor`, which is null on the last page. Send the opaque cursor with the same project and workspace to continue. A cursor without a limit uses 40. Invalid parameters return HTTP 400.
- [Cursor handling](../server/projectList.ts) orders by descending update time and descending ID. It keeps the database timestamp's microseconds so rows within one millisecond remain distinct. The authenticated owner, workspace and project filter every query. A cursor grants no access.
- Omitting both `limit` and `cursor` preserves the unpaged response. References remain enabled by default. Existing clients can continue to read the full list during rollout. Deploy the API before the frontend to enable pagination.
- The [client](../src/features/home/projectLists.ts) checks both linked and embedded board IDs when offering articles, and referenced article IDs when offering boards. If circular references exclude an entire page, the picker follows the next cursor. [Workspace search](../server/routes/workspaces.ts) continues to search the whole project independently of loaded pages.

#### Measurements

The baseline was `d74838b`. The comparison used Bun 1.4.5 and a disposable PostgreSQL 16.4 instance on macOS arm64. Each synthetic board contained 80 rectangles and an article reference. Each article contained 40 paragraphs, a linked board and an embedded board. The two projects held 24 and 2,000 rows of each kind. Test timestamps included equal values and distinct microseconds within the same millisecond.

The table compares the old full response with the first summary page. Times are medians of seven warm in-process Hono requests after two warm-ups, including local database access and response serialization. Authentication was simulated. Response sizes are uncompressed JSON bytes.

| List | Rows in project | Rows returned before → after | Median ms before → after | Response bytes before → after |
| --- | ---: | ---: | ---: | ---: |
| Boards | 24 | 24 → 24 | 0.60 → 0.41 | 4,449 → 3,708 |
| Articles | 24 | 24 → 24 | 0.88 → 0.30 | 8,969 → 8,045 |
| Boards | 2,000 | 2,000 → 40 | 18.26 → 0.23 | 380,862 → 6,402 |
| Articles | 2,000 | 2,000 → 40 | 41.05 → 0.35 | 764,764 → 13,724 |

The large project held 20,784,950 bytes of board snapshots and 18,256,950 bytes of article content, measured as JSONB rendered to text. Summary queries access neither field. These sizes describe logical content, not physical disk reads.

`EXPLAIN (ANALYZE, BUFFERS)` showed that adding a limit alone still scanned all 2,000 matching rows. With the [project list indexes](../drizzle/0020_project_lists.sql), both page 1 and page 40 read 41 rows, including one to detect another page. For the large project's first page, shared buffer hits fell from 6,032 to 4 for boards and from 506 to 13 for articles.

The first page with references took 0.58 ms for boards and 1.25 ms for articles. Keep reference extraction on demand for now. Persisting reference lists would add work to ordinary saves, collaborative projections, draft merges and restores. Revisit that trade-off if production picker traces show significant extraction costs. The separate search endpoint and legacy unpaged requests still scale with project size.

#### Verification and rollout

- Apply migration `0020_project_lists` through the existing Drizzle migrator. It adds two indexes without changing document data. On busy installations, account for write blocking during regular index builds.
- Run [client and cursor tests](../tests/projectLists.test.ts) with `bun test tests/projectLists.test.ts`. For the [route integration test](../tests/projectLists.postgres.test.ts), point `DATABASE_URL` at a migrated disposable PostgreSQL database and run `TEST_PROJECT_LISTS=1 bun test tests/projectLists.postgres.test.ts`.
- A local comparison traversed all 50 pages for each large list with references on and off. All 2,000 IDs appeared exactly once per traversal. Every returned field matched its baseline value. The integration test also verified caller scope, tied timestamps, malformed cursors and search beyond page one.
- Chrome checks through the Codex extension used the real list components and routes with test authentication. All five views reached the last item. Both pickers excluded 42 of 85 candidates, including the entire first page. A simulated HTTP 503 on page two preserved the first 40 items and retry loaded the remaining items.

## Phase 3 — Verify recovery and consistency

### Multiplayer editing

The [WebSocket provider](../src/features/collaboration/BunWebSocketProvider.ts) used to clear the pending flag when the socket accepted a frame. Peers could see an edit while it was still waiting for the [Yjs update log](../server/collaboration/yjsPersistence.ts). A server restart in that gap could lose an edit that the sender considered saved.

#### Write confirmation and replay

- The [room manager](../server/collaboration/roomManager.ts) advertises `supportsWriteReceipts` in `session_ready`. An updated client adds a positive variable-length integer after the length-prefixed Yjs update. Board and article messages keep their existing frame types. Older clients can send untagged frames. Clients connected to older servers still use the previous send-based behavior.
- After a successful append, the server sends `write_persisted` to each writer for its latest ID in that batch and document. A failed append retains the updates and receipts for retry. The [client store](../src/features/collaboration/BoardCollaborationStore.ts) and article channels only clear pending changes when the latest ID matches. This also covers deletions that leave a Yjs state vector unchanged.
- The server processes a connection’s article frames in order. An interrupted access lookup forces a reconnect so the next edit cannot be acknowledged without its predecessor. On reconnect the client replays dirty documents. Closing an article pane preserves pending edits for the lifetime of the provider. Closing the tab before acknowledgement can still lose those edits.
- The [status pill](../src/components/collaboration/ConnectionStatusPill.tsx) previously flashed **Synced** as soon as the connection reopened. The provider now controls the flash and waits for the first board sync and all outstanding writes.
- The default append delay remains 1.5 seconds with a 10-second maximum batching window. A receipt covers the committed update log. Legacy snapshot updates and compaction can finish later.

#### Recovery checks

Run `bun test tests/multiplayerFullStack.test.ts tests/pr70RoomAndPersistenceFixes.test.ts tests/collaborationRoomManager.test.ts tests/boardDraftsRoutes.test.ts`. The [multiplayer specification](tech-spec-multiplayer-ai-harness.md) and [browser scenarios](../e2e/multiplayer.e2e.ts) describe the surrounding workflows.

| Scenario | Observed result |
| --- | --- |
| Delay or retry a write | A peer saw the edit before it was durable. The sender stayed pending through the failed append, and a late receipt could not clear a newer deletion. |
| Reconnect with board and article edits | A Chrome test page used the status component, two real providers, test accounts and local PostgreSQL. Reopening the offline pane kept the title. The board confirmed first. The indicator flashed once after the paused article write completed. Both clients retained the merged content after reload. |
| Restart after acknowledgement | In five runs, a Bun process exited without shutdown or a final flush. A fresh process recovered the shape and article title from PostgreSQL with one log entry each and an unchanged legacy board snapshot. |
| Edit one shape from two clients | Position and text changes both survived reload. Reconnecting a clean client did not add another log entry. |
| Merge a draft or revoke access | [Draft tests](../tests/boardDraftsRoutes.test.ts) preserved unrelated human edits and detected conflicts. [Room tests](../tests/collaborationRoomManager.test.ts) rejected writes after downgrade and closed revoked connections. |

The restart checks used a 25 ms append delay and a 60 s projection delay. Median time to the first board and article sync in the recovery process was about 22 ms on loopback, including 15 ms polling. This measurement excludes process startup and does not predict production latency.

#### Busy room measurements

One local Bun process ran a room and two WebSocket clients against disposable PostgreSQL. One client moved the same rectangle 60,100 times, in bursts of ten with a 3 ms append delay. Each burst waited for acknowledgement and peer convergence. The run lasted 100 seconds.

- The server compacted every 100 batches. Across 60 compactions, the median database operation took 1.70 ms and p95 took 2.20 ms. The remaining ten log entries replayed over the last snapshot in 2.56 ms and restored the final position. Five clean reconnects left the sequence at 6,010.
- At nine sample points after acknowledgement, pending updates and receipts were empty. The encoded server document ranged from 504 to 511 bytes. The editing client’s encoded document grew from 740 to 232,655 bytes. Combined process heap after garbage collection grew from 18.6 to 70.2 MB.
- A separate 10,100-edit run retained one undo step per edit. Clearing the test client’s undo history reduced heap from 26.8 to 18.3 MB. The application still retains undo history. Profile longer sessions with realistic gestures and separate client and server processes before choosing an undo limit. These runs establish recovery across compactions but leave long-term memory bounds open.

### AI jobs and accounting

#### Changes and recovery rules

A failed job update used to leave the generated output in the database. Retrying could create a second draft or apply the same edit twice. The [commit route](../server/routes/internalAiJobs.ts) now locks the job and writes the output rows, result reference, replay key, round history and job status in one PostgreSQL transaction. Room notifications and version checkpoints follow a successful commit. A retry can also reuse a ready draft left by an older server if its source job, owner and board match.

- The [worker](../trigger/lib/workflowCore.ts) returns a completed result on retry. For a draft awaiting review, it reuses the waitpoint key for that round and generates again only on a revision request.
- [Progress updates](../shared/aiJobs.ts) cannot reopen a completed job or move a draft back into generation in the same round. The [job repository](../server/aiJobs.ts) checks the review round under lock so an old timeout cannot close a new revision. The [progress UI](../src/features/ai-jobs/useAiJobStream.ts) ignores delayed messages and displays the final status even for older rows with stale labels.
- After five minutes without updates, a [status read](../server/routes/aiJobs.ts) can check the matching dispatcher. A confirmed failure or cancellation can refund an eligible pre-output charge once. The run ID, status, revision and last update must still match the original lookup. A failed revision keeps the previous draft available for review and retains its charge. A missing local run after a restart leaves the job unresolved until its outcome can be confirmed.

#### Verification and limits

Run `TEST_AI_JOBS=1 bun test tests/aiJobs.postgres.test.ts` against a migrated, disposable PostgreSQL database. The [integration tests](../tests/aiJobs.postgres.test.ts) use signed callbacks for both `trigger` and `local_async`. They deliberately fail the job write after saving a draft, editing a board, creating a board, generating an article or recording an image. All ten combinations rolled back the output. Two concurrent retries then produced one output and one charge per job. A stale failure report left a second charge intact, and three concurrent matching reports refunded it once.

The [route](../tests/aiJobsRoutes.test.ts), [worker](../tests/triggerTasks.test.ts) and [client](../tests/aiJobFrontend.test.ts) tests cover cancellation, delayed events and recovery across revisions. In Chrome, a local test page used the real progress component and an isolated database. Reloading during review, replaying progress, submitting a revision twice and expiring review left one draft and one charge. The final status and action both indicated completion after reload.

These checks used simulated worker and model responses. Object storage sits outside the SQL transaction. Retries reuse the default asset ID, but an interrupted upload can leave an unreferenced object. Verify hosted Trigger.dev and storage behavior separately. Track task duration, retries, stalls, cost per successful task and reconciliation failures by task type in production.

## Phase 4 — Follow-up work

### MCP and article editing

The [MCP route](../server/routes/mcp.ts) handles HTTP, authentication and JSON-RPC. The [registry](../server/routes/mcp/registry.ts) builds the published catalog and dispatch table from five families covering workspace search, boards, articles, drafts and inspection. It rejects duplicate names and checks workspace scope before invoking a handler. [Access checks](../server/routes/mcp/access.ts) and draft policy remain shared.

All 14 serialized tool definitions matched the catalog from `82afb82` byte for byte, including order. A missing arguments object still defaults to an empty object. Explicit `null`, arrays and strings now return invalid parameters (`-32602`). The [protocol](../tests/mcpServer.test.ts) and [draft](../tests/mcpDraftTools.test.ts) tests cover malformed calls, token scope, review and publication.

The [article editor](../src/features/articles/components/ArticleEditor.tsx) delegates [document loading and saving](../src/features/articles/useArticleDocument.ts), [extension setup](../src/features/articles/articleEditorSetup.ts), [AI actions](../src/features/articles/useArticleAssistant.ts) and [slash commands](../src/features/articles/useArticleSlashMenu.ts). [Session tests](../tests/articleSession.test.ts) check that undo stops at the loaded content, Yjs owns collaborative history, and late sync and generated text cannot update a closed article.

### Navigation and sync

- **Linked boards** — A full-page article offers a return action when it has a source board. It saves pending changes before leaving. A failed save or a newer edit keeps the article open. [Board links](../src/features/articles/articleLink.ts) carry owner and share parameters only to the matching source board.
- **Sync state** — The [status indicator](../src/components/collaboration/ConnectionStatusPill.tsx) tracks pending board and article writes even when connected. The offline message asks users to keep the tab open. The [multiplayer tests](../tests/multiplayerFullStack.test.ts) cover a pending article write with a delayed acknowledgement.
- **Large boards** — Open the [command palette](../src/components/CommandPalette.tsx) with Cmd+K or Ctrl+K and type words from a label, title or excerpt. Choosing a result centers and selects the object. [Local search](../src/features/board/boardSearch.ts) indexes visible text when a query is present, excludes asset URLs and IDs, and shows up to 12 results. Exact matches come first, followed by prefixes and then matches containing all words.

The [large-board case](../tests/boardNavigation.test.ts) places an exact match after 10,000 prefix matches. With Bun 1.4.5, five warm-ups and 50 measured iterations, index construction took 0.74 ms at the median and 1.06 ms at p95. Searching for `map` took 0.05 ms and 0.36 ms respectively. These local timings exclude rendering, network requests and viewport movement.

### Product assessment

| Workflow | Evidence and recommendation |
| --- | --- |
| Selection-scoped AI | The board supports clustering selected items. Article rewrites check the selected text again before applying a result. Track rejected previews and edits made while waiting before expanding direct edits. |
| Partial version recovery | The [restore service](../server/boardVersions.ts) saves a checkpoint and restores a whole board. The [review drawer](../src/components/collaboration/DraftReviewDrawer.tsx) states the restore scope. Both the drawer and the [canvas comparison](../src/components/collaboration/CanvasDiffOverlay.tsx) reserve selection controls for drafts. Investigate recovery requests involving individual objects before adding a partial restore. Any trial needs to cover frame children, connector endpoints and concurrent edits. |
| Mobile review | [Compact review tests](../tests/mobilePadWave2.test.tsx) cover the sheet sizes, filters and full-board restore label. Check tap targets and the path from preview to approval on a real phone before changing the layout. |
| Templates and presentation | The [template gallery](../src/features/templates/TemplateGalleryModal.tsx) and [presentation controls](../src/features/board/components/PresentationOverlay.tsx) already exist. Measure time to the first useful edit and the share of presentations reaching a second frame before extending these workflows. |

The assessment uses code and local regression cases. Production usage and physical device behavior remain unmeasured.

### Verification on 2026-12-13

- Bun 1.4.5 passed 982 tests across 137 files with `TEST_PROJECT_LISTS=1` and `TEST_AI_JOBS=1` against a migrated, disposable PostgreSQL database.
- Frontend, server, worker and E2E TypeScript checks passed. The [shared rectangle fixture](../e2e/helpers/rectangle.ts) and missing opacity values resolve the 41 earlier errors. [CI](../.github/workflows/ci.yml) now checks the complete E2E project.
- Production builds with and without Clerk passed all five route payload budgets. Vite still warns about the 534 kB minified editor chunk.

#### Chrome regression checks

The Codex Chrome extension drove the local development app in an existing Chrome profile. The no-login build used seed boards. Collaboration used the [in-memory test server](../e2e/helpers/collabTestServer.ts), test identities and a local substitute for the article library's Clerk controls. These were targeted browser checks. The complete Playwright suite, production authentication and physical mobile devices were outside this run.

| Scenario | Result |
| --- | --- |
| [Board search](../e2e/editor.e2e.ts) | Reversed Chinese and English search terms selected the expected sticky. Searching centered it without creating an undo entry. ArrowRight moved it one canvas unit. Undo restored the original minimap geometry. |
| Article editing | A new template opened its paired article. Undo stopped at the loaded content. Redo and an immediate close and reopen preserved both the edited text and title. |
| Linked board | A simulated HTTP 503 kept the dirty article open. Editing during a delayed save also prevented navigation. The newer title survived reload. A successful return kept the original board and owner, and the split editor showed the latest title. |
| Collaboration | Holding acknowledgements kept the indicator pending for both a board edit and an article-only edit. An edit made during a WebSocket interruption appeared once after reconnect and reload. Two tabs shared changes and each could undo its own input independently. |
| [Version and draft review](../e2e/aiHarnessDraft.e2e.ts) | Chrome exposed draft actions in a historical comparison popover. After the fix, desktop and 390 × 844 previews showed the full-board restore action without per-item controls. Rejecting and reselecting a draft item changed the count from one to zero and back. No restore or merge was performed. |
