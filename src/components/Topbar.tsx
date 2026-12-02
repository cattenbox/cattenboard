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
  LayoutTemplate,
  MessageSquare,
  Minus,
  MoreHorizontal,
  Play,
  Plus,
  Redo2,
  Search,
  Share2,
  Sparkles,
  Undo2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { brandMarkClassName } from '@/features/home/components/homeStyles';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import type { Language } from '../types';
import type { Messages } from '../i18n';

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
  onStartPresentation?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenTemplates?: () => void;
  onOpenVersionHistory?: () => void;
  onToggleComments?: () => void;
  commentsActive?: boolean;
  onOpenApiTokens?: () => void;
  parentBoardCrumb?: { boardId: string; name: string } | null;
  onNavigateParentBoard?: () => void;
  onShare: () => void;
  canUndo: boolean;
  canRedo: boolean;
  readOnly?: boolean;
  collabControls?: ReactNode;
  authControls?: ReactNode;
  userControls?: ReactNode;
  saveStatus?: string;
  activeDraftCount?: number;
  draftReviewActive?: boolean;
  onOpenDraftReview?: () => void;
  alwaysPreviewAiDraft?: boolean;
  onToggleAlwaysPreviewAiDraft?: () => void;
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
  onStartPresentation,
  onOpenCommandPalette,
  onOpenTemplates,
  onOpenVersionHistory,
  onToggleComments,
  commentsActive = false,
  onOpenApiTokens,
  parentBoardCrumb,
  onNavigateParentBoard,
  onShare,
  canUndo,
  canRedo,
  readOnly = false,
  collabControls,
  authControls,
  userControls,
  saveStatus,
  activeDraftCount = 0,
  draftReviewActive = false,
  onOpenDraftReview,
  alwaysPreviewAiDraft = false,
  onToggleAlwaysPreviewAiDraft,
}: TopbarProps) {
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

  return (
    <header className="fixed left-4 right-4 top-3 z-[60] flex flex-wrap items-center justify-between gap-3 pointer-events-none max-[1050px]:relative max-[1050px]:left-0 max-[1050px]:right-0 max-[1050px]:top-0 max-[1050px]:p-3 max-[1050px]:flex-col max-[1050px]:items-stretch max-[1050px]:pointer-events-auto">
      {/* Island 1: Navigation, Logo & Board Title */}
      <div className="flex items-center gap-3 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 max-[1050px]:w-full max-[1050px]:justify-between min-h-12">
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

      {/* Island 3: Progressive-Disclosure Primary Actions (<= 6 action buttons per DESIGN.md) */}
      <div className="flex min-w-0 items-center justify-end gap-2 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 max-[1050px]:w-full max-[1050px]:overflow-x-auto min-h-12">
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
