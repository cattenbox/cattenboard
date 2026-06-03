import { Bot, FileCode2 } from 'lucide-react';
import {
  agentPreviewClassName,
  articlePreviewClassName,
  boardPreviewClassName,
} from './homeStyles';

export function BoardPreviewPlaceholder() {
  return (
    <div className={`${boardPreviewClassName} relative overflow-hidden group/preview`} aria-hidden="true">
      <div className="absolute inset-0 bg-gradient-to-tr from-[rgba(var(--theme-rgb),0.03)] to-[rgba(var(--theme-rgb),0.12)] opacity-60 group-hover/preview:opacity-100 transition-opacity duration-300" />
      
      {/* Abstract diagram network */}
      <svg className="absolute inset-0 size-full stroke-slate-200/80 dark:stroke-slate-800/80" fill="none" strokeWidth="1.5">
        <path d="M 40,65 L 110,65 M 110,65 L 180,45 M 110,65 L 180,95 M 180,45 L 245,45 M 180,95 L 245,115" />
        <circle cx="40" cy="65" r="4.5" className="fill-[color:var(--theme)] stroke-white dark:stroke-slate-900 stroke-2" />
        <circle cx="110" cy="65" r="5" className="fill-slate-350 dark:fill-slate-600 stroke-white dark:stroke-slate-900 stroke-2" />
        <circle cx="180" cy="45" r="5" className="fill-[color:var(--theme)] stroke-white dark:stroke-slate-900 stroke-2" />
        <circle cx="180" cy="95" r="5" className="fill-slate-350 dark:fill-slate-600 stroke-white dark:stroke-slate-900 stroke-2" />
        <circle cx="245" cy="45" r="4.5" className="fill-slate-350 dark:fill-slate-600 stroke-white dark:stroke-slate-900 stroke-2" />
        <circle cx="245" cy="115" r="4.5" className="fill-[color:var(--theme)] stroke-white dark:stroke-slate-900 stroke-2" />
      </svg>
      
      {/* Floating mini inspector mockup */}
      <div className="absolute right-4 bottom-4 w-28 rounded-lg border border-[rgba(var(--theme-rgb),0.12)] bg-white/90 dark:bg-slate-900/90 p-2 shadow-sm dark:border-slate-800 transition-transform group-hover/preview:-translate-y-0.5 duration-300">
        <div className="h-1.5 w-12 rounded-full bg-[color:var(--theme)]/60 mb-1.5" />
        <div className="h-1 w-16 rounded-full bg-slate-300/70 dark:bg-slate-700 mb-1" />
        <div className="h-1 w-8 rounded-full bg-slate-300/70 dark:bg-slate-700" />
      </div>
    </div>
  );
}

export function ArticlePreviewPlaceholder() {
  return (
    <div className={`${articlePreviewClassName} relative overflow-hidden group/preview`} aria-hidden="true">
      <div className="absolute inset-0 bg-gradient-to-tr from-amber-500/3 to-amber-500/10 opacity-60 group-hover/preview:opacity-100 transition-opacity duration-300" />
      
      {/* Modern article layout mockup */}
      <div className="absolute left-5 top-5 right-5 bottom-5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="size-6 rounded-md bg-orange-100 dark:bg-orange-950/40 flex items-center justify-center text-orange-600 dark:text-orange-400">
            <FileCode2 size={13} />
          </div>
          <div className="h-2.5 w-20 rounded-full bg-orange-500/25" />
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800/80 mt-1" />
        <div className="h-1.5 w-[85%] rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-1.5 w-[92%] rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-1.5 w-[55%] rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
      </div>
    </div>
  );
}

export function AgentPreviewPlaceholder() {
  return (
    <div className={`${agentPreviewClassName} relative overflow-hidden group/preview`} aria-hidden="true">
      <div className="absolute inset-0 bg-gradient-to-tr from-cyan-500/3 to-cyan-500/10 opacity-60 group-hover/preview:opacity-100 transition-opacity duration-300" />
      
      {/* Modern agent mockup */}
      <div className="flex flex-col items-center gap-2.5">
        <div className="size-10 rounded-full bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-100 dark:border-cyan-900/50 flex items-center justify-center text-cyan-600 dark:text-cyan-400 shadow-sm transition-transform group-hover/preview:scale-106 duration-300">
          <Bot size={18} className="animate-pulse" />
        </div>
        <span className="h-2 w-16 rounded-full bg-cyan-500/20" />
        <span className="h-1.5 w-24 rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
      </div>
    </div>
  );
}
