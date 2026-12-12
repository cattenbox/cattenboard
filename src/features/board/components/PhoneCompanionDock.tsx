import { useRef, useState } from 'react';
import {
  Camera,
  Hand,
  MessageSquarePlus,
  Send,
  Sparkles,
  StickyNote,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Messages } from '@/i18n';
import type { Tool } from '@/types';

export type PhoneCompanionDockProps = {
  activeTool: Tool;
  readOnly?: boolean;
  canComment?: boolean;
  placingComment?: boolean;
  unresolvedCommentCount?: number;
  t: Messages;
  onBrowse: () => void;
  onQuickSticky: () => void;
  onQuickPhotoFiles: (files: File[]) => void;
  onToggleComment: () => void;
  onOpenAiSheet: () => void;
};

export function PhoneCompanionDock({
  activeTool,
  readOnly = false,
  canComment = false,
  placingComment = false,
  unresolvedCommentCount = 0,
  t,
  onBrowse,
  onQuickSticky,
  onQuickPhotoFiles,
  onToggleComment,
  onOpenAiSheet,
}: PhoneCompanionDockProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isBrowseActive = !placingComment && (activeTool === 'select' || activeTool === 'hand');

  const itemBase =
    'relative flex min-h-12 min-w-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold transition-transform active:scale-95 disabled:opacity-35';

  return (
    <nav
      aria-label={t.drawingTools}
      data-slot="phone-companion-dock"
      className="glass-panel fixed left-3 right-3 z-[50] flex h-14 items-center justify-between gap-1 rounded-[18px] px-1.5"
      style={{ bottom: 'max(8px, var(--safe-bottom))' }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          if (files.length > 0) {
            onQuickPhotoFiles(files);
          }
          event.target.value = '';
        }}
      />

      <button
        type="button"
        data-slot="phone-dock-browse"
        aria-pressed={isBrowseActive}
        onClick={onBrowse}
        className={`${itemBase} ${
          isBrowseActive
            ? 'bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
            : 'text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]'
        }`}
      >
        <Hand size={20} />
        <span className="leading-none">{t.mobileDockBrowse}</span>
      </button>

      <button
        type="button"
        data-slot="phone-dock-sticky"
        disabled={readOnly}
        onClick={onQuickSticky}
        className={`${itemBase} text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]`}
      >
        <StickyNote size={20} />
        <span className="leading-none">{t.mobileDockSticky}</span>
      </button>

      <button
        type="button"
        data-slot="phone-dock-photo"
        disabled={readOnly}
        onClick={() => fileInputRef.current?.click()}
        className={`${itemBase} text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]`}
      >
        <Camera size={20} />
        <span className="leading-none">{t.mobileDockPhoto}</span>
      </button>

      <button
        type="button"
        data-slot="phone-dock-comment"
        aria-pressed={placingComment}
        disabled={!canComment}
        onClick={onToggleComment}
        className={`${itemBase} ${
          placingComment
            ? 'bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
            : 'text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]'
        }`}
      >
        <span className="relative inline-flex">
          <MessageSquarePlus size={20} />
          {unresolvedCommentCount > 0 ? (
            <span
              data-slot="phone-dock-comment-dot"
              aria-hidden="true"
              className="absolute -right-1 -top-0.5 size-2 rounded-full bg-[color:var(--theme)] ring-2 ring-white dark:ring-slate-900"
            />
          ) : null}
        </span>
        <span className="leading-none">{t.mobileDockComment}</span>
      </button>

      <button
        type="button"
        data-slot="phone-dock-ai"
        disabled={readOnly}
        onClick={onOpenAiSheet}
        className={`${itemBase} text-[color:var(--theme)]`}
      >
        <Sparkles size={20} />
        <span className="leading-none">{t.mobileDockAi}</span>
      </button>
    </nav>
  );
}

export type PhoneAiCommandSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  t: Messages;
  onOpenFullAiGenerator: () => void;
  onSynthesizeArticle?: () => void;
};

export function PhoneAiCommandSheet({
  open,
  onOpenChange,
  t,
  onOpenFullAiGenerator,
  onSynthesizeArticle,
}: PhoneAiCommandSheetProps) {
  const [prompt, setPrompt] = useState('');

  const presets = [
    {
      id: 'diagram',
      label: t.mobileAiQuickDiagram,
      action: () => {
        onOpenChange(false);
        onOpenFullAiGenerator();
      },
    },
    {
      id: 'brainstorm',
      label: t.mobileAiQuickBrainstorm,
      action: () => {
        setPrompt(t.mobileAiQuickBrainstorm);
      },
    },
    ...(onSynthesizeArticle
      ? [
          {
            id: 'summarize',
            label: t.mobileAiQuickSummarize,
            action: () => {
              onOpenChange(false);
              onSynthesizeArticle();
            },
          },
        ]
      : []),
  ];

  const handleSubmit = () => {
    onOpenChange(false);
    setPrompt('');
    onOpenFullAiGenerator();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-slot="phone-ai-command-sheet"
        className="z-[110] rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pb-[max(16px,var(--safe-bottom))] pt-3"
        overlayClassName="z-[110]"
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-700" />
        <SheetHeader className="p-0 pb-2 text-left">
          <SheetTitle className="flex items-center gap-2 text-[15px] font-extrabold">
            <Sparkles size={16} className="text-[color:var(--theme)]" />
            <span>{t.mobileAiSheetTitle}</span>
          </SheetTitle>
        </SheetHeader>

        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={preset.action}
              className="min-h-11 rounded-full border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-3.5 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="mt-1 flex flex-col gap-2.5">
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={t.mobileAiSheetPlaceholder}
            rows={3}
            className="w-full resize-none rounded-[12px] border border-[color:var(--line-strong)] bg-[color:var(--surface-subtle)] px-3 py-2.5 text-[16px] leading-snug text-[color:var(--ink)] outline-none focus:border-[color:var(--theme)] focus:ring-2 focus:ring-[rgba(var(--theme-rgb),0.16)]"
          />
          <Button
            type="button"
            onClick={handleSubmit}
            className="h-11 w-full rounded-[12px] bg-[color:var(--theme)] text-sm font-bold text-white hover:bg-[color:var(--theme-dark)]"
          >
            <Send size={15} />
            <span>{t.mobileAiSend}</span>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
