---
name: cattenbox-whiteboard
description: Collaborate on Cattenbox Infinite Whiteboard canvases and linked articles via MCP using the mandatory Draft → Verify (check_board_layout + render_board_preview) → Fix → Submit (submit_draft) AI Harness loop. Use whenever an agent reads, diagrams, reorganizes, or edits Cattenbox boards or articles.
---

# Cattenbox Whiteboard Agent Skill

Use this skill whenever you work on a Cattenbox Whiteboard workspace over MCP (`/mcp` or `/api/mcp`). It enforces a safe, high-craft human-AI collaboration workflow: **never overwrite an existing live board blind**—work inside an isolated Draft, structurally and visually verify every diagram, fix all layout issues before handing off, and return a clickable Visual Diff review link.

## Mandatory AI Harness Workflow

Follow these 6 steps in order for every edit to an existing board:

### 1. Inspect (Never Overwrite Blind)
- Call `list_boards` (or `search_workspace`) to locate the target `boardId` (and `boardOwnerId` for shared boards).
- Call `read_board({ boardId, boardOwnerId? })` to inspect the current `revision`, existing shapes, Frames, coordinates, and Mermaid summary.
- Call `list_drafts({ boardId, status: 'active' })` if you may be continuing an in-progress draft or addressing human review feedback.
- If the task also touches linked long-form documentation, call `list_articles` / `read_article` before drafting article changes.

### 2. Isolate (Create a Draft)
- On **existing boards**, always call `create_draft({ boardId, boardOwnerId?, title, summary })` to branch an isolated `editing` draft without mutating the live canvas or disrupting online collaborators.
- Only call `create_diagram_board` when the user explicitly asks for a **brand-new board**.
- Prefer `create_draft` + `update_draft` over `append_shapes_to_board` for multi-step diagramming so you can iterate with `check_board_layout` and `render_board_preview` before surfacing the proposal to humans. (Note: `append_shapes_to_board` also routes to an isolated Draft by default unless the board is solo and the API token explicitly enables `allow_direct_write`.)

### 3. Compose (Clean Grid, Generous Spacing & Bound Connectors)
Use `update_draft({ boardId, draftId, ops: { addShapes, updateShapes, deleteShapeIds }, articleDiffs? })` (or full `shapes` replacement when reorganizing an entire canvas). Follow these geometric and visual standards from the start:

- **Grid alignment**: Snap all `x`, `y`, `width`, `height` values to a `24px` or `32px` grid (multiples of `24` or `32`).
- **Generous whitespace**:
  - Maintain **`>= 48px`** horizontal/vertical gap between sibling nodes.
  - Maintain **`>= 80px`** spacing between consecutive workflow ranks/columns so connector arrows and labels breathe cleanly.
- **Frame containers**:
  - Reserve **`44px`** top clearance inside every Frame for the Frame title header.
  - Add **`>= 32px`** inner padding on the left, right, and bottom around all child shapes carrying `frameId: "<frame-id>"`.
  - Keep Frames larger than the union bounding box of their children plus padding.
- **Text-aware box sizing** (prevents `text_overflow`):
  - Estimate character width using **`1.0 * fontSize`** for CJK/full-width characters and **`0.58 * fontSize`** for Latin/ASCII characters.
  - Add `>= 24px` horizontal padding and `>= 20px` vertical padding inside rectangles, diamonds, and stickies, and allow `1.35 * fontSize` per wrapped line.
  - Keep aspect ratios balanced (`width / height` and `height / width` well below `8:1`).
- **Bound connectors**:
  - Always attach connectors to real shape IDs using `startBindingId` and `endBindingId` (never leave orphaned endpoints pointing to deleted or misspelled IDs).
  - Choose `routing: 'elbow'` for architecture/system diagrams, `'curve'` for mindmaps/organic flows, and `'straight'` for compact direct links.
  - Set `arrowHead: 'end'` (or `'both'` for bidirectional flows) and keep `label` short (`<= 24` chars).
- **Clean visual hierarchy (Studio Porcelain palette)**:
  - Canvas nodes: `#ffffff` or `#f8fafc` fill with `#cbd5e1` / `#334155` stroke and `#0f172a` text.
  - Primary emphasis / entry nodes: `#eff6ff` fill with `#2563eb` stroke (Cobalt).
  - Grouping Frames: `#f7f8fa` or `#fafaf9` subtle fill with `#cbd5e1` stroke and concise section titles.
  - Semantic accents (sparingly): `#ecfdf5` / `#059669` (success/healthy), `#fffbeb` / `#d97706` (warning/async), `#fff1f2` / `#e11d48` (error/risk).

