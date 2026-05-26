import {
  ArrowRight,
  Circle,
  FileText,
  Hand,
  ImagePlus,
  MousePointer2,
  PenLine,
  Square,
  StickyNote,
  Type,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { Button } from '@/components/ui/button';
import type { Messages } from '../i18n';
import type { Tool } from '../types';

type ToolbarProps = {
  activeTool: Tool;
  t: Messages;
  onToolChange: (tool: Tool) => void;
  onImageInsert: () => void;
  onArticleInsert: () => void;
};

const tools: Array<{ id: Tool; icon: ComponentType<{ size?: number }> }> = [
  { id: 'select', icon: MousePointer2 },
  { id: 'hand', icon: Hand },
  { id: 'pen', icon: PenLine },
  { id: 'rectangle', icon: Square },
  { id: 'ellipse', icon: Circle },
  { id: 'sticky', icon: StickyNote },
  { id: 'text', icon: Type },
  { id: 'connector', icon: ArrowRight },
];

export function Toolbar({ activeTool, t, onToolChange, onImageInsert, onArticleInsert }: ToolbarProps) {
  return (
    <aside className="fixed left-4 top-[104px] z-50 flex w-[50px] flex-col gap-1.5 rounded-lg border border-[color:var(--line)] bg-white/95 p-2 shadow-sm backdrop-blur-md max-[1050px]:top-[88px]" aria-label={t.drawingTools}>
      {tools.map((tool) => {
        const Icon = tool.icon;
        const label = t.tools[tool.id];

        return (
          <Button
            key={tool.id}
            variant="ghost"
            size="icon"
            className={activeTool === tool.id ? 'grid size-9 place-items-center rounded-lg p-0 text-slate-700 hover:bg-slate-100 active' : 'grid size-9 place-items-center rounded-lg p-0 text-slate-700 hover:bg-slate-100'}
            type="button"
            draggable={tool.id !== 'select' && tool.id !== 'hand'}
            title={label}
            aria-label={label}
            onClick={() => onToolChange(tool.id)}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'copy';
              event.dataTransfer.setData('application/x-whiteboard-tool', tool.id);
            }}
          >
            <Icon size={19} />
          </Button>
        );
      })}
      <Button className="grid size-9 place-items-center rounded-lg p-0 text-slate-700 hover:bg-slate-100" variant="ghost" size="icon" type="button" title={t.insertImage} aria-label={t.insertImage} onClick={onImageInsert}>
        <ImagePlus size={19} />
      </Button>
      <Button className="grid size-9 place-items-center rounded-lg p-0 text-slate-700 hover:bg-slate-100" variant="ghost" size="icon" type="button" title={t.insertArticle} aria-label={t.insertArticle} onClick={onArticleInsert}>
        <FileText size={19} />
      </Button>
    </aside>
  );
}
