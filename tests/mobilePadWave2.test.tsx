import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import {
  WorkspaceViewportProvider,
  buildWorkspaceViewportState,
  type WorkspaceViewportState,
} from '../src/hooks/useWorkspaceViewport';
import {
  ArticleTouchKeyboardBar,
  computeKeyboardAvoidingCardStyle,
  shouldUseTouchArticleWriting,
} from '../src/features/articles/components/ArticleTouchKeyboardBar';
import {
  ArticleBlockHandle,
  resolveFocusedTopLevelBlockIndex,
} from '../src/features/articles/components/ArticleBlockHandle';
import { ArticleRewritePreview } from '../src/features/articles/components/ArticleRewritePreview';
import { ArticleOutlineDrawer } from '../src/features/articles/components/ArticleOutlinePanel';
import {
  ArticleDiffView,
  groupMarkdownDiffHunks,
} from '../src/features/articles/components/ArticleDiffView';
import {
  AiJobProgressCapsule,
  computeCompactAiBarBottom,
  type CapsuleJobItem,
} from '../src/components/ai-jobs/AiJobProgressCapsule';
import {
  CanvasDiffOverlay,
  CollaboratorsAvatarStack,
  computeClampedDiffPopoverPosition,
  DraftReviewDrawer,
  formatDiffItemSubtitle,
  resolveNextDraftSnap,
} from '../src/components/collaboration';
import { Topbar } from '../src/components/Topbar';
import { SelectionFloatingBar } from '../src/features/board/components/SelectionFloatingBar';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import {
  CommentPinsLayer,
  computeClampedCommentPopoverPosition,
} from '../src/features/board/components/CommentPinsLayer';
import { PublicBoardView } from '../src/features/board/components/PublicBoardView';
import { publicArticleSurfaceClassName } from '../src/features/articles/components/PublicArticleBody';
import { navigateToExternalBillingUrl } from '../src/components/BillingModal';
import type { BoardCommentItem, BoardShape } from '../src/types';
import type { BoardDraftDetail, ShapeDiffItem } from '../src/types/drafts';

const phoneTouchViewport: WorkspaceViewportState = buildWorkspaceViewportState({
  width: 390,
  height: 844,
  inputMode: 'touch',
  visualViewport: { height: 524, offsetTop: 0 },
});

const padPortraitTouchViewport: WorkspaceViewportState = buildWorkspaceViewportState({
  width: 768,
  height: 1024,
  inputMode: 'touch',
});

const padLandscapeTouchViewport: WorkspaceViewportState = buildWorkspaceViewportState({
  width: 1180,
  height: 820,
  inputMode: 'touch',
});

const desktopPrecisionViewport: WorkspaceViewportState = buildWorkspaceViewportState({
  width: 1440,
  height: 900,
  inputMode: 'precision',
});

function renderWithViewport(viewport: WorkspaceViewportState, node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(WorkspaceViewportProvider, { overrideState: viewport }, node),
  );
}

function makeFakeTipTapEditor(activeMarks: Record<string, boolean> = {}) {
  const nodes = [
    { nodeSize: 16, textContent: 'First block', toJSON: () => ({ type: 'paragraph' }) },
    { nodeSize: 20, textContent: 'Second block', toJSON: () => ({ type: 'paragraph' }) },
  ];
  return {
    isActive: (name: string, attrs?: Record<string, unknown>) => {
      if (name === 'heading' && attrs?.level) {
        return Boolean(activeMarks[`h${String(attrs.level)}`]);
      }
      return Boolean(activeMarks[name]);
    },
    can: () => ({
      undo: () => true,
      redo: () => false,
    }),
    chain: () => {
      const proxy: Record<string, unknown> = {};
      const self = () => proxy;
      for (const fn of [
        'focus',
        'toggleHeading',
        'toggleBold',
        'toggleItalic',
        'toggleStrike',
        'toggleCode',
        'toggleBulletList',
        'toggleOrderedList',
        'toggleBlockquote',
        'toggleCodeBlock',
        'undo',
        'redo',
        'deleteSelection',
        'insertContent',
        'liftListItem',
        'deleteRange',
        'insertContentAt',
        'clearContent',
      ]) {
        proxy[fn] = self;
      }
      proxy.run = () => true;
      return proxy;
    },
    state: {
      selection: { from: 18, to: 18, empty: true },
      doc: {
        childCount: nodes.length,
        child: (i: number) => nodes[i],
        textBetween: () => 'Second block',
      },
    },
    view: { dom: { children: [] } },
    on: () => {},
    off: () => {},
  } as never;
}

function makeRect(overrides: Partial<Extract<BoardShape, { type: 'rectangle' }>> & { id: string }): BoardShape {
  return {
    type: 'rectangle',
    x: 100,
    y: 100,
    width: 200,
    height: 120,
    fill: '#ffffff',
    stroke: '#1e293b',
    strokeWidth: 2,
    opacity: 1,
    text: 'Card Node',
    ...overrides,
  };
}

const sampleDiffItems: ShapeDiffItem[] = [
  {
    shapeId: 's-added',
    kind: 'added',
    baseShape: null,
    draftShape: makeRect({ id: 's-added', x: 80, y: 120, text: 'Auth Gateway' }) as Record<string, unknown>,
    mainShape: null,
    changedFields: ['text', 'x', 'y'],
    conflictingFields: [],
  },
  {
    shapeId: 's-mod',
    kind: 'modified',
    baseShape: makeRect({ id: 's-mod', x: 320, y: 140, text: 'Legacy Worker' }) as Record<string, unknown>,
    draftShape: makeRect({ id: 's-mod', x: 360, y: 180, text: 'Durable Worker v2' }) as Record<string, unknown>,
    mainShape: makeRect({ id: 's-mod', x: 320, y: 140, text: 'Legacy Worker' }) as Record<string, unknown>,
    changedFields: ['text', 'x', 'y'],
    conflictingFields: [],
  },
  {
    shapeId: 's-del',
    kind: 'deleted',
    baseShape: makeRect({ id: 's-del', x: 540, y: 140, text: 'Deprecated Cache' }) as Record<string, unknown>,
    draftShape: null,
    mainShape: makeRect({ id: 's-del', x: 540, y: 140, text: 'Deprecated Cache' }) as Record<string, unknown>,
    changedFields: ['deleted'],
    conflictingFields: [],
  },
];

