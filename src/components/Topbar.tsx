import { ArrowLeft, Download, FilePlus2, FileText, FileUp, Images, Minus, Plus, Share2, Redo2, Sparkles, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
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
  onImport: () => void;
  onAIGenerateBoard: () => void;
  onOpenAssets: () => void;
  onOpenArticles: () => void;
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
  onImport,
  onAIGenerateBoard,
  onOpenAssets,
  onOpenArticles,
  canUndo,
  canRedo,
  authControls,
  userControls,
  saveStatus,
}: TopbarProps) {
  return (
    <header className="fixed left-4 right-4 top-3 z-[60] grid min-h-14 grid-cols-[minmax(280px,0.9fr)_auto_minmax(460px,1.2fr)] items-center gap-3 rounded-lg border border-[color:var(--line)] bg-white/95 px-2.5 py-2 shadow-sm backdrop-blur-md max-[1050px]:grid-cols-1">
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" title={t.backToBoards} aria-label={t.backToBoards} onClick={onOpenHome}>
          <ArrowLeft size={17} />
          <span>{t.backToBoards}</span>
        </Button>
        <div className="flex items-center gap-2">
          <div className={brandMarkClassName} />
          <div>
            <Input
              className="m-0 block min-w-[118px] max-w-[240px] resize-none border-0 bg-transparent p-0 text-[15px] font-bold leading-tight text-slate-950 shadow-none outline-none"
              aria-label={t.boardNameLabel}
              value={boardName}
              onChange={(event) => onBoardNameChange(event.target.value)}
              onBlur={() => {
                if (!boardName.trim()) onBoardNameChange(t.appTitle);
              }}
            />
            <span>{t.savedLocally}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2" aria-label={t.historyAndZoom}>
        <Button type="button" variant="outline" size="icon" title={t.undo} aria-label={t.undo} onClick={onUndo} disabled={!canUndo}>
          <Undo2 size={17} />
        </Button>
        <Button type="button" variant="outline" size="icon" title={t.redo} aria-label={t.redo} onClick={onRedo} disabled={!canRedo}>
          <Redo2 size={17} />
        </Button>
        <div className="flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-1">
          <Button type="button" variant="ghost" size="icon-sm" title={t.zoomOut} aria-label={t.zoomOut} onClick={onZoomOut}>
            <Minus size={15} />
          </Button>
          <Button type="button" variant="ghost" className="min-w-16 text-sm font-bold text-slate-800" onClick={onResetView}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" title={t.zoomIn} aria-label={t.zoomIn} onClick={onZoomIn}>
            <Plus size={15} />
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 items-center justify-end gap-2 overflow-hidden">
        <ThemeToggle t={t} />
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          {authControls}
          <Button type="button" variant="outline" size="icon" title={t.newBoard} aria-label={t.newBoard} onClick={onNewBoard}>
            <FilePlus2 size={16} />
          </Button>
          <Button type="button" variant="outline" size="icon" title={t.export} aria-label={t.export} onClick={onExport}>
            <Download size={16} />
          </Button>
          <Button type="button" variant="outline" size="icon" title={t.import} aria-label={t.import} onClick={onImport}>
            <FileUp size={16} />
          </Button>
          <Button type="button" variant="outline" size="icon" title={t.aiGenerateBoard} aria-label={t.aiGenerateBoard} onClick={onAIGenerateBoard}>
            <Sparkles size={16} />
          </Button>
          <Button type="button" variant="outline" size="icon" title={t.assetLibrary} aria-label={t.assetLibrary} onClick={onOpenAssets}>
            <Images size={16} />
          </Button>
          <Button type="button" variant="outline" size="icon" title={t.articleLibrary} aria-label={t.articleLibrary} onClick={onOpenArticles}>
            <FileText size={16} />
          </Button>
          {saveStatus ? <span className="m-0 text-sm text-slate-500">{saveStatus}</span> : null}
          <Button type="button" variant="outline" size="icon" title={t.share} aria-label={t.share}>
            <Share2 size={16} />
          </Button>
        </div>
        {userControls}
      </div>
    </header>
  );
}
