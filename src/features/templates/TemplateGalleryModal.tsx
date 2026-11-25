import { FileText, Frame, LayoutTemplate, Sparkles, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { Language } from '@/types';
import {
  getBoardTemplates,
  type BoardTemplate,
  type TemplateCategory,
} from './templateCatalog';

export type TemplateGalleryModalProps = {
  open?: boolean;
  language: Language;
  t: Messages;
  onOpenChange?: (open: boolean) => void;
  onClose?: () => void;
  onSelectTemplate: (template: BoardTemplate) => void;
};

const CATEGORY_LABELS: Record<Language, Record<'all' | TemplateCategory, string>> = {
  en: {
    all: 'All',
    product: 'Product',
    research: 'Research',
    engineering: 'Engineering',
    education: 'Study',
    brainstorm: 'Brainstorm',
    lifestyle: 'Travel',
  },
  zh: {
    all: '全部',
    product: '产品规划',
    research: '学术研究',
    engineering: '工程架构',
    education: '学习笔记',
    brainstorm: '头脑风暴',
    lifestyle: '旅行生活',
  },
};

const CATEGORIES: Array<'all' | TemplateCategory> = [
  'all',
  'product',
  'research',
  'engineering',
  'education',
  'brainstorm',
  'lifestyle',
];

export function TemplateGalleryModal({
  open = true,
  language,
  t,
  onOpenChange,
  onClose,
  onSelectTemplate,
}: TemplateGalleryModalProps) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | TemplateCategory>('all');
  const templates = useMemo(() => getBoardTemplates(language), [language]);
  const labels = CATEGORY_LABELS[language];

  const filteredTemplates = useMemo(
    () =>
      selectedCategory === 'all'
        ? templates
        : templates.filter((item) => item.category === selectedCategory),
    [selectedCategory, templates],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange?.(nextOpen);
    if (!nextOpen) onClose?.();
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] flex max-h-[min(820px,calc(100vh-40px))] w-[min(920px,calc(100vw-36px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-hidden rounded-xl glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <LayoutTemplate size={18} className="text-[color:var(--theme)]" />
                <Dialog.Title className="m-0 text-xl font-black text-slate-950 dark:text-slate-50">
                  {t.templateGalleryTitle}
                </Dialog.Title>
              </div>
              <Dialog.Description className="m-0 text-sm text-slate-500 dark:text-slate-400">
                {t.templateGallerySubtitle}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close}>
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t.templates}>
            {CATEGORIES.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(category)}
                  className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-all ${
                    active
                      ? 'bg-[color:var(--theme)] text-white shadow-[0_6px_16px_rgba(var(--theme-rgb),0.22)]'
                      : 'bg-slate-900/5 text-slate-600 hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-slate-950 dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {labels[category]}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3.5 overflow-y-auto pr-1 max-[720px]:grid-cols-1">
            {filteredTemplates.map((template) => {
              const frameCount = template.shapes.filter((s) => s.type === 'frame').length;
              const nodeCount = template.shapes.filter(
                (s) => s.type !== 'frame' && s.type !== 'connector',
              ).length;

              return (
                <article
                  key={template.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[color:var(--line)] bg-white/92 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[rgba(var(--theme-rgb),0.36)] dark:bg-slate-900/85"
                >
                  <div className="grid gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-[rgba(var(--theme-rgb),0.10)] px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-[color:var(--theme)]">
                        {labels[template.category]}
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-900/5 px-1.5 py-0.5 dark:bg-white/10">
                          <Frame size={11} />
                          {frameCount} {t.shapeLabels.frame}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-900/5 px-1.5 py-0.5 dark:bg-white/10">
                          <Sparkles size={11} />
                          {nodeCount} {t.objects}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-900/5 px-1.5 py-0.5 dark:bg-white/10">
                          <FileText size={11} />1 {t.searchArticle}
                        </span>
                      </div>
                    </div>

                    <div>
                      <h3 className="m-0 text-base font-extrabold leading-snug text-slate-950 dark:text-slate-50">
                        {template.title}
                      </h3>
                      <p className="m-0 mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                        {template.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[color:var(--line)] pt-3">
                    <span className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {template.pairedArticle.title}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        onSelectTemplate(template);
                        handleOpenChange(false);
                      }}
                    >
                      {t.useTemplate}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