### 4. Verify & Fix — Structural (`check_board_layout`)
- Immediately after composing, call `check_board_layout({ boardId, draftId, boardOwnerId?, frameId? })`.
- Inspect `{ ok, issueCount, issues }`:
  - **`node_overlap`**: Translate one of the colliding `shapeIds` using the returned `{ dx, dy }` suggestion (rounded to the `24px` grid) and re-check downstream neighbors.
  - **`text_overflow`**: Expand the shape to at least the returned `{ minWidth, minHeight }` (or shorten verbose labels into concise bullet points).
  - **`frame_out_of_bounds`**: Expand the parent Frame to the suggested bounding rect (preserving `44px` top header clearance and `32px` padding) or nudge the child shape inward.
  - **`dangling_connector`**: Rebind `startBindingId` / `endBindingId` to valid existing shape IDs, or delete the obsolete connector via `deleteShapeIds`.
  - **`extreme_aspect_ratio`**: Normalize overly skinny/wide shapes so `max(w/h, h/w) <= 8`.
- Apply all fixes via `update_draft` and re-run `check_board_layout` until **`ok === true` and `issueCount === 0`** (up to **3 iterations**). Never submit a draft with avoidable layout errors.

### 5. Verify & Fix — Visual (`render_board_preview`)
- Whenever your client supports multimodal image inspection, call `render_board_preview({ boardId, draftId, boardOwnerId?, frameId?, bbox?, theme? })`.
- The server renders the draft headlessly (SVG → PNG, `<= 1280x800`, zero external network fetches) and returns an MCP `image/png` content block.
- Inspect the rendered PNG for issues static geometry alone cannot catch:
  - Overall visual hierarchy, reading order (left-to-right or top-to-bottom), and balanced whitespace.
  - Connector crossings, awkward detours, or colliding edge labels.
  - Visual grouping clarity across Frames and consistent typography/sizing.
  - Optional: call with `frameId` or `bbox` to zoom into dense sub-diagrams, or `theme: 'dark'` to confirm contrast in dark mode.
- If anything looks cramped, misaligned, or noisy, refine with `update_draft`, re-run `check_board_layout`, and re-preview.

### 6. Submit for Human Review (`submit_draft`)
- Call `submit_draft({ boardId, draftId, boardOwnerId?, title, summary })`.
- `submit_draft` executes a final layout check, transitions the draft to `ready_for_review`, broadcasts a real-time `draft_event` to online collaborators, and returns:
  ```json
  {
    "draftId": "drf_...",
    "status": "ready_for_review",
    "reviewUrl": "/boards/<boardId>?draft=<draftId>",
    "changeSummary": { "added": 6, "modified": 2, "deleted": 0 },
    "layoutReport": { "ok": true, "issueCount": 0, "issues": [] }
  }
  ```
- **Always report back to the user with**:
  1. The clickable **`reviewUrl`** (`/boards/:boardId?draft=:draftId`, prefixed with the workspace origin when known) so they can open the 3-color Visual Diff drawer directly (`+` Added in green, `~` Modified in amber, `-` Deleted in red) and click **Merge**.
  2. A concise **`+N / ~M / -K`** change summary (plus any linked article diffs).
  3. The final `check_board_layout` result (`issueCount === 0` or any intentional caveats).

---

## Complete MCP Tool Reference (14 Tools)

### Workspace, Board & Article Tools (8)

| Tool | Input Schema | Purpose |
| --- | --- | --- |
| `search_workspace` | `{ query: string, projectId?: string }` | Search boards, articles, agents, and image assets in the active workspace. |
| `list_boards` | `{ projectId?: string }` | List whiteboards with `boardId`, `name`, `revision`, and timestamps. |
| `read_board` | `{ boardId: string, boardOwnerId?: string }` | Read board metadata, current `revision`, shape summary, and Mermaid representation. |
| `create_diagram_board` | `{ name: string, projectId?: string, diagramType: 'flowchart' \| 'sequence' \| 'mindmap', nodes: [...], edges?: [...] }` | Create a **brand-new** diagram board (`flowchart`, `sequence` with `participants`/`messages`, or `mindmap` with `root` or `nodes`/`edges`). |
| `append_shapes_to_board` | `{ boardId: string, shapes: [...], baseRevision?: number }` | Append validated shapes to an existing board. Automatically routes to an isolated Draft unless solo-board `allow_direct_write` applies. |
| `list_articles` | `{ boardId?: string, projectId?: string }` | List long-form articles in the workspace (optionally filtered by board or project). |
| `read_article` | `{ articleId: string, boardId?: string }` | Read full TipTap/HTML content and metadata of an article. |
| `upsert_article` | `{ boardId: string, articleId?: string, title: string, markdown: string }` | Create or update an article from Markdown (routed to Draft when draft protection is active on an existing linked board). |

### Phase 3 AI Harness Tools (6)