const sampleDraftDetail: BoardDraftDetail = {
  draftId: 'drf_w2',
  boardOwnerId: 'org_owner',
  boardId: 'board_w2',
  baseRevision: 4,
  title: 'Mobile Architecture Proposal',
  summary: 'Refines worker pipeline and updates accompanying RFC notes.',
  status: 'ready_for_review',
  actorType: 'ai_builtin',
  actorUserId: 'ai_1',
  actorName: 'Cattenbox AI',
  layoutReport: { ok: true, issueCount: 0, issues: [] },
  reviewNote: null,
  mergedVersionId: null,
  changeSummary: { added: 1, modified: 1, deleted: 1, articlesChanged: 1 },
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:05:00.000Z',
  baseSnapshot: { shapes: [] },
  draftSnapshot: { shapes: [] },
  articleDiffs: [
    {
      articleId: 'art_1',
      baseTitle: 'RFC v1',
      title: 'RFC v2',
      baseMarkdown: '# Spec\nOld paragraph line\nKeep this line\nAnother old line',
      draftMarkdown: '# Spec\nNew improved paragraph\nKeep this line\nUpdated closing line',
    },
  ],
};

describe('Wave 2.1: TipTap Touch Writing Experience (Spec §4.2)', () => {
  test('activates touch writing for touch inputMode, phone, and pad-portrait while preserving desktop precision', () => {
    expect(shouldUseTouchArticleWriting(phoneTouchViewport)).toBe(true);
    expect(shouldUseTouchArticleWriting(padPortraitTouchViewport)).toBe(true);
    expect(shouldUseTouchArticleWriting(padLandscapeTouchViewport)).toBe(true);
    expect(
      shouldUseTouchArticleWriting(
        buildWorkspaceViewportState({ width: 390, height: 844, inputMode: 'precision' }),
      ),
    ).toBe(true);
    expect(
      shouldUseTouchArticleWriting(
        buildWorkspaceViewportState({ width: 1180, height: 820, inputMode: 'precision' }),
      ),
    ).toBe(false);
    expect(shouldUseTouchArticleWriting(desktopPrecisionViewport)).toBe(false);
  });

  test('ArticleTouchKeyboardBar renders 3-zone 44px z-120 toolbar with >=44px hit targets and active format highlight', () => {
    const editor = makeFakeTipTapEditor({ h1: true, bold: true });
    const html = renderWithViewport(
      phoneTouchViewport,
      React.createElement(ArticleTouchKeyboardBar, {
        editor,
        visible: true,
        t: messages.zh,
        onOpenSlashMenu: () => {},
        onAiRewrite: () => {},
        onOpenImageInsert: () => {},
        onOpenLinkPopover: () => {},
        onDismissKeyboard: () => {},
      }),
    );

    expect(html).toContain('data-slot="article-touch-keyboard-bar"');
    expect(html).toContain('z-[120]');
    expect(html).toContain('bottom:max(var(--keyboard-inset, 0px), var(--safe-bottom, 0px))');
    expect(html).toContain('data-slot="kb-bar-left"');
    expect(html).toContain('data-slot="kb-bar-insert-button"');
    expect(html).toContain('data-slot="kb-bar-ai-rewrite-button"');
    expect(html).toContain('AI 改写');
    expect(html).toContain('data-slot="kb-bar-center"');
    expect(html).toContain('data-slot="kb-bar-right"');
    expect(html).toContain('w-[132px]');
    expect(html).toContain('data-slot="kb-bar-undo-button"');
    expect(html).toContain('data-slot="kb-bar-redo-button"');
    expect(html).toContain('data-slot="kb-bar-dismiss-button"');

    // All 14 format buttons present with min-w-11 h-11 hit boxes
    for (const id of [
      'h1',
      'h2',
      'h3',
      'bold',
      'italic',
      'strike',
      'code',
      'bullet',
      'ordered',
      'task',
      'quote',
      'codeBlock',
      'image',
      'link',
    ]) {
      expect(html).toContain(`data-slot="kb-format-${id}"`);
    }
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('bg-[color:var(--theme-soft)] text-[color:var(--theme)]');
  });

  test('ArticleEditor suppresses desktop ArticleBubbleMenu in touch/compact mode while preserving desktop precision', () => {
    const source = readFileSync(
      resolve(import.meta.dir, '../src/features/articles/components/ArticleEditor.tsx'),
      'utf-8',
    );
    expect(source).toContain('editor && !articleLoading && !isTouchWriting');
    expect(source).toContain('<ArticleTouchKeyboardBar');
    expect(source).toContain('data-slot="article-outline-drawer-trigger"');
  });

  test('ArticleBlockHandle renders persistent ⋮⋮ 44x44px tap anchor in touch mode and resolves focused block index', () => {
    const editor = makeFakeTipTapEditor();
    expect(resolveFocusedTopLevelBlockIndex(editor)).toBe(1);

    const html = renderWithViewport(
      phoneTouchViewport,
      React.createElement(ArticleBlockHandle, {
        editor,
        surfaceWrapperRef: { current: null },
        onAiRewriteBlock: () => {},
        t: messages.zh,
      }),
    );

    expect(html).toContain('data-slot="article-touch-block-anchor"');
    expect(html).toContain('data-slot="article-block-grip-button"');
    expect(html).toContain('size-11');
    expect(html).toContain('z-[20]');
  });

  test('keyboard-avoiding Slash & ArticleRewritePreview card dock above 44px bar + keyboard with 4 action buttons', () => {
    const style = computeKeyboardAvoidingCardStyle(true, {
      x: 200,
      y: 300,
      width: 360,
      maxHeight: 320,
    });
    expect(style).toEqual({
      left: '12px',
      right: '12px',
      bottom: 'calc(var(--keyboard-inset, 0px) + var(--kb-accessory-h, 44px) + 8px)',
      maxHeight: 'min(280px, calc(var(--visual-viewport-h, 100dvh) - 130px))',
    });

    const html = renderToStaticMarkup(
      React.createElement(ArticleRewritePreview, {
        original: 'Old text',
        suggestion: 'Refined text',
        x: 100,
        y: 200,
        keyboardAvoiding: true,
        t: messages.zh,
        onAccept: () => {},
        onInsertBelow: () => {},
        onRegenerate: () => {},
        onDiscard: () => {},
      }),
    );

    expect(html).toContain('data-slot="article-rewrite-preview"');
    expect(html).toContain('data-keyboard-avoiding="true"');
    expect(html).toContain('z-[120]');
    expect(html).toContain('替换原文');
    expect(html).toContain('插入下方');
    expect(html).toContain('重新生成');
    expect(html).toContain('取消');
    expect(html).toContain('flex-nowrap');
    expect(html).toContain('min-h-11');
  });

  test('ArticleOutlineDrawer renders z-110 260px slide-over drawer below Topbar on <1280px', () => {
    const html = renderWithViewport(
      padLandscapeTouchViewport,
      React.createElement(ArticleOutlineDrawer, {
        headings: [
          { index: 0, level: 1, text: 'Overview' },
          { index: 1, level: 2, text: 'Touch Ergonomics' },
        ],
        wordCount: 420,
        open: true,
        onClose: () => {},
        onSelectHeading: () => {},
        t: messages.zh,
      }),
    );

    expect(html).toContain('data-slot="article-outline-drawer"');
    expect(html).toContain('z-[110]');
    expect(html).toContain('w-[260px]');
    expect(html).toContain('top:calc(var(--topbar-h-pad-landscape, 52px) + var(--safe-top, 0px))');
    expect(html).toContain('Touch Ergonomics');
  });
});

