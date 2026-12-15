import {
  ArrowLeft,
  Check,
  ChevronRight,
  Code2,
  CreditCard,
  Download,
  FileJson,
  FilePlus2,
  FileText,
  FileUp,
  GitPullRequest,
  History,
  Image as ImageIcon,
  Images,
  KeyRound,
  LayoutGrid,
  LayoutTemplate,
  MessageSquare,
  Minus,
  MoreHorizontal,
  Play,
  Network,
  PanelsTopLeft,
  Plus,
  Redo2,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Undo2,
  Users,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { brandMarkClassName } from '@/features/home/components/homeStyles';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import type { Language } from '../types';
import type { Messages } from '../i18n';

export type CompactViewMode = 'canvas' | 'article';

type TopbarProps = {
  zoom: number;
  language: Language;
  boardName: string;
  t: Messages;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNewBoard: () => void;
  onOpenHome: () => void;
  onBoardNameChange: (name: string) => void;
  onLanguageChange: (language: Language) => void;
  onExport: () => void;
  onExportPng: () => void;
  onExportMermaid?: () => void;
  onImport: () => void;
  onImportPdf?: () => void;
  onAIGenerateBoard: () => void;
  onOpenBilling: () => void;
  onOpenAssets: () => void;
  onOpenArticles: () => void;
  onToggleSplitArticle?: () => void;
  splitArticleOpen?: boolean;
  onArrangeSlides?: () => void;
  onOpenMap?: () => void;
  onStartPresentation?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenTemplates?: () => void;
  onOpenVersionHistory?: () => void;
  onToggleComments?: () => void;
  commentsActive?: boolean;
  showResolvedComments?: boolean;
  resolvedCommentsCount?: number;
  onToggleShowResolvedComments?: () => void;
  onOpenApiTokens?: () => void;
  parentBoardCrumb?: { boardId: string; name: string } | null;
  onNavigateParentBoard?: () => void;
  onShare: () => void;
  canUndo: boolean;
  canRedo: boolean;
  readOnly?: boolean;
  collabControls?: ReactNode;
  compactCollabStack?: ReactNode;
  collaboratorsCount?: number;
  authControls?: ReactNode;
  userControls?: ReactNode;
  saveStatus?: string;
  collabConnectionStatus?: 'connecting' | 'connected' | 'reconnecting' | 'offline';
  activeDraftCount?: number;
  draftReviewActive?: boolean;
  onOpenDraftReview?: () => void;
  alwaysPreviewAiDraft?: boolean;
  onToggleAlwaysPreviewAiDraft?: () => void;
  compactViewMode?: CompactViewMode;
  onCompactViewModeChange?: (mode: CompactViewMode) => void;
};

export function Topbar({
  zoom,
  language,
  boardName,
  t,
  onZoomIn,
  onZoomOut,
  onResetView,
  onUndo,
  onRedo,
  onNewBoard,
  onOpenHome,
  onBoardNameChange,
  onLanguageChange,
  onExport,
  onExportPng,
  onExportMermaid,
  onImport,
  onImportPdf,
  onAIGenerateBoard,
  onOpenBilling,
  onOpenAssets,
  onOpenArticles,
  onToggleSplitArticle,
  splitArticleOpen = false,
  onOpenMap,
  onArrangeSlides,
  onStartPresentation,
  onOpenCommandPalette,
  onOpenTemplates,
  onOpenVersionHistory,
  onToggleComments,
  commentsActive = false,
  showResolvedComments = false,
  resolvedCommentsCount = 0,
  onToggleShowResolvedComments,
  onOpenApiTokens,
  parentBoardCrumb,
  onNavigateParentBoard,
  onShare,
  canUndo,
  canRedo,
  readOnly = false,
  collabControls,
  compactCollabStack,
  collaboratorsCount = 0,
  authControls,
  userControls,
  saveStatus,
  collabConnectionStatus,
  activeDraftCount = 0,
  draftReviewActive = false,
  onOpenDraftReview,
  alwaysPreviewAiDraft = false,
  onToggleAlwaysPreviewAiDraft,
  compactViewMode = 'canvas',
  onCompactViewModeChange,
}: TopbarProps) {
  const viewport = useWorkspaceViewport();
  const [overflowSheetOpen, setOverflowSheetOpen] = useState(false);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [exportExpanded, setExportExpanded] = useState(false);

  const getSyncDotClassName = () => {
    if (collabConnectionStatus === 'offline') return 'bg-amber-500';
    if (collabConnectionStatus === 'connecting' || collabConnectionStatus === 'reconnecting') {
      return 'bg-cyan-500 animate-pulse';
    }
    if (saveStatus) {
      const status = saveStatus.toLowerCase();
      if (status.includes('saving') || status.includes('保存中')) return 'bg-cyan-500 animate-pulse';
      if (status.includes('fail') || status.includes('失败') || status.includes('error')) return 'bg-amber-500';
    }
    return 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]';
  };

  const getStatusDot = () => {
    if (!saveStatus) return null;
    const status = saveStatus.toLowerCase();
    if (status.includes('saving') || status.includes('saving...') || status.includes('保存中')) {
      return <span className="inline-block size-2 shrink-0 rounded-full bg-cyan-500 animate-pulse-status" />;
    }
    if (status.includes('fail') || status.includes('失败') || status.includes('error')) {
      return <span className="inline-block size-2 shrink-0 rounded-full bg-amber-500" />;
    }
    if (
      status.includes('saved') ||
      status.includes('已保存') ||
      status.includes('exported') ||
      status.includes('imported') ||
      status.includes('saved locally') ||
      status.includes('本地保存')
    ) {
      return <span className="inline-block size-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]" />;
    }
    return <span className="inline-block size-2 shrink-0 rounded-full bg-slate-400" />;
  };

  const renderOverflowBottomSheet = () => (
    <Sheet open={overflowSheetOpen} onOpenChange={setOverflowSheetOpen}>
      <SheetContent
        side="bottom"
        data-slot="topbar-overflow-sheet"
        className="z-[120] max-h-[82dvh] overflow-y-auto rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pb-[max(16px,var(--safe-bottom))] pt-3"
        overlayClassName="z-[120]"
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-700" />
        <SheetHeader className="p-0 pb-3 text-left">
          <SheetTitle className="truncate text-[15px] font-extrabold text-[color:var(--ink)]">
            {boardName || t.appTitle}
          </SheetTitle>
        </SheetHeader>

        {/* Top 3-column quick grid (64px height) */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={readOnly || !canRedo}
            onClick={() => {
              onRedo();
              setOverflowSheetOpen(false);
            }}
            className="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35"
          >
            <Redo2 size={18} />
            <span>{t.redo}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOverflowSheetOpen(false);
              onShare();
            }}
            className="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95"
          >
            <Users size={18} />
            <span>{t.mobileOverflowCollaborators(collaboratorsCount)}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOverflowSheetOpen(false);
              onShare();
            }}
            className="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] border border-[rgba(var(--theme-rgb),0.25)] bg-[color:var(--theme-soft)] text-xs font-bold text-[color:var(--theme)] transition-transform active:scale-95"
          >
            <Share2 size={18} />
            <span>{t.mobileOverflowShare}</span>
          </button>
        </div>

        {/* Action rows (48px height each) */}
        <div className="mt-3 flex flex-col divide-y divide-[color:var(--line)] rounded-[14px] border border-[color:var(--line)] bg-[color:var(--surface)]">
          {activeDraftCount > 0 && onOpenDraftReview ? (
            <button
              type="button"
              data-slot="topbar-pending-drafts-pill"
              onClick={() => {
                setOverflowSheetOpen(false);
                onOpenDraftReview();
              }}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-sm font-bold text-[color:var(--theme)]"
            >
              <span className="flex items-center gap-2.5">
                <GitPullRequest size={18} />
                <span>{t.draftPendingBadge(activeDraftCount)}</span>
              </span>
              <ChevronRight size={16} className="opacity-60" />
            </button>
          ) : null}

          <div>
            <button
              type="button"
              onClick={() => setSettingsExpanded((prev) => !prev)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)]"
            >
              <span className="flex items-center gap-2.5">
                <Settings2 size={18} className="text-[color:var(--muted-soft)]" />
                <span>{t.mobileOverflowBoardSettings}</span>
              </span>
              <ChevronRight
                size={16}
                className={`text-[color:var(--muted-soft)] transition-transform ${settingsExpanded ? 'rotate-90' : ''}`}
              />
            </button>
            {settingsExpanded ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-3.5 py-2.5">
                <ThemeToggle t={t} />
                <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
              </div>
            ) : null}
          </div>

          {onToggleShowResolvedComments || onToggleComments ? (
            <button
              type="button"
              data-slot="topbar-overflow-resolved-comments"
              onClick={() => {
                if (onToggleShowResolvedComments) {
                  onToggleShowResolvedComments();
                } else {
                  onToggleComments?.();
                }
                setOverflowSheetOpen(false);
              }}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)]"
            >
              <span className="flex items-center gap-2.5">
                <MessageSquare
                  size={18}
                  className={
                    showResolvedComments || commentsActive
                      ? 'text-[color:var(--theme)]'
                      : 'text-[color:var(--muted-soft)]'
                  }
                />
                <span>
                  {onToggleShowResolvedComments
                    ? t.showResolvedCommentsCount(resolvedCommentsCount)
                    : t.mobileOverflowResolvedComments}
                </span>
              </span>
              {showResolvedComments ? (
                <Check size={16} className="text-[color:var(--theme)]" />
              ) : (
                <ChevronRight size={16} className="text-[color:var(--muted-soft)]" />
              )}
            </button>
          ) : null}

          <div>
            <button
              type="button"
              onClick={() => setExportExpanded((prev) => !prev)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)]"
            >
              <span className="flex items-center gap-2.5">
                <Download size={18} className="text-[color:var(--muted-soft)]" />
                <span>{t.mobileOverflowExport}</span>
              </span>
              <ChevronRight
                size={16}
                className={`text-[color:var(--muted-soft)] transition-transform ${exportExpanded ? 'rotate-90' : ''}`}
              />
            </button>
            {exportExpanded ? (
              <div className="flex flex-wrap gap-2 border-t border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-3.5 py-2.5">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-[10px] text-xs font-bold"
                  onClick={() => {
                    onExportPng();
                    setOverflowSheetOpen(false);
                  }}
                >
                  <ImageIcon size={15} />
                  {t.exportPng}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-[10px] text-xs font-bold"
                  onClick={() => {
                    onExport();
                    setOverflowSheetOpen(false);
                  }}
                >
                  <FileJson size={15} />
                  {t.exportJson}
                </Button>
                {onExportMermaid ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 rounded-[10px] text-xs font-bold"
                    onClick={() => {
                      onExportMermaid();
                      setOverflowSheetOpen(false);
                    }}
                  >
                    <Code2 size={15} />
                    {t.exportMermaid}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {onOpenMap && <button type="button" className="flex min-h-12 w-full items-center gap-2.5 px-3.5 text-sm font-semibold" onClick={()=>{setOverflowSheetOpen(false);onOpenMap()}}><Network size={18}/>{t.openMap}</button>}
          {onArrangeSlides && <button type="button" className="flex min-h-12 w-full items-center gap-2.5 px-3.5 text-sm font-semibold" onClick={()=>{setOverflowSheetOpen(false);onArrangeSlides()}}><PanelsTopLeft size={18}/>{t.arrangeSlides}</button>}
          {onStartPresentation && <button type="button" className="flex min-h-12 w-full items-center gap-2.5 px-3.5 text-sm font-semibold" onClick={()=>{setOverflowSheetOpen(false);onStartPresentation()}}><Play size={18}/>{t.presentFrames}</button>}
          {onOpenVersionHistory ? (
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                onOpenVersionHistory();
              }}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)]"
            >
              <span className="flex items-center gap-2.5">
                <History size={18} className="text-[color:var(--muted-soft)]" />
                <span>{t.mobileOverflowHistory}</span>
              </span>
              <ChevronRight size={16} className="text-[color:var(--muted-soft)]" />
            </button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );

  // ── Phone (<640px) & Pad Portrait (640–1023px): Slot 1 Single-Row In-Flow Topbar ──
  if (viewport.isCompactWorkspace) {
    const isPhone = viewport.isPhone;
    const segmentedWidthClass = isPhone ? 'w-auto' : 'w-[168px]';
    const titleClass = isPhone
      ? 'max-w-[112px] text-[14px] font-bold'
      : 'max-w-[220px] text-[15px] font-extrabold';

    return (
      <>
        <header
          data-slot="compact-topbar"
          data-tier={viewport.tier}
          className={`relative z-[60] flex w-full shrink-0 flex-nowrap items-center justify-between border-b border-[color:var(--line)] bg-[color:var(--glass-bg)] backdrop-blur-md ${
            isPhone ? 'gap-1 px-1.5' : 'gap-2 px-2'
          }`}
          style={{
            paddingTop: 'var(--safe-top)',
            minHeight: isPhone
              ? 'calc(var(--topbar-h-phone) + var(--safe-top))'
              : 'calc(var(--topbar-h-pad-portrait) + var(--safe-top))',
          }}
        >
          {/* Left: Back + Truncated Title + 6px Sync Dot */}
          <div className="flex min-w-0 shrink items-center gap-1">
            <button
              type="button"
              title={t.backToBoards}
              aria-label={t.backToBoards}
              onClick={onOpenHome}
              className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
            >
              <ArrowLeft size={18} />
            </button>

            <div className="inline-flex min-w-0 items-center gap-2">
              <span className={`truncate leading-tight text-[color:var(--ink)] ${titleClass}`}>
                {boardName || t.appTitle}
              </span>

              <span
                aria-hidden="true"
                data-slot="topbar-sync-dot"
                className={`inline-block size-1.5 shrink-0 rounded-full ${getSyncDotClassName()}`}
              />
            </div>
          </div>

          {/* Center: Canvas | Article Segmented Control (44px button hit height, sleek 36px visual track) */}
          <div
            role="tablist"
            aria-label={t.viewMode}
            data-slot="compact-view-segmented"
            className={`relative flex h-11 shrink-0 items-center ${segmentedWidthClass}`}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-1 top-1 rounded-full border border-[color:var(--line)] bg-[color:var(--surface-subtle)]"
            />
            <button
              type="button"
              role="tab"
              aria-selected={compactViewMode === 'canvas'}
              data-slot="compact-tab-canvas"
              onClick={() => onCompactViewModeChange?.('canvas')}
              className="relative z-[10] flex h-11 min-w-[56px] flex-1 cursor-pointer items-center justify-center px-0.5"
            >
              <span
                className={`flex h-8 w-full items-center justify-center gap-1 rounded-full px-2.5 text-xs font-bold transition-all ${
                  compactViewMode === 'canvas'
                    ? 'bg-[color:var(--surface)] text-[color:var(--theme)] shadow-[0_1px_4px_rgba(15,23,42,0.10)]'
                    : 'text-[color:var(--muted-soft)]'
                }`}
              >
                {!isPhone ? <LayoutGrid size={13} /> : null}
                <span>{t.mobileTabCanvas}</span>
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={compactViewMode === 'article'}
              data-slot="compact-tab-article"
              onClick={() => onCompactViewModeChange?.('article')}
              className="relative z-[10] flex h-11 min-w-[56px] flex-1 cursor-pointer items-center justify-center px-0.5"
            >
              <span
                className={`flex h-8 w-full items-center justify-center gap-1 rounded-full px-2.5 text-xs font-bold transition-all ${
                  compactViewMode === 'article'
                    ? 'bg-[color:var(--surface)] text-[color:var(--theme)] shadow-[0_1px_4px_rgba(15,23,42,0.10)]'
                    : 'text-[color:var(--muted-soft)]'
                }`}
              >
                {!isPhone ? <FileText size={13} /> : null}
                <span>{t.mobileTabArticle}</span>
              </span>
            </button>
          </div>

          {/* Right: Phone = Undo + Overflow | Pad Portrait = Collab Stack + Share + Overflow */}
          <div className="flex shrink-0 flex-nowrap items-center gap-1">
            {isPhone ? (
              <button
                type="button"
                title={t.undo}
                aria-label={t.undo}
                disabled={readOnly || !canUndo}
                onClick={onUndo}
                className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35"
              >
                <Undo2 size={18} />
              </button>
            ) : (
              <>
                {compactCollabStack ? (
                  <div className="flex shrink-0 items-center">{compactCollabStack}</div>
                ) : null}
                <Button
                  type="button"
                  onClick={onShare}
                  className="min-h-11 shrink-0 rounded-full bg-[color:var(--theme)] px-3.5 text-xs font-bold text-white hover:bg-[color:var(--theme-dark)]"
                >
                  <Share2 size={15} />
                  <span>{t.share}</span>
                </Button>
              </>
            )}

            <button
              type="button"
              data-slot="topbar-overflow-trigger"
              title={t.moreActions}
              aria-label={t.moreActions}
              onClick={() => setOverflowSheetOpen(true)}
              className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
            >
              <MoreHorizontal size={20} />
            </button>
          </div>
        </header>

        {renderOverflowBottomSheet()}
      </>
    );
  }

  // ── Pad Landscape (1024–1279px): Compact Single-Row Fixed Glass Topbar ──
  if (viewport.isPadLandscape) {
    const btnSizeClass = viewport.isTouch ? 'size-11' : 'size-8';
    const shareHeightClass = viewport.isTouch ? 'min-h-11 px-3.5' : 'h-8 px-3';

    return (
      <header
        data-slot="pad-landscape-topbar"
        className="fixed left-0 right-0 top-0 z-[60] flex flex-nowrap items-center justify-between gap-2 border-b border-[color:var(--line)] bg-[color:var(--glass-bg)] px-3 backdrop-blur-md"
        style={{
          paddingTop: 'var(--safe-top)',
          minHeight: 'calc(var(--topbar-h-pad-landscape) + var(--safe-top))',
        }}
      >
        {/* Left: Back + Editable Title + 6px Sync Dot */}
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            title={t.backToBoards}
            aria-label={t.backToBoards}
            onClick={onOpenHome}
            className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)] ${btnSizeClass}`}
          >
            <ArrowLeft size={17} />
          </button>

          <div className="inline-flex min-w-0 items-center gap-2">
            <div className="relative inline-flex min-w-[40px] max-w-[240px] items-center">
              <span
                aria-hidden="true"
                className="invisible block truncate whitespace-pre px-1 text-[15px] font-extrabold leading-8"
              >
                {boardName || t.appTitle || ' '}
              </span>
              <Input
                size={1}
                className="absolute inset-0 m-0 h-8 w-full min-w-0 border-0 bg-transparent px-1 text-[15px] font-extrabold text-[color:var(--ink)] shadow-none outline-none focus:ring-0 disabled:opacity-80 md:text-[15px]"
                aria-label={t.boardNameLabel}
                value={boardName}
                readOnly={readOnly}
                onChange={(event) => {
                  if (!readOnly) onBoardNameChange(event.target.value);
                }}
                onBlur={() => {
                  if (!readOnly && !boardName.trim()) onBoardNameChange(t.appTitle);
                }}
              />
            </div>
            <span
              aria-hidden="true"
              data-slot="topbar-sync-dot"
              className={`inline-block size-1.5 shrink-0 rounded-full ${getSyncDotClassName()}`}
            />
          </div>
        </div>

        {/* Right: Undo/Redo + Portal Collaborators + Diff Badge + Split Toggle + Share + Overflow */}
        <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
          <button
            type="button"
            title={`${t.undo} (Ctrl/Cmd+Z)`}
            aria-label={t.undo}
            disabled={readOnly || !canUndo}
            onClick={onUndo}
            className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35 ${btnSizeClass}`}
          >
            <Undo2 size={16} />
          </button>
          <button
            type="button"
            title={`${t.redo} (Ctrl/Cmd+Shift+Z)`}
            aria-label={t.redo}
            disabled={readOnly || !canRedo}
            onClick={onRedo}
            className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35 ${btnSizeClass}`}
          >
            <Redo2 size={16} />
          </button>

          {compactCollabStack ? (
            <div className="flex shrink-0 items-center">{compactCollabStack}</div>
          ) : null}

          {activeDraftCount > 0 && onOpenDraftReview ? (
            <Button
              type="button"
              variant={draftReviewActive ? 'default' : 'secondary'}
              size="sm"
              data-slot="topbar-pending-drafts-pill"
              aria-pressed={draftReviewActive}
              className={`shrink-0 rounded-full px-3 text-xs font-extrabold ${
                viewport.isTouch ? 'min-h-11' : 'h-8'
              }`}
              onClick={onOpenDraftReview}
            >
              <GitPullRequest size={13} />
              <span>{t.draftPendingBadge(activeDraftCount)}</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant={splitArticleOpen ? 'secondary' : 'outline'}
            className={`shrink-0 rounded-[10px] text-xs font-bold ${
              viewport.isTouch ? 'min-h-11 px-3' : 'h-8 px-2.5'
            } ${splitArticleOpen ? 'border-[rgba(var(--theme-rgb),0.3)] text-[color:var(--theme)]' : ''}`}
            title={t.splitArticlePane}
            aria-label={t.splitArticlePane}
            aria-pressed={splitArticleOpen}
            onClick={onToggleSplitArticle ?? onOpenArticles}
          >
            <FileText size={15} />
            <span>{t.mobileTabArticle}</span>
          </Button>

          <Button
            type="button"
            onClick={onShare}
            className={`shrink-0 rounded-full bg-[color:var(--theme)] text-xs font-bold text-white hover:bg-[color:var(--theme-dark)] ${shareHeightClass}`}
          >
            <Share2 size={14} />
            <span>{t.share}</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title={t.moreActions}
                aria-label={t.moreActions}
                className={`flex shrink-0 items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 ${btnSizeClass}`}
              >
                <MoreHorizontal size={17} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52 p-1.5">
              {!readOnly ? (
                <>
                  <DropdownMenuItem className="min-h-10" onSelect={onAIGenerateBoard}>
                    <Sparkles size={15} />
                    {t.aiGenerateBoard}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-10" onSelect={onNewBoard}>
                    <FilePlus2 size={15} />
                    {t.newBoard}
                  </DropdownMenuItem>
                  {onOpenTemplates ? (
                    <DropdownMenuItem className="min-h-10" onSelect={onOpenTemplates}>
                      <LayoutTemplate size={15} />
                      {t.templates}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <DropdownMenuItem className="min-h-10" onSelect={onExportPng}>
                <ImageIcon size={15} />
                {t.exportPng}
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-10" onSelect={onExport}>
                <FileJson size={15} />
                {t.exportJson}
              </DropdownMenuItem>
              {onExportMermaid ? (
                <DropdownMenuItem className="min-h-10" onSelect={onExportMermaid}>
                  <Code2 size={15} />
                  {t.exportMermaid}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              {onToggleComments ? (
                <DropdownMenuItem className="min-h-10" onSelect={onToggleComments}>
                  <MessageSquare size={15} className={commentsActive ? 'text-[color:var(--theme)]' : ''} />
                  {t.toggleComments}
                </DropdownMenuItem>
              ) : null}
              {onToggleShowResolvedComments ? (
                <DropdownMenuItem className="min-h-10" onSelect={onToggleShowResolvedComments}>
                  <Check size={15} className={showResolvedComments ? 'text-[color:var(--theme)]' : 'opacity-40'} />
                  {t.showResolvedCommentsCount(resolvedCommentsCount)}
                </DropdownMenuItem>
              ) : null}
              {onOpenMap && <DropdownMenuItem className="min-h-10" onSelect={onOpenMap}><Network size={15}/>{t.openMap}</DropdownMenuItem>}
              {onArrangeSlides && <DropdownMenuItem className="min-h-10" onSelect={onArrangeSlides}><PanelsTopLeft size={15}/>{t.arrangeSlides}</DropdownMenuItem>}
              {onStartPresentation && <DropdownMenuItem className="min-h-10" onSelect={onStartPresentation}><Play size={15}/>{t.presentFrames}</DropdownMenuItem>}
              {onOpenVersionHistory ? (
                <DropdownMenuItem className="min-h-10" onSelect={onOpenVersionHistory}>
                  <History size={15} />
                  {t.versionHistory}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem className="min-h-10" onSelect={onOpenBilling}>
                <CreditCard size={15} />
                {t.manageBilling}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
    );
  }

  // ── Desktop (>=1280px): Zero-Regression 3-Island Glass Topbar ──
  return (
    <header className="fixed left-4 right-4 top-3 z-[60] flex flex-wrap items-center justify-between gap-3 pointer-events-none">
      {/* Island 1: Navigation, Logo & Board Title */}
      <div className="flex items-center gap-3 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 min-h-12">
        <Button type="button" variant="outline" className="h-8.5 rounded-lg px-3 transition-all hover:scale-102" title={t.backToBoards} aria-label={t.backToBoards} onClick={onOpenHome}>
          <ArrowLeft size={16} className="text-slate-600 dark:text-slate-400" />
          <span className="font-semibold text-xs text-slate-700 dark:text-slate-300">{t.backToBoards}</span>
        </Button>

        {parentBoardCrumb && onNavigateParentBoard ? (
          <div className="flex items-center gap-1 text-xs font-semibold text-slate-500">
            <button
              type="button"
              onClick={onNavigateParentBoard}
              title={t.parentBoardBreadcrumb}
              className="max-w-[110px] truncate rounded px-1.5 py-0.5 hover:bg-slate-100 hover:text-[color:var(--theme)] dark:hover:bg-slate-800"
            >
              {parentBoardCrumb.name}
            </button>
            <ChevronRight size={13} className="shrink-0 opacity-60" />
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <div className={`${brandMarkClassName} transition-transform hover:rotate-6`} />
          <div className="flex flex-col gap-0.5">
            <Input
              className="m-0 block h-4.5 min-w-[118px] max-w-[200px] resize-none border-0 bg-transparent p-0 text-[14px] font-black leading-none text-slate-900 dark:text-slate-100 shadow-none outline-none focus:ring-0 disabled:opacity-80"
              aria-label={t.boardNameLabel}
              value={boardName}
              readOnly={readOnly}
              onChange={(event) => {
                if (!readOnly) onBoardNameChange(event.target.value);
              }}
              onBlur={() => {
                if (!readOnly && !boardName.trim()) onBoardNameChange(t.appTitle);
              }}
            />
            <span className="m-0 block text-[10px] font-semibold text-slate-400 dark:text-slate-500 leading-none">{t.savedLocally}</span>
          </div>
        </div>
      </div>

      {/* Island 2: History (Undo/Redo) & Zoom Controls */}
      <div className="flex items-center justify-center gap-2.5 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 min-h-12">
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg text-slate-600 dark:text-slate-400 transition-all active:scale-95 disabled:opacity-40" title={`${t.undo} (Ctrl/Cmd+Z)`} aria-label={t.undo} onClick={onUndo} disabled={readOnly || !canUndo}>
            <Undo2 size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg text-slate-600 dark:text-slate-400 transition-all active:scale-95 disabled:opacity-40" title={`${t.redo} (Ctrl/Cmd+Shift+Z)`} aria-label={t.redo} onClick={onRedo} disabled={readOnly || !canRedo}>
            <Redo2 size={16} />
          </Button>
        </div>
        <div className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
        <div className="flex h-8 items-center gap-0.5 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50 px-1">
          <Button type="button" variant="ghost" size="icon-xs" className="text-slate-600 dark:text-slate-400" title={t.zoomOut} aria-label={t.zoomOut} onClick={onZoomOut}>
            <Minus size={13} />
          </Button>
          <Button type="button" variant="ghost" className="h-6 min-w-14 px-1 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-transparent" onClick={onResetView}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" className="text-slate-600 dark:text-slate-400" title={t.zoomIn} aria-label={t.zoomIn} onClick={onZoomIn}>
            <Plus size={13} />
          </Button>
        </div>
      </div>

      {/* Island 3: Progressive-Disclosure Primary Actions */}
      <div className="flex min-w-0 items-center justify-end gap-2 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 min-h-12">
        {collabControls ? (
          <>
            <div className="flex items-center gap-2 shrink-0">{collabControls}</div>
            <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />
          </>
        ) : null}
        {activeDraftCount > 0 && onOpenDraftReview ? (
          <>
            <Button
              type="button"
              variant={draftReviewActive ? 'default' : 'secondary'}
              size="sm"
              data-slot="topbar-pending-drafts-pill"
              aria-pressed={draftReviewActive}
              className={`h-8 shrink-0 rounded-full px-3 text-xs font-extrabold transition-all hover:scale-102 ${
                draftReviewActive
                  ? ''
                  : 'border border-[rgba(var(--theme-rgb),0.28)] bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)] hover:bg-[rgba(var(--theme-rgb),0.16)]'
              }`}
              onClick={onOpenDraftReview}
            >
              <span className="inline-block size-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
              <GitPullRequest size={13} />
              <span>{t.draftPendingBadge(activeDraftCount)}</span>
            </Button>
            <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />
          </>
        ) : null}
        <ThemeToggle t={t} />
        <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
        <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />

        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          {!readOnly ? authControls : null}

          {onOpenCommandPalette ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102"
              title={`${t.commandPalette} (⌘K)`}
              aria-label={t.commandPalette}
              onClick={onOpenCommandPalette}
            >
              <Search size={15} />
            </Button>
          ) : null}

          {!readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102"
              title={t.aiGenerateBoard}
              aria-label={t.aiGenerateBoard}
              onClick={onAIGenerateBoard}
            >
              <Sparkles size={15} />
            </Button>
          ) : null}

          <Button
            type="button"
            variant={splitArticleOpen ? 'secondary' : 'outline'}
            size="icon"
            className={`size-8 rounded-lg transition-all hover:scale-102 ${
              splitArticleOpen ? 'border-[rgba(var(--theme-rgb),0.3)] text-[color:var(--theme)]' : 'text-slate-700 dark:text-slate-300'
            }`}
            title={t.splitArticlePane}
            aria-label={t.splitArticlePane}
            aria-pressed={splitArticleOpen}
            onClick={onToggleSplitArticle ?? onOpenArticles}
          >
            <FileText size={15} />
          </Button>

          {onOpenMap && <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg" title={t.openMap} aria-label={t.openMap} onClick={onOpenMap}><Network size={15}/></Button>}
          {onArrangeSlides && <Button type="button" variant="outline" className="h-8 gap-1.5 rounded-lg px-2 text-xs" title={t.arrangeSlides} aria-label={t.arrangeSlides} onClick={onArrangeSlides}><PanelsTopLeft size={15}/><span className="hidden min-[1440px]:inline">{t.arrangeSlides}</span></Button>}
          {onStartPresentation ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102"
              title={t.presentFrames}
              aria-label={t.presentFrames}
              onClick={onStartPresentation}
            >
              <Play size={15} />
            </Button>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.export} aria-label={t.export}>
                <Download size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onExportPng}>
                <ImageIcon size={15} />
                {t.exportPng}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onExport}>
                <FileJson size={15} />
                {t.exportJson}
              </DropdownMenuItem>
              {onExportMermaid ? (
                <DropdownMenuItem onSelect={onExportMermaid}>
                  <Code2 size={15} />
                  {t.exportMermaid}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.share} aria-label={t.share} onClick={onShare}>
            <Share2 size={15} />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.moreActions} aria-label={t.moreActions}>
                <MoreHorizontal size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              {!readOnly ? (
                <>
                  <DropdownMenuItem onSelect={onNewBoard}>
                    <FilePlus2 size={15} />
                    {t.newBoard}
                  </DropdownMenuItem>
                  {onOpenTemplates ? (
                    <DropdownMenuItem onSelect={onOpenTemplates}>
                      <LayoutTemplate size={15} />
                      {t.templates}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={onImport}>
                    <FileUp size={15} />
                    {t.import}
                  </DropdownMenuItem>
                  {onImportPdf ? (
                    <DropdownMenuItem onSelect={onImportPdf}>
                      <FileText size={15} />
                      {t.importPdf}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                </>
              ) : null}
              {onToggleComments ? (
                <DropdownMenuItem onSelect={onToggleComments}>
                  <MessageSquare size={15} className={commentsActive ? 'text-[color:var(--theme)]' : ''} />
                  {t.toggleComments}
                </DropdownMenuItem>
              ) : null}
              {onToggleShowResolvedComments ? (
                <DropdownMenuItem onSelect={onToggleShowResolvedComments}>
                  <Check size={15} className={showResolvedComments ? 'text-[color:var(--theme)]' : 'opacity-40'} />
                  {t.showResolvedCommentsCount(resolvedCommentsCount)}
                </DropdownMenuItem>
              ) : null}
              {onOpenVersionHistory ? (
                <DropdownMenuItem onSelect={onOpenVersionHistory}>
                  <History size={15} />
                  {t.versionHistory}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={onOpenAssets}>
                <Images size={15} />
                {t.assetLibrary}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenArticles}>
                <FileText size={15} />
                {t.articleLibrary}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {onOpenApiTokens ? (
                <DropdownMenuItem onSelect={onOpenApiTokens}>
                  <KeyRound size={15} />
                  {t.apiTokens}
                </DropdownMenuItem>
              ) : null}
              {!readOnly && onToggleAlwaysPreviewAiDraft ? (
                <DropdownMenuItem
                  data-slot="toggle-always-preview-ai-draft"
                  onSelect={onToggleAlwaysPreviewAiDraft}
                >
                  <Sparkles size={15} className={alwaysPreviewAiDraft ? 'text-[color:var(--theme)]' : ''} />
                  <span className="flex-1">{t.aiAlwaysPreviewDraftToggle}</span>
                  {alwaysPreviewAiDraft ? <Check size={14} className="text-[color:var(--theme)]" /> : null}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={onOpenBilling}>
                <CreditCard size={15} />
                {t.manageBilling}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {saveStatus ? (
          <div className="flex items-center gap-1.5 shrink-0 px-2 py-1.5 rounded-lg bg-slate-100/60 dark:bg-slate-900/60 border border-slate-200/40">
            {getStatusDot()}
            <span className="m-0 text-[11px] font-bold text-slate-600 dark:text-slate-400">{saveStatus}</span>
          </div>
        ) : null}

        {userControls}
      </div>
    </header>
  );
}
