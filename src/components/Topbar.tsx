import { ArrowLeft, CreditCard, Download, FileJson, FilePlus2, FileText, FileUp, Image as ImageIcon, Images, Minus, Plus, Share2, Redo2, Sparkles, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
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
  onImport: () => void;
  onAIGenerateBoard: () => void;
  onOpenBilling: () => void;
  onOpenAssets: () => void;
  onOpenArticles: () => void;
  onShare: () => void;
  canUndo: boolean;
  canRedo: boolean;
  authControls?: ReactNode;
  userControls?: ReactNode;
  saveStatus?: string;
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
  onImport,
  onAIGenerateBoard,
  onOpenBilling,
  onOpenAssets,
  onOpenArticles,
  onShare,
  canUndo,
  canRedo,
  authControls,
  userControls,
  saveStatus,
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
        <div className="flex items-center gap-2">
          <div className={`${brandMarkClassName} transition-transform hover:rotate-6`} />
          <div className="flex flex-col gap-0.5">
            <Input
              className="m-0 block h-4.5 min-w-[118px] max-w-[200px] resize-none border-0 bg-transparent p-0 text-[14px] font-black leading-none text-slate-900 dark:text-slate-100 shadow-none outline-none focus:ring-0"
              aria-label={t.boardNameLabel}
              value={boardName}
              onChange={(event) => onBoardNameChange(event.target.value)}
              onBlur={() => {
                if (!boardName.trim()) onBoardNameChange(t.appTitle);
              }}
            />
            <span className="m-0 block text-[10px] font-semibold text-slate-400 dark:text-slate-500 leading-none">{t.savedLocally}</span>
          </div>
        </div>
      </div>

      {/* Island 2: History (Undo/Redo) & Zoom Controls */}
      <div className="flex items-center justify-center gap-2.5 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 min-h-12">
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg text-slate-600 dark:text-slate-400 transition-all active:scale-95 disabled:opacity-40" title={`${t.undo} (Ctrl/Cmd+Z)`} aria-label={t.undo} onClick={onUndo} disabled={!canUndo}>
            <Undo2 size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg text-slate-600 dark:text-slate-400 transition-all active:scale-95 disabled:opacity-40" title={`${t.redo} (Ctrl/Cmd+Shift+Z)`} aria-label={t.redo} onClick={onRedo} disabled={!canRedo}>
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

      {/* Island 3: Secondary Actions & Preferences */}
      <div className="flex min-w-0 items-center justify-end gap-2.5 px-3 py-2 rounded-xl glass-panel pointer-events-auto shrink-0 max-[1050px]:w-full max-[1050px]:overflow-x-auto min-h-12">
        <ThemeToggle t={t} />
        <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
        <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />
        
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          {authControls}
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.newBoard} aria-label={t.newBoard} onClick={onNewBoard}>
            <FilePlus2 size={15} />
          </Button>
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
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.import} aria-label={t.import} onClick={onImport}>
            <FileUp size={15} />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.aiGenerateBoard} aria-label={t.aiGenerateBoard} onClick={onAIGenerateBoard}>
            <Sparkles size={15} />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.manageBilling} aria-label={t.manageBilling} onClick={onOpenBilling}>
            <CreditCard size={15} />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.assetLibrary} aria-label={t.assetLibrary} onClick={onOpenAssets}>
            <Images size={15} />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.articleLibrary} aria-label={t.articleLibrary} onClick={onOpenArticles}>
            <FileText size={15} />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-8 rounded-lg text-slate-700 dark:text-slate-300 transition-all hover:scale-102" title={t.share} aria-label={t.share} onClick={onShare}>
            <Share2 size={15} />
          </Button>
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