describe('Wave 2.2: AI Job Progress Capsule & 60dvh Detail Sheet (Spec §4.3 A)', () => {
  const runningJob: CapsuleJobItem = {
    jobId: 'job_w2',
    taskType: 'board-ai-generate',
    status: 'running',
    currentStep: 2,
    totalSteps: 3,
    stepCode: 'building_shapes',
    streamPreviewText: 'Creating nodes and routing connectors...',
    canCancel: true,
  };

  test('<1024px renders full-width 44px glass bar anchored 8px above active bottom bar and hides when hiddenOnCompact is true', () => {
    expect(computeCompactAiBarBottom(64)).toBe(
      'calc(64px + var(--safe-bottom, 0px) + var(--ai-bar-offset, 8px))',
    );

    const html = renderWithViewport(
      phoneTouchViewport,
      React.createElement(AiJobProgressCapsule, {
        jobs: [runningJob],
        t: messages.zh,
        compactBottomClearancePx: 64,
        onCancelJob: () => {},
      }),
    );

    expect(html).toContain('data-compact-bar="true"');
    expect(html).toContain('inset-x-3 z-[60] flex h-11');
    expect(html).toContain('rounded-[12px]');
    expect(html).toContain('bottom:calc(64px + var(--safe-bottom, 0px) + var(--ai-bar-offset, 8px))');
    expect(html).not.toContain('480px');
    expect(html).toContain('data-testid="ai-job-compact-percent"');
    expect(html).toContain('67%');
    expect(html).toContain('data-testid="ai-job-compact-view-button"');
    expect(html).toContain('min-h-11 min-w-11');

    const hiddenHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(AiJobProgressCapsule, {
        jobs: [runningJob],
        t: messages.zh,
        hiddenOnCompact: true,
      }),
    );
    expect(hiddenHtml).toBe('');
  });

  test('>=1024px containerAnchored mode uses absolute right-4 bottom-4 relative to canvas stage container', () => {
    const html = renderWithViewport(
      padLandscapeTouchViewport,
      React.createElement(AiJobProgressCapsule, {
        jobs: [runningJob],
        t: messages.en,
        containerAnchored: true,
        splitPaneOpen: true,
      }),
    );

    expect(html).toContain('data-container-anchored="true"');
    expect(html).toContain('absolute bottom-4 right-4 z-[60]');
    expect(html).not.toContain('480px');
  });
});

