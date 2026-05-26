import { Bot } from 'lucide-react';
import {
  agentPreviewClassName,
  articlePreviewClassName,
  boardPreviewClassName,
} from './homeStyles';

export function BoardPreviewPlaceholder() {
  return (
    <div className={`${boardPreviewClassName} relative`} aria-hidden="true">
      <div className="absolute inset-4 rounded-lg border border-[rgba(var(--theme-rgb),0.16)] bg-white/75 shadow-sm" />
      <span className="absolute left-7 top-8 h-3 w-20 rounded-full bg-[rgba(var(--theme-rgb),0.24)]" />
      <span className="absolute left-7 top-14 h-2 w-[64%] rounded-full bg-slate-300/80" />
      <span className="absolute left-7 top-[72px] h-2 w-[48%] rounded-full bg-slate-300/80" />
    </div>
  );
}

export function ArticlePreviewPlaceholder() {
  return (
    <div className={articlePreviewClassName} aria-hidden="true">
      <div className="absolute inset-3 rounded-lg border border-orange-100 bg-white/75 shadow-sm" />
      <div className="absolute left-7 top-7 size-9 rounded-lg border border-orange-100 bg-orange-100 shadow-[42px_0_0_-10px_rgba(124,58,237,0.16),0_48px_0_-15px_rgba(15,23,42,0.18)]" />
      <span className="absolute left-7 top-[82px] h-2 w-[68%] rounded-full bg-slate-300/80" />
      <span className="absolute left-7 top-[98px] h-2 w-[54%] rounded-full bg-slate-300/80" />
      <span className="absolute left-7 top-[114px] h-2 w-[78%] rounded-full bg-slate-300/80" />
      <span className="absolute left-7 top-[130px] h-2 w-[42%] rounded-full bg-slate-300/80" />
    </div>
  );
}

export function AgentPreviewPlaceholder() {
  return (
    <div className={agentPreviewClassName} aria-hidden="true">
      <Bot size={34} />
      <span className="h-2 w-20 rounded-full bg-[rgba(var(--theme-rgb),0.22)]" />
      <span className="h-2 w-28 rounded-full bg-slate-300/80" />
    </div>
  );
}
