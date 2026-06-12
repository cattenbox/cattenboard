---
name: Cattenbox
description: Infinite whiteboard for creative thinking, AI-powered content generation, and rich text editing.
colors:
  theme-blue: "#2563eb"
  theme-blue-dark: "#1d4ed8"
  theme-purple: "#7c3aed"
  theme-cyan: "#0891b2"
  theme-emerald: "#059669"
  theme-rose: "#e11d48"
  theme-amber: "#d97706"
  theme-slate: "#334155"
  ink: "#171717"
  surface: "#ffffff"
  surface-subtle: "#f7f8fa"
  surface-hover: "#f3f4f6"
  muted-soft: "#6b7280"
  line: "#1f29370d"
  destructive-light: "#e11d48"
  success: "#0d9488"
  warning: "#d97706"
  info: "#2563eb"
typography:
  display:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(42px, 7vw, 88px)"
    fontWeight: 900
    lineHeight: 0.96
    letterSpacing: "normal"
  headline:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 900
    lineHeight: 1.1
  title:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 800
    lineHeight: 1.25
  body:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0.05em"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  2xl: "18px"
  3xl: "22px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.theme-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.theme-blue-dark}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted-soft}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-ghost-hover:
    backgroundColor: "rgba(37, 99, 235, 0.08)"
  input-default:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "4px 10px"
    height: "32px"
  card-panel:
    backgroundColor: "rgba(255, 255, 255, 0.96)"
    rounded: "{rounded.xl}"
    padding: "16px"
---

# Design System: Cattenbox

## 1. Overview

**Creative North Star: "The Bright Studio"**

Cattenbox's visual system is a creative studio with good light and clean surfaces — professional but never sterile, with personality tucked into the corners. The interface serves knowledge workers who arrive with intent: brainstorm, draft, generate, organize. Every visual decision prioritizes their work over the tool's presence.

The system runs on a single typeface (Geist Variable) across all weights, a dynamic theme color that users choose from seven options, and glass-layered floating panels that hover above the infinite canvas without obscuring it. Color strategy is **Restrained**: tinted neutrals dominate, with the theme accent reserved for primary actions, active selection, and state indicators — never decoration.

This system explicitly rejects enterprise density (no Confluence/Jira chrome, no toolbar walls) and cold brutalism (no stripped-down austerity). Cattenbox has warmth — the cat branding is a wink, not a costume — but that warmth lives in motion, copy, and micro-interactions, not in loud visual treatment.

**Key Characteristics:**
- Glass-layered panels with backdrop blur over the canvas
- Tactile spring animations on every interactive element
- Seven user-selectable theme colors, all structurally identical
- Single typeface (Geist Variable) spanning display to label
- Progressive disclosure: power reveals itself with use

## 2. Colors

A restrained palette where the user's chosen theme color is the only saturated voice. Everything else is achromatic neutral.

### Primary