describe('Wave 2.3: 3-Way Visual Diff Touch Loop (Spec §4.3 B/C/D)', () => {
  const diffResult = {
    currentMainRevision: 4,
    items: sampleDiffItems,
    summary: { added: 1, modified: 1, deleted: 1, conflicts: 0 },
  };

  test('resolveNextDraftSnap snaps cleanly on flick velocity (>500px/s) and height thresholds (22dvh / 68dvh)', () => {
    // Upward flick > 500px/s advances one snap
    expect(
      resolveNextDraftSnap({
        currentSnap: 'peek',
        currentHeightPx: 120,
        viewportHeightPx: 844,
        velocityPxPerSec: 620,
      }),
    ).toBe('half');
    expect(
      resolveNextDraftSnap({
        currentSnap: 'half',
        currentHeightPx: 420,
        viewportHeightPx: 844,
        velocityPxPerSec: 700,
      }),
    ).toBe('full');

    // Downward flick < -500px/s steps one snap down
    expect(
      resolveNextDraftSnap({
        currentSnap: 'full',
        currentHeightPx: 680,
        viewportHeightPx: 844,
        velocityPxPerSec: -580,
      }),
    ).toBe('half');
    expect(
      resolveNextDraftSnap({
        currentSnap: 'half',
        currentHeightPx: 300,
        viewportHeightPx: 844,
        velocityPxPerSec: -550,
      }),
    ).toBe('peek');

    // Slow release uses 22% and 68% viewport thresholds
    expect(
      resolveNextDraftSnap({
        currentSnap: 'half',
        currentHeightPx: 150, // 17.8% < 22%
        viewportHeightPx: 844,
        velocityPxPerSec: 0,
      }),
    ).toBe('peek');
    expect(
      resolveNextDraftSnap({
        currentSnap: 'peek',
        currentHeightPx: 360, // 42.6% in [22%, 68%)
        viewportHeightPx: 844,
        velocityPxPerSec: 100,
      }),
    ).toBe('half');
    expect(
      resolveNextDraftSnap({
        currentSnap: 'half',
        currentHeightPx: 620, // 73.5% >= 68%
        viewportHeightPx: 844,
        velocityPxPerSec: 50,
      }),
    ).toBe('full');
  });

  test('DraftReviewDrawer on <1024px defaults to Peek (68px), expands to Half (45dvh) and Full (90dvh) with filters & rationale', () => {
    const baseProps = {
      open: true,
      activeDraft: sampleDraftDetail,
      diffResult,
      selectedShapeIds: new Set(sampleDiffItems.map((i) => i.shapeId)),
      selectedArticleIds: new Set(['art_1']),
      conflictResolutions: {},
      canReview: true,
      t: messages.zh,
      onToggleShapeIncluded: () => {},
      onToggleAllShapes: () => {},
      onToggleArticleIncluded: () => {},
      onResolveConflict: () => {},
      onFocusShape: () => {},
      onOpenArticleDiff: () => {},
      onMerge: () => {},
      onDiscard: () => {},
      onExit: () => {},
    };

    const peekHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(DraftReviewDrawer, baseProps),
    );
    expect(peekHtml).toContain('data-slot="draft-review-bottom-sheet"');
    expect(peekHtml).toContain('data-snap="peek"');
    expect(peekHtml).toContain('calc(var(--sheet-peek-h, 68px) + var(--safe-bottom, 0px))');
    expect(peekHtml).toContain('+1');
    expect(peekHtml).toContain('~1');
    expect(peekHtml).toContain('-1');
    expect(peekHtml).not.toContain('data-slot="draft-checklist-item"');

    const halfHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(DraftReviewDrawer, { ...baseProps, snap: 'half' }),
    );
    expect(halfHtml).toContain('data-snap="half"');
    expect(halfHtml).toContain('height:45dvh');
    expect(halfHtml).toContain('data-slot="draft-checklist-item"');
    expect(halfHtml).toContain('data-slot="draft-article-diff-item"');
    expect(halfHtml).toContain('min-h-[56px]');
    expect(halfHtml).toContain('size-11');

    const fullHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(DraftReviewDrawer, { ...baseProps, snap: 'full' }),
    );
    expect(fullHtml).toContain('data-snap="full"');
    expect(fullHtml).toContain('height:90dvh');
    expect(fullHtml).toContain('data-slot="draft-filter-pills"');
    expect(fullHtml).toContain('data-slot="draft-filter-all"');
    expect(fullHtml).toContain('data-slot="draft-filter-canvas"');
    expect(fullHtml).toContain('data-slot="draft-filter-article"');
    expect(fullHtml).toContain('data-slot="draft-ai-rationale"');
    expect(fullHtml).toContain(sampleDraftDetail.summary);

    const versionHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(DraftReviewDrawer, {
        ...baseProps, mode: 'version', snap: 'full', onRestoreVersion: () => {},
      }),
    );
    expect(versionHtml).toContain('恢复整个画板');
    expect(versionHtml).not.toContain('type="checkbox"');
  });

  test('DraftReviewDrawer on pad-landscape auto-collapses into 44px vertical narrow rail when splitPaneOpen is true', () => {
    const railHtml = renderWithViewport(
      padLandscapeTouchViewport,
      React.createElement(DraftReviewDrawer, {
        open: true,
        activeDraft: sampleDraftDetail,
        diffResult,
        selectedShapeIds: new Set(['s-added']),
        conflictResolutions: {},
        canReview: true,
        splitPaneOpen: true,
        t: messages.zh,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onMerge: () => {},
        onExit: () => {},
      }),
    );

    expect(railHtml).toContain('data-slot="draft-review-narrow-rail"');
    expect(railHtml).toContain('w-11');
    expect(railHtml).toContain('data-slot="draft-drawer-expand-button"');
    expect(railHtml).toContain('+1');
    expect(railHtml).toContain('~1');
    expect(railHtml).toContain('-1');

    const expandedHtml = renderWithViewport(
      padLandscapeTouchViewport,
      React.createElement(DraftReviewDrawer, {
        open: true,
        activeDraft: sampleDraftDetail,
        diffResult,
        selectedShapeIds: new Set(['s-added']),
        conflictResolutions: {},
        canReview: true,
        splitPaneOpen: false,
        t: messages.zh,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onMerge: () => {},
        onExit: () => {},
      }),
    );
    expect(expandedHtml).toContain('w-[320px]');
    expect(expandedHtml).toContain('data-slot="draft-drawer-collapse-button"');
  });

  test('version comparisons show full changes without per-item draft actions on phone and pad', () => {
    for (const [viewport, slot] of [
      [phoneTouchViewport, 'canvas-diff-comparison-card'],
      [padPortraitTouchViewport, 'diff-comparison-popover'],
    ] as const) {
      const html = renderWithViewport(
        viewport,
        React.createElement(CanvasDiffOverlay, {
          mode: 'version',
          items: sampleDiffItems,
          selectedIds: new Set<string>(),
          focusedShapeId: 's-mod',
          viewport: { x: 0, y: 0, scale: 1 },
          canReview: true,
          t: messages.zh,
          onKeepItem: () => {},
          onRejectItem: () => {},
        }),
      );
      expect(html).toContain(`data-slot="${slot}"`);
      expect(html).toContain(messages.zh.versionDiffPreviewTitle);
      expect(html).not.toContain('data-included="false"');
      expect(html).not.toContain(messages.zh.draftKeepItem);
      expect(html).not.toContain(messages.zh.draftRejectItem);
    }
  });

  test('CanvasDiffOverlay enforces pointer-events-none on diff frames, 44x44px badges, Phone bottom card, and Pad clamped 320px popover', () => {
    const phoneHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(CanvasDiffOverlay, {
        items: sampleDiffItems,
        selectedIds: new Set(['s-added', 's-mod', 's-del']),
        focusedShapeId: 's-mod',
        viewport: { x: 0, y: 0, scale: 1 },
        t: messages.zh,
        onKeepItem: () => {},
        onRejectItem: () => {},
      }),
    );

    // Diff frames strictly pointer-events-none at z-10
    expect(phoneHtml).toContain('data-slot="canvas-diff-overlay"');
    expect(phoneHtml).toContain('z-[10]');
    expect(phoneHtml).toMatch(/data-slot="diff-highlight-box"[^>]*class="[^"]*pointer-events-none/);
    // Badges at z-20 with 44x44px (size-11) hit targets
    expect(phoneHtml).toContain('data-slot="canvas-diff-badges-layer"');
    expect(phoneHtml).toContain('z-[20]');
    expect(phoneHtml).toMatch(/data-slot="diff-status-badge"[^>]*class="[^"]*size-11/);
    // Phone bottom comparison card at z-110 max-h-40dvh
    expect(phoneHtml).toContain('data-slot="canvas-diff-comparison-card"');
    expect(phoneHtml).toContain('max-h-[40dvh]');
    expect(phoneHtml).toContain('z-[110]');
    expect(phoneHtml).toContain('保留此项');
    expect(phoneHtml).toContain('拒绝此项');

    // Pad 4-way clamped 320px popover at z-120
    const padHtml = renderWithViewport(
      padPortraitTouchViewport,
      React.createElement(CanvasDiffOverlay, {
        items: sampleDiffItems,
        selectedIds: new Set(['s-mod']),
        focusedShapeId: 's-mod',
        viewport: { x: 0, y: 0, scale: 1 },
        t: messages.zh,
      }),
    );
    expect(padHtml).toContain('data-slot="diff-comparison-popover"');
    expect(padHtml).toContain('data-clamped="true"');
    expect(padHtml).toContain('width:320px');
    expect(padHtml).toContain('z-[120]');

    // Edge clamping near bottom-right corner
    const edgePos = computeClampedDiffPopoverPosition({
      anchorX: 760,
      anchorY: 980,
      viewportWidth: 768,
      viewportHeight: 1024,
    });
    expect(edgePos.left).toBeLessThanOrEqual(768 - 320 - 12);
    expect(edgePos.left).toBeGreaterThanOrEqual(12);
    expect(edgePos.placedAbove).toBe(true);
  });

  test('ArticleDiffView fullscreen mode (<1024px) renders z-130 top bar and per-hunk accept/reject bars', () => {
    const entry = sampleDraftDetail.articleDiffs![0];
    const hunks = groupMarkdownDiffHunks([
      { kind: 'unchanged', text: '# Spec', baseLineNumber: 1, draftLineNumber: 1 },
      { kind: 'removed', text: 'Old', baseLineNumber: 2, draftLineNumber: null },
      { kind: 'added', text: 'New', baseLineNumber: null, draftLineNumber: 2 },
      { kind: 'unchanged', text: 'Keep', baseLineNumber: 3, draftLineNumber: 3 },
      { kind: 'added', text: 'Added 2', baseLineNumber: null, draftLineNumber: 4 },
    ]);
    expect(hunks).toHaveLength(2);

    const html = renderWithViewport(
      phoneTouchViewport,
      React.createElement(ArticleDiffView, {
        entry,
        accepted: true,
        fullscreen: true,
        t: messages.zh,
        onBackToList: () => {},
        onAcceptAll: () => {},
      }),
    );

    expect(html).toContain('data-slot="article-diff-fullscreen"');
    expect(html).toContain('z-[130]');
    expect(html).toContain('data-slot="article-diff-back-button"');
    expect(html).toContain('返回 Diff 列表');
    expect(html).toContain('长文变更对比 (2 处)');
    expect(html).toContain('data-slot="article-diff-accept-all-button"');
    expect(html).toContain('全部采纳');
    expect(html).toContain('data-slot="article-diff-hunk"');
    expect(html).toContain('data-slot="article-diff-accept-hunk"');
    expect(html).toContain('data-slot="article-diff-reject-hunk"');
  });
});

