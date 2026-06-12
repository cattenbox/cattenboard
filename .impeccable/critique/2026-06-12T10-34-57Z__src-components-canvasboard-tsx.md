---
target: src/components/CanvasBoard.tsx
total_score: 28
p0_count: 0
p1_count: 1
timestamp: 2026-06-12T10-34-57Z
slug: src-components-canvasboard-tsx
---
## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Selection highlights, snap previews, cursor changes |
| 2 | Match System / Real World | 4 | Direct manipulation matches physical metaphors |
| 3 | User Control and Freedom | 3 | Escape cancels text editing, space for temp hand tool |
| 4 | Consistency and Standards | 3 | Consistent handle styling, uniform create→drag→commit |
| 5 | Error Prevention | 3 | Min size constraints, snap-to-shape |
| 6 | Recognition Rather Than Recall | 3 | Tool-specific cursors, snap preview highlights |
| 7 | Flexibility and Efficiency | 3 | Space+drag pan, Cmd+Enter, double-click edit, drag-drop |
| 8 | Aesthetic and Minimalist Design | 3 | CSS grid bg, minimal chrome, canvas is the star |
| 9 | Error Recovery | 2 | No delete confirmation/hint, no undo toast |
| 10 | Help and Documentation | 1 | No keyboard hints, no onboarding, no handle tooltips |
| **Total** | | **28/40** | **Good** |

## Anti-Patterns Verdict

Clean. No ban violations. Canvas engine has no decorative patterns. Deterministic scan: 0 findings.

## Priority Issues

**[P1] No keyboard-only shape manipulation** — WCAG failure. Shapes can only be moved/resized via mouse.

**[P2] Delete key has no confirmation or undo hint** — accidental deletion with no visual feedback.

**[P2] Hard-coded colors outside design tokens** — #0891b2, #f7f8fa, #334155 bypass the token system.

**[P3] No onboarding on empty canvas** — first-time user gets blank grid with no guidance.

## Persona Red Flags

**Sam (a11y)**: Cannot use canvas with keyboard alone. No ARIA tree for shapes. No screen reader announcements.
**Jordan (first-timer)**: Blank canvas, icon-only toolbar, no progressive introduction. Space-pan and dbl-click discoverable only by accident.
**Alex (power user)**: Missing multi-select, arrow-key nudge, duplicate shortcut.