- **Studio Blue** (#2563eb / oklch(0.546 0.218 262)): Default theme color. Used for primary buttons, active tool indicators, focus rings, and the 8% soft background wash on selected states. The user can swap this to any of six alternates; the system treats them identically.

### Neutral

- **Ink** (#171717 / oklch(0.145 0 0)): Primary text. Near-black with zero chroma — no blue or warm tint.
- **Surface** (#ffffff / oklch(1 0 0)): Content background. Pure white, no tint.
- **Surface Subtle** (#f7f8fa): Page background. The faintest cool gray, visible only against pure white.
- **Surface Hover** (#f3f4f6): Hover state for list items, sidebar entries. One step darker than subtle.
- **Muted Soft** (#6b7280 / oklch(0.556 0 0)): Secondary text, labels, metadata. Hits 4.6:1 contrast against white.
- **Line** (rgba(31, 41, 55, 0.12)): Borders and dividers. Transparent black, not a fixed gray — adapts to any background.
- **Line Strong** (rgba(31, 41, 55, 0.20)): Heavier borders for panels and separators.
- **Panel** (rgba(255, 255, 255, 0.94)): Semi-transparent white for glass panels. The 6% transparency lets the canvas show through under backdrop-blur.

### Semantic

- **Success** (#0d9488): Teal. Save confirmations, status dots, positive feedback.
- **Warning** (#d97706): Amber. Unsaved changes, caution states.
- **Error** (#e11d48): Rose. Destructive actions, validation errors.
- **Info** (#2563eb): Matches the default theme blue. Informational toasts and hints.

### Theme Variants

The user selects one theme color; the system applies it uniformly via `--theme`, `--theme-dark`, and `--theme-soft` CSS variables. All seven options:

| Name | Value | Dark Variant |
|------|-------|---|
| Blue (default) | #2563eb | #1d4ed8 |
| Purple | #7c3aed | #5b21b6 |
| Cyan | #0891b2 | #0e7490 |
| Emerald | #059669 | #047857 |
| Rose | #e11d48 | #be123c |
| Amber | #d97706 | #b45309 |
| Slate | #334155 | #1e293b |

### Named Rules

**The One Accent Rule.** The theme color is used on primary buttons, active indicators, focus rings, and the 8% soft wash — nothing else. Its restraint is what makes it meaningful. If a second accent color appears, the system has broken.

**The Transparent Border Rule.** Borders use rgba-based transparency (`rgba(31, 41, 55, 0.12)`), not fixed hex grays. This lets them adapt naturally to any surface, including glass panels and dark mode, without maintaining separate border tokens per context.

## 3. Typography

**Body Font:** Geist Variable (with ui-sans-serif, system-ui fallback)

**Character:** One family across all roles. Geist is geometric enough to feel technical and precise, warm enough at text sizes to avoid coldness. The variable axis handles everything from display-weight headlines to label-weight metadata without switching families.

### Hierarchy

- **Display** (900 black, clamp(42px, 7vw, 88px), line-height 0.96): Landing page hero only. Tight leading, no letter-spacing adjustment. Ceiling respects the 6rem max at standard viewports.
- **Headline** (900 black, 30px / 1.875rem, line-height 1.1): Page titles in the app shell. Used for section headers on home, boards list, articles list.
- **Title** (800 extrabold, 16px / 1rem, line-height 1.25): Card titles, panel headers, modal titles. The workhorse heading level inside the product.
- **Body** (400 normal, 14px / 0.875rem, line-height 1.5): Standard readable text. Descriptions, article content previews, form help text. Max line length 65–75ch where prose appears.
- **Label** (700 bold, 12px / 0.75rem, line-height 1.33, tracking 0.05em): Inspector field labels, metadata, timestamps, section kickers. Slightly tracked for legibility at small size.

### Named Rules

**The Weight Hierarchy Rule.** Geist's weight range is the primary hierarchy tool: 900 → 800 → 700 → 400. Size changes are secondary. A 14px bold label and a 14px normal body paragraph are visually distinct through weight alone.

## 4. Elevation

Cattenbox uses glass-layered elevation. Floating panels (toolbar, topbar, inspector) sit above the infinite canvas with translucent backgrounds and backdrop blur, creating depth through transparency rather than heavy drop shadows. Shadows exist but are ambient — diffuse, low-opacity, wide-spread — reinforcing the layered glass metaphor without casting hard edges.

### Shadow Vocabulary

- **Hairline** (`0 1px 2px rgba(15, 23, 42, 0.08)`): Minimum elevation. Cards at rest, input fields, subtle lift.
- **Soft** (`0 8px 26px rgba(31, 41, 55, 0.08)`): Medium elevation. Glass panels (toolbar, inspector, topbar). The primary floating shadow.
- **Glass** (`0 8px 32px rgba(15, 23, 42, 0.06)`): The glass-panel shadow. Slightly wider and softer than Soft; paired with `backdrop-blur-md` and translucent backgrounds.
- **Popup** (`0 8px 24px rgba(15, 23, 42, 0.12)`): Dropdown menus, popovers, context menus. Stronger opacity for clear separation from the panel beneath.
- **Theme Glow** (`0 10px 22px rgba(var(--theme-rgb), 0.20)`): Primary buttons only. A colored shadow using the active theme color. The only shadow that carries color.
- **Status Glow** (`0 0 8px rgba(16, 185, 129, 0.4)`): Saved-status indicator dot. Small, bright, intentional.

### Named Rules

**The Ambient Shadow Rule.** All shadows use blur ≥ 24px and opacity ≤ 12%. No crisp, dark drop shadows. If a shadow looks like it was cast by a directional light source, it's too strong. The only exceptions are the theme glow on primary buttons (deliberate, branded) and status glow indicators (small, functional).

## 5. Components

### Buttons

Tactile and responsive. Every button springs under the cursor.

- **Shape:** Gently curved edges (10px radius, `rounded-lg`)
- **Primary:** Theme color background, white text. Shadow glow in the theme color (`0 10px 22px rgba(--theme-rgb, 0.20)`). Height 32px, horizontal padding 10px, `text-sm font-medium`.
- **Hover:** Darkens to `--theme-dark`. Spring scale to 1.02.
- **Focus:** 3px focus ring at 24% theme color opacity. No outline offset.
- **Active / Tap:** Spring scale to 0.94. Immediate tactile feedback.
- **Secondary:** 10% theme color background, theme-tinted border at 16% opacity, dark text. No shadow.
- **Ghost:** Transparent background, muted text. Hover fills with 8% theme color wash.
- **Destructive:** 10% destructive-red background, red text. Hover intensifies to 20%.
- **Icon buttons:** Square (32px default), available at 24px (xs), 28px (sm), 36px (lg). Same interaction model.

### Inputs / Fields

- **Style:** White background, 1px border (`--border`), 10px radius. Height 32px, padding 4px 10px.
- **Focus:** Border shifts to theme color, 3px ring at 12% theme opacity. Transition 200ms.
- **Error:** Border shifts to destructive red, ring in destructive red at 12%.
- **Disabled:** 50% opacity, no pointer events.

### Glass Panels (Signature Component)

The defining visual element. Toolbar, topbar, and inspector all use this pattern.

- **Background:** `rgba(255, 255, 255, 0.96)` light / `rgba(15, 23, 42, 0.96)` dark
- **Backdrop:** `backdrop-blur-md` (12px blur)
- **Border:** `1px solid rgba(255, 255, 255, 0.20)` — white border on a white-ish panel creates a subtle inner glow
- **Shadow:** Glass shadow (`0 8px 32px rgba(15, 23, 42, 0.06)`)
- **Corner:** 14px radius (`rounded-xl`)
- **Z-index:** 50 (toolbar, inspector), 60 (topbar)

### Navigation

- **Topbar:** Fixed, glass-panel islands floating at top. Contains brand mark, board title (editable inline), history controls (undo/redo), zoom, and status indicator.
- **Sidebar:** 256px expanded, 48px collapsed (icon-only). Cookie-persisted state. Keyboard toggle: Cmd/Ctrl+B.
- **Toolbar:** Fixed left-side vertical strip (52px wide). Glass panel with 14px radius. Active tool highlighted with 10% theme wash + theme border.

### Cards / Containers

- **Corner Style:** 14px radius (`rounded-xl`) for standalone cards, 10px (`rounded-lg`) for nested elements.
- **Background:** White (light mode), slate-900 (dark mode).
- **Shadow Strategy:** Hairline at rest, soft on hover. Hover also adds `translateY(-6px)` lift.
- **Internal Padding:** 12–16px (`p-3` to `p-4`).

### Empty States

Custom SVG illustrations with theme-colored gradients. Floating animation on decorative elements (`animate-float-gentle`). Title in `text-sm font-black`, description in `text-xs font-semibold text-slate-400`. Action suggestions as pill buttons (`rounded-full`, small border, subtle shadow).

### Toasts

Sonner-based. 12px radius, backdrop-blur, semi-transparent backgrounds tinted to their semantic color (success → teal wash, error → rose wash). Custom lucide-react icons per type. Title bold, description small.

## 6. Do's and Don'ts

### Do:

- **Do** use the `glass-panel` class for any floating UI that overlaps the canvas. Consistency in the glass layer is what makes the canvas feel infinite.
- **Do** use spring animations (`type: 'spring', stiffness: 450, damping: 30`) for interactive feedback. Every pressable element should feel alive.
- **Do** keep the theme color at ≤10% surface coverage. Primary buttons, active indicators, focus rings, and the 8% wash — that's the full list.
- **Do** use transparent borders (`rgba(31, 41, 55, 0.12)`) instead of fixed hex grays. They adapt to glass panels, dark mode, and tinted surfaces without extra tokens.
- **Do** test all components at both the default blue theme and at least one warm theme (amber or rose) to catch color-dependent assumptions.
- **Do** respect `prefers-reduced-motion`: replace spring animations with instant state changes, replace hover scale with color-only feedback.

### Don't:

- **Don't** add a second accent color. The system is mono-accent by design; adding a secondary saturated color breaks the One Accent Rule and creates visual noise.
- **Don't** use heavy or dark drop shadows. All shadows stay ambient (blur ≥ 24px, opacity ≤ 12%). If the shadow looks cast, it's wrong.
- **Don't** build dense toolbar rows or stacked chrome. PRODUCT.md prohibits the Confluence/Jira pattern: if a panel has more than 8 controls visible at once, it needs progressive disclosure or grouping.
- **Don't** strip warmth from empty states, loading states, or error messages. PRODUCT.md prohibits cold minimalism — these transitional moments are where personality lives. Use the cat brand voice, custom illustrations, and gentle animation.
- **Don't** use glassmorphism decoratively. The glass-panel pattern is reserved for functional floating UI (toolbar, topbar, inspector, popovers). Applying it to cards, badges, or section backgrounds dilutes its meaning.
- **Don't** use fixed gray hex codes for borders when a transparent alternative exists. Fixed grays break on glass panels and dark mode.
- **Don't** animate layout properties (width, height, top, left) when transform + opacity can achieve the same effect. Layout animation causes reflow and jank on the canvas.
- **Don't** use `z-index` values outside the established scale (50 → 60 → 110 → 120 → 130 → 140 → 150). Arbitrary values like 999 create stacking context bugs.