describe('Wave 2.4: Comment Pins, Public Share Pages & BillingModal Safari Hardening (Spec §4.4)', () => {
  const sampleComments: BoardCommentItem[] = [
    {
      commentId: 'c1',
      boardId: 'board_1',
      parentCommentId: null,
      targetShapeId: null,
      x: 720,
      y: 940,
      body: 'Check mobile safe area padding here',
      authorUserId: 'u1',
      authorName: 'Alice Chen',
      reaction: null,
      resolvedAt: null,
      createdAt: '2026-12-11T08:00:00.000Z',
      updatedAt: '2026-12-11T08:00:00.000Z',
    },
    {
      commentId: 'c2',
      boardId: 'board_1',
      parentCommentId: null,
      targetShapeId: null,
      x: 200,
      y: 200,
      body: 'Already fixed',
      authorUserId: 'u2',
      authorName: 'Bob',
      reaction: null,
      resolvedAt: '2026-12-11T09:00:00.000Z',
      createdAt: '2026-12-11T08:30:00.000Z',
      updatedAt: '2026-12-11T09:00:00.000Z',
    },
  ];

  test('CommentPinsLayer removes bottom-5 right-5 button, enforces 44x44px pins, and clamps Pad 304px popover inside viewport', () => {
    const padHtml = renderWithViewport(
      padPortraitTouchViewport,
      React.createElement(CommentPinsLayer, {
        shapes: [],
        scale: 1,
        position: { x: 0, y: 0 },
        t: messages.zh,
        visible: true,
        initialComments: sampleComments,
        initialActiveCommentId: 'c1',
      }),
    );

    expect(padHtml).toContain('data-slot="comment-pins-layer"');
    expect(padHtml).toContain('z-[20]');
    expect(padHtml).not.toContain('bottom-5 right-5');
    expect(padHtml).toContain('data-slot="comment-pin-button"');
    expect(padHtml).toContain('min-h-11 min-w-11');
    expect(padHtml).toContain('data-slot="comment-thread-popover"');
    expect(padHtml).toContain('data-clamped="true"');
    expect(padHtml).toContain('width:304px');
    expect(padHtml).toContain('z-[120]');

    // 4-way edge clamping near bottom-right and top-left corners
    const bottomRight = computeClampedCommentPopoverPosition({
      pinScreenX: 750,
      pinScreenY: 990,
      viewportWidth: 768,
      viewportHeight: 1024,
    });
    expect(bottomRight.left).toBeLessThanOrEqual(768 - 304 - 12);
    expect(bottomRight.left).toBeGreaterThanOrEqual(12);
    expect(bottomRight.placedAbove).toBe(true);

    const topLeft = computeClampedCommentPopoverPosition({
      pinScreenX: 8,
      pinScreenY: 20,
      viewportWidth: 768,
      viewportHeight: 1024,
    });
    expect(topLeft.left).toBeGreaterThanOrEqual(12);
    expect(topLeft.top).toBeGreaterThanOrEqual(64);
  });

  test('CommentPinsLayer on Phone opens 65dvh Bottom Sheet (z-120) with 16px reply input', () => {
    const source = readFileSync(
      resolve(import.meta.dir, '../src/features/board/components/CommentPinsLayer.tsx'),
      'utf-8',
    );
    expect(source).toContain('data-slot="comment-thread-sheet"');
    expect(source).toContain('h-[65dvh]');
    expect(source).toContain('z-[120]');
    expect(source).toContain('text-base');
    expect(source).not.toContain('bottom-5 right-5');
  });

  test('PublicBoardView renders single-row 48px flex-nowrap header on <640px and PublicArticleView collapses multi-column blocks <=680px', () => {
    const boardHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(PublicBoardView, {
        apiEndpoint: 'https://api.example.test',
        shareId: 'sh_123',
        t: messages.zh,
      }),
    );

    expect(boardHtml).toContain('data-slot="public-board-topbar"');
    expect(boardHtml).toContain('h-12 flex-nowrap');
    expect(boardHtml).toContain('z-[60]');
    expect(boardHtml).toContain('overflow-hidden');

    expect(publicArticleSurfaceClassName).toContain('public-article-surface');
    expect(publicArticleSurfaceClassName).toContain('max-[680px]:[&_.article-columns[data-col-count="3"]]:!grid-cols-1');
    expect(publicArticleSurfaceClassName).toContain('max-[680px]:[&_.article-columns[data-col-count="4"]]:!grid-cols-1');

    const css = readFileSync(resolve(import.meta.dir, '../src/tailwind.css'), 'utf-8');
    expect(css).toContain('@media (max-width: 680px)');
    expect(css).toContain('[data-col-count="2"]');
    expect(css).toContain('[data-col-count="3"]');
    expect(css).toContain('[data-col-count="4"]');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr) !important;');
  });

  test('BillingModal uses strict z-140, same-tab iOS Safari-safe navigation (zero async window.open), and immediate loading spinner', () => {
    const visited: string[] = [];
    navigateToExternalBillingUrl('https://checkout.creem.io/sess_123', (u) => visited.push(u));
    expect(visited).toEqual(['https://checkout.creem.io/sess_123']);

    const source = readFileSync(resolve(import.meta.dir, '../src/components/BillingModal.tsx'), 'utf-8');
    expect(source).toContain('z-[140]');
    expect(source).not.toContain('window.open(');
    expect(source).toContain('window.location.assign(url)');
    expect(source).toContain('data-slot="billing-redirect-banner"');
    expect(source).toContain('Loader2');
    expect(source).toContain('returnUrl');
  });
});

