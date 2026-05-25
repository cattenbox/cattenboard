import { ArrowLeft, Download, FilePlus2, FileText, FileUp, Images, Minus, Plus, Share2, Redo2, Sparkles, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
    <header className="topbar">
      <div className="topbar-left">
        <Button type="button" variant="ghost" className="nav-button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onOpenHome}>
          <ArrowLeft size={17} />
          <span>{t.backToBoards}</span>
        </Button>
        <div className="brand">
          <div className="mark" />
          <div>
            <Input
              className="board-name-input"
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

      <div className="topbar-center" aria-label={t.historyAndZoom}>
        <Button type="button" variant="ghost" size="icon" className="icon-button" title={t.undo} aria-label={t.undo} onClick={onUndo} disabled={!canUndo}>
          <Undo2 size={17} />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="icon-button" title={t.redo} aria-label={t.redo} onClick={onRedo} disabled={!canRedo}>
          <Redo2 size={17} />
        </Button>
        <div className="zoom-control">
          <Button type="button" variant="ghost" size="icon-sm" title={t.zoomOut} aria-label={t.zoomOut} onClick={onZoomOut}>
            <Minus size={15} />
          </Button>
          <Button type="button" variant="ghost" className="zoom-value" onClick={onResetView}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" title={t.zoomIn} aria-label={t.zoomIn} onClick={onZoomIn}>
            <Plus size={15} />
          </Button>
        </div>
      </div>

      <div className="topbar-actions">
        <ThemeToggle t={t} />
        <div className="topbar-action-scroll">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          {authControls}
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.newBoard} aria-label={t.newBoard} onClick={onNewBoard}>
            <FilePlus2 size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.export} aria-label={t.export} onClick={onExport}>
            <Download size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.import} aria-label={t.import} onClick={onImport}>
            <FileUp size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.aiGenerateBoard} aria-label={t.aiGenerateBoard} onClick={onAIGenerateBoard}>
            <Sparkles size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.assetLibrary} aria-label={t.assetLibrary} onClick={onOpenAssets}>
            <Images size={16} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon" title={t.articleLibrary} aria-label={t.articleLibrary} onClick={onOpenArticles}>
            <FileText size={16} />
          </Button>
          {saveStatus ? <span className="save-status">{saveStatus}</span> : null}
          <Button type="button" variant="ghost" size="icon" className="icon-button action-icon primary-icon" title={t.share} aria-label={t.share}>
            <Share2 size={16} />
          </Button>
        </div>
        {userControls}
      </div>
    </header>
  );
}