| Tool | Input Schema | Purpose |
| --- | --- | --- |
| `create_draft` | `{ boardId: string, boardOwnerId?: string, title?: string, summary?: string, shapes?: BoardShape[], articleDiffs?: ArticleDraftDiffEntry[] }` | Create an isolated `editing` draft on an existing board without mutating the live canvas. |
| `update_draft` | `{ boardId: string, draftId: string, boardOwnerId?: string, title?: string, summary?: string, shapes?: BoardShape[], ops?: { addShapes?: BoardShape[], updateShapes?: Array<{ id: string } & Record<string, unknown>>, deleteShapeIds?: string[] }, articleDiffs?: ArticleDraftDiffEntry[] }` | Replace draft shapes or apply incremental `ops` (`addShapes`, `updateShapes`, `deleteShapeIds`) and/or `articleDiffs` inside the isolated draft. |
| `list_drafts` | `{ boardId: string, boardOwnerId?: string, status?: 'active' \| 'editing' \| 'ready_for_review' \| 'changes_requested' \| 'merged' \| 'discarded' }` | List drafts on a board with status, actor provenance, `+N/~M/-K` summary, `layoutReport`, and `reviewUrl`. Optional status aliases `'pending_review'` and `'rejected'` are also accepted. |
| `check_board_layout` | `{ boardId: string, draftId?: string, boardOwnerId?: string, frameId?: string }` | Deterministic geometry check returning `{ ok, issueCount, issues }` across `node_overlap`, `text_overflow`, `frame_out_of_bounds`, `dangling_connector`, and `extreme_aspect_ratio`, each with affected `shapeIds` and numeric `suggestion`. |
| `render_board_preview` | `{ boardId: string, draftId?: string, boardOwnerId?: string, frameId?: string, bbox?: { x: number, y: number, width: number, height: number }, theme?: 'light' \| 'dark' }` | Headless SVG → PNG rasterizer returning an MCP `image/png` block (`<= 1280x800`) for visual self-inspection before submission. |
| `submit_draft` | `{ boardId: string, draftId: string, boardOwnerId?: string, title?: string, summary?: string }` | Run final layout check, transition draft to `ready_for_review`, broadcast real-time `draft_event` to collaborators, and return `{ draftId, status: 'ready_for_review', reviewUrl, changeSummary, layoutReport }`. |

---

## Shape Construction Recipes

When adding shapes via `create_draft` or `update_draft`, provide deterministic, readable IDs (e.g. `frame-auth`, `node-gateway`, `edge-gw-db`) so incremental `updateShapes` / `deleteShapeIds` edits remain unambiguous:

```json
{
  "ops": {
    "addShapes": [
      {
        "id": "frame-core",
        "type": "frame",
        "x": 96,
        "y": 96,
        "width": 672,
        "height": 288,
        "title": "API & Auth Layer",
        "fill": "#fafaf9",
        "stroke": "#cbd5e1",
        "opacity": 1
      },
      {
        "id": "node-client",
        "type": "rectangle",
        "frameId": "frame-core",
        "x": 144,
        "y": 192,
        "width": 216,
        "height": 96,
        "fill": "#eff6ff",
        "stroke": "#2563eb",
        "strokeWidth": 2,
        "opacity": 1,
        "text": "Web Client\nReact 19 + Konva",
        "textColor": "#0f172a",
        "fontSize": 14,
        "textAlign": "center",
        "verticalAlign": "middle"
      },
      {
        "id": "node-api",
        "type": "rectangle",
        "frameId": "frame-core",
        "x": 456,
        "y": 192,
        "width": 240,
        "height": 96,
        "fill": "#ffffff",
        "stroke": "#334155",
        "strokeWidth": 2,
        "opacity": 1,
        "text": "Hono API + Yjs WS\nBun Runtime",
        "textColor": "#0f172a",
        "fontSize": 14,
        "textAlign": "center",
        "verticalAlign": "middle"
      },
      {
        "id": "edge-client-api",
        "type": "connector",
        "points": [360, 240, 456, 240],
        "stroke": "#475569",
        "strokeWidth": 2,
        "routing": "elbow",
        "arrowHead": "end",
        "startBindingId": "node-client",
        "endBindingId": "node-api",
        "label": "WS + REST"
      }
    ]
  }
}
```

---

## Error Handling & Collaboration Guardrails

- **Resuming after human feedback**: Call `list_drafts({ boardId, status: 'changes_requested' })` (or `status: 'active'`), read any `reviewNote` left by the reviewer, apply targeted `update_draft` changes, re-run `check_board_layout` + `render_board_preview`, and call `submit_draft` again.
- **Free workspace draft limit (`draft_limit_reached`)**: Free workspaces allow 1 active draft per board. If `create_draft` returns a draft-limit error, call `list_drafts({ boardId, status: 'active' })` and either reuse your existing `editing` draft or ask the human to merge/discard the pending draft before creating a new one.
- **Permission errors (RBAC)**: If a call returns `Forbidden`, stop and inform the user which board/permission (`Editor` or `Owner`) is needed—never attempt workarounds or direct writes against read-only boards.
- **Zero-SSRF image safety**: `render_board_preview` intentionally renders structured placeholders for external images and web bookmarks without fetching external URLs. Judge image/bookmark cards by their placement, dimensions, and labels.

---

## Client Setup (Claude Code, Codex, Cursor, Orca)

1. In Cattenbox, open **API & MCP Tokens**, create a workspace token (`cbx_...`), and copy the MCP JSON config pointing to `https://<your-cattenbox-host>/mcp`.
2. Place this file at `.claude/skills/cattenbox-whiteboard/SKILL.md` (or your agent's skills directory) so the agent automatically enforces the Draft → Verify → Fix → Submit loop.