describe('Wave 2.5: Strict Z-Index Ladder Audit (Spec §2.3)', () => {
  const allowedZIndices = new Set([0, 10, 20, 50, 60, 110, 120, 130, 140, 150]);
  const wave2Files = [
    '../src/features/articles/components/ArticleTouchKeyboardBar.tsx',
    '../src/features/articles/components/ArticleBlockHandle.tsx',
    '../src/features/articles/components/ArticleRewritePreview.tsx',
    '../src/features/articles/components/ArticleOutlinePanel.tsx',
    '../src/features/articles/components/ArticleLinkPopover.tsx',
    '../src/features/articles/components/ArticleEditor.tsx',
    '../src/features/articles/components/ArticleDiffView.tsx',
    '../src/components/ai-jobs/AiJobProgressCapsule.tsx',
    '../src/components/collaboration/DraftReviewDrawer.tsx',
    '../src/components/collaboration/CanvasDiffOverlay.tsx',
    '../src/features/board/components/CommentPinsLayer.tsx',
    '../src/features/board/components/PublicBoardView.tsx',
    '../src/features/board/components/BoardWorkspacePage.tsx',
    '../src/components/BillingModal.tsx',
    '../src/components/Topbar.tsx',
  ];

  test('every Wave 2 file strictly adheres to the 0→10→20→50→60→110→120→130→140→150 z-index ladder', () => {
    for (const relPath of wave2Files) {
      const content = readFileSync(resolve(import.meta.dir, relPath), 'utf-8');
      const matches = content.matchAll(/(?:^|[\s"'`])z-(?:\[(\d+)\]|(\d+))(?![\w-])/gm);
      for (const match of matches) {
        const value = Number(match[1] ?? match[2]);
        expect(
          allowedZIndices.has(value),
          `Disallowed z-index z-${value} found in ${relPath}`,
        ).toBe(true);
      }
    }
  });
});

describe('Wave 4: UIDesigner Visual QA Polish Verification', () => {
  test('formatDiffItemSubtitle produces human-readable localized zh/en summaries with zero raw camelCase keys', () => {
    // Excluded item
    expect(
      formatDiffItemSubtitle(
        { kind: 'modified', changedFields: ['text'], conflictingFields: [] },
        false,
        messages.zh,
      ),
    ).toBe(messages.zh.draftDiffExcludedHint);

    // Removed shape
    expect(
      formatDiffItemSubtitle(
        { kind: 'deleted', changedFields: ['deleted'], conflictingFields: [] },
        true,
        messages.zh,
      ),
    ).toBe('已移除图元');
    expect(
      formatDiffItemSubtitle(
        { kind: 'deleted', changedFields: ['deleted'], conflictingFields: [] },
        true,
        messages.en,
      ),
    ).toBe('Shape removed');

    // Added shape (even when changedFields contains raw attribute keys)
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'added',
          changedFields: ['fill', 'fontFamily', 'fontSize', 'height'],
          conflictingFields: [],
        },
        true,
        messages.zh,
      ),
    ).toBe('新增画布图元');
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'added',
          changedFields: ['fill', 'fontFamily', 'fontSize', 'height'],
          conflictingFields: [],
        },
        true,
        messages.en,
      ),
    ).toBe('New canvas shape');

    // Modified single category: text
    expect(
      formatDiffItemSubtitle(
        { kind: 'modified', changedFields: ['text'], conflictingFields: [] },
        true,
        messages.zh,
      ),
    ).toBe('文本内容变更');
    expect(
      formatDiffItemSubtitle(
        { kind: 'modified', changedFields: ['text'], conflictingFields: [] },
        true,
        messages.en,
      ),
    ).toBe('Text content changed');

    // Modified 3 semantic categories (deduplicated & ordered)
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'modified',
          changedFields: ['fill', 'fontFamily', 'fontSize', 'height'],
          conflictingFields: [],
        },
        true,
        messages.zh,
      ),
    ).toBe('外观样式、字体排版与尺寸变更');
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'modified',
          changedFields: ['fill', 'fontFamily', 'fontSize', 'height'],
          conflictingFields: [],
        },
        true,
        messages.en,
      ),
    ).toBe('Visual style, Typography & Size changed');

    // Modified 2 semantic categories: position + lock (avoids duplicate conjunction)
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'modified',
          changedFields: ['x', 'y', 'locked'],
          conflictingFields: [],
        },
        true,
        messages.zh,
      ),
    ).toBe('位置与连线、锁定状态变更');
    expect(
      formatDiffItemSubtitle(
        {
          kind: 'modified',
          changedFields: ['x', 'y', 'locked'],
          conflictingFields: [],
        },
        true,
        messages.en,
      ),
    ).toBe('Position & connector, Lock status changed');

    // Conflict item
    expect(
      formatDiffItemSubtitle(
        { kind: 'conflict', changedFields: ['text', 'x'], conflictingFields: ['text'] },
        true,
        messages.zh,
      ),
    ).toBe('文本内容冲突');
    expect(
      formatDiffItemSubtitle(
        { kind: 'conflict', changedFields: ['text', 'x'], conflictingFields: ['text'] },
        true,
        messages.en,
      ),
    ).toBe('Text content conflict');

    // Unmapped custom field never leaks raw camelCase identifier
    const customZh = formatDiffItemSubtitle(
      { kind: 'modified', changedFields: ['customInternalProp'], conflictingFields: [] },
      true,
      messages.zh,
    );
    expect(customZh).toBe('属性变更');
    expect(customZh).not.toContain('customInternalProp');

    const customEn = formatDiffItemSubtitle(
      { kind: 'modified', changedFields: ['customInternalProp'], conflictingFields: [] },
      true,
      messages.en,
    );
    expect(customEn).toBe('Properties changed');
    expect(customEn).not.toContain('customInternalProp');

    // DraftReviewDrawer renders localized subtitles on compact sheet with zero raw field names
    const halfHtml = renderWithViewport(
      phoneTouchViewport,
      React.createElement(DraftReviewDrawer, {
        open: true,
        snap: 'half',
        activeDraft: sampleDraftDetail,
        diffResult: {
          currentMainRevision: 4,
          items: sampleDiffItems,
          summary: { added: 1, modified: 1, deleted: 1, conflicts: 0 },
        },
        selectedShapeIds: new Set(sampleDiffItems.map((i) => i.shapeId)),
        conflictResolutions: {},
        canReview: true,
        t: messages.zh,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onMerge: () => {},
        onExit: () => {},
      }),
    );
    expect(halfHtml).toContain('新增画布图元');
    expect(halfHtml).toContain('文本内容、位置与连线变更');
    expect(halfHtml).toContain('已移除图元');
    expect(halfHtml).not.toContain('>deleted<');
    expect(halfHtml).not.toContain('>text, x, y<');
  });

  test('SelectionFloatingBar renders semantic Rose #e11d48 Delete action without ink override and Konva touch anchors are 12px visual / 44px hit', () => {
    const html = renderWithViewport(
      phoneTouchViewport,
      React.createElement(SelectionFloatingBar, {
        selectedShapes: [makeRect({ id: 's-rose' })],
        defaultStyle: DEFAULT_BOARD_STYLE,
        scale: 0.5,
        position: { x: 0, y: 0 },
        t: messages.zh,
        onStyleChange: () => {},
        onCommand: () => {},
        onDeselect: () => {},
      }),
    );

    const deleteMatch = html.match(/<button[^>]*data-slot="phone-selection-delete"[^>]*>/);
    expect(deleteMatch).not.toBeNull();
    expect(deleteMatch![0]).toContain('text-[#e11d48]');
    expect(deleteMatch![0]).toContain('dark:text-rose-400');
    expect(deleteMatch![0]).toContain('hover:bg-rose-500/10');
    expect(deleteMatch![0]).not.toContain('text-[color:var(--ink)]');

    const canvasSource = readFileSync(
      resolve(import.meta.dir, '../src/features/board/components/CanvasBoard.tsx'),
      'utf-8',
    );
    expect(canvasSource).toContain('anchorSize={isTouch ? 12 : 9}');
    expect(canvasSource).toContain('anchorStrokeWidth={isTouch ? 1.5 : 1}');
    expect(canvasSource).toContain('anchor.hitStrokeWidth(isTouch ? 32 : 4)');
  });

  test('Topbar places sync dot tightly adjacent to auto-sized title and CollaboratorsAvatarStack renders 2px white ring', () => {
    const padLandscapeHtml = renderWithViewport(
      padLandscapeTouchViewport,
      React.createElement(Topbar, {
        zoom: 1,
        language: 'zh',
        boardName: 'Q4 产品路线图',
        t: messages.zh,
        onZoomIn: () => {},
        onZoomOut: () => {},
        onResetView: () => {},
        onUndo: () => {},
        onRedo: () => {},
        onNewBoard: () => {},
        onOpenHome: () => {},
        onBoardNameChange: () => {},
        onLanguageChange: () => {},
        onExport: () => {},
        onExportPng: () => {},
        onImport: () => {},
        onAIGenerateBoard: () => {},
        onOpenBilling: () => {},
        onOpenAssets: () => {},
        onOpenArticles: () => {},
        onShare: () => {},
        canUndo: true,
        canRedo: false,
      }),
    );
    expect(padLandscapeHtml).toContain('inline-flex min-w-0 items-center gap-2');
    expect(padLandscapeHtml).toContain('relative inline-flex min-w-[40px] max-w-[240px]');
    expect(padLandscapeHtml).toContain('size="1"');
    expect(padLandscapeHtml).toContain('data-slot="topbar-sync-dot"');

    const stackHtml = renderWithViewport(
      padPortraitTouchViewport,
      React.createElement(CollaboratorsAvatarStack, {
        collaborators: [
          {
            userId: 'u1',
            displayName: 'Alice',
            color: '#047857',
            role: 'owner',
            seatMode: 'editing',
            actorType: 'human',
            cursor: null,
            selectedShapeIds: [],
            viewport: null,
          },
          {
            userId: 'u2',
            displayName: 'Bob',
            color: '#e11d48',
            role: 'editor',
            seatMode: 'editing',
            actorType: 'human',
            cursor: null,
            selectedShapeIds: [],
            viewport: null,
          },
        ],
        onToggleFollow: () => {},
        t: messages.zh,
      }),
    );
    expect(stackHtml).toContain('ring-2 ring-white');
    expect(stackHtml).toContain('dark:ring-slate-900');
  });

  test('ArticleEditor & BoardArticleSplitPane consolidate Phone fullscreen Article view into one 48px single-row header without redundant close button', () => {
    const editorSource = readFileSync(
      resolve(import.meta.dir, '../src/features/articles/components/ArticleEditor.tsx'),
      'utf-8',
    );
    const splitSource = readFileSync(
      resolve(import.meta.dir, '../src/features/board/components/BoardArticleSplitPane.tsx'),
      'utf-8',
    );
    expect(editorSource).toContain('data-slot="phone-article-compact-header"');
    expect(editorSource).toContain('h-12 w-full shrink-0 flex-nowrap items-center gap-1.5');
    expect(editorSource).toContain('data-slot="phone-article-selector"');
    expect(editorSource).toContain('data-slot="phone-article-new-button"');
    expect(editorSource).toContain('data-slot="phone-article-share-export-trigger"');
    expect(splitSource).toContain('const usePhoneCompactHeader = fullscreenInCompact && viewport.isPhone && !activeArticleDiff');
  });
});
