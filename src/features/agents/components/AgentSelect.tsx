import { Bot } from 'lucide-react';
import { useMemo } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { AgentSummary } from '@/types';

type AgentSelectProps = {
  agents: AgentSummary[];
  disabled?: boolean;
  emptyLabel: string;
  label: string;
  value: string;
  className?: string;
  onChange: (agentId: string) => void;
  placeholder?: string;
};

export function AgentSelect({
  agents,
  className,
  disabled,
  emptyLabel,
  label,
  value,
  onChange,
  placeholder,
}: AgentSelectProps) {
  const selectedAgent = useMemo(
    () => agents.find((agent) => agent.agentId === value),
    [agents, value],
  );
  const isDisabled = disabled || agents.length === 0;
  const fallbackLabel = agents.length > 0 ? (placeholder || 'Select...') : emptyLabel;
  const fieldClassName =
    'inline-flex h-9 w-[min(340px,44vw)] min-w-[min(260px,100%)] max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 max-[680px]:w-full max-[680px]:min-w-0 max-[680px]:flex-1';

  return (
    <div className={[fieldClassName, className].filter(Boolean).join(' ')}>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold text-slate-700">
        <Bot size={14} />
        {label}
      </span>
      <Select
        value={selectedAgent?.agentId || undefined}
        disabled={isDisabled}
        onValueChange={onChange}
      >
        <SelectTrigger
          className="h-8 min-w-0 flex-1 border-0 bg-transparent px-1 text-xs font-bold text-slate-500 shadow-none hover:bg-transparent focus-visible:ring-0"
          aria-label={label}
        >
          <SelectValue placeholder={fallbackLabel}>
            {selectedAgent?.name || fallbackLabel}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="end"
          className="z-150 w-(--radix-select-trigger-width) min-w-65 max-w-85"
        >
          {agents.map((agent) => (
            <SelectItem
              key={agent.agentId}
              value={agent.agentId}
              className="items-start py-2 pr-8 pl-2 text-left whitespace-normal"
            >
              <div className="grid min-w-0 max-w-full gap-1">
                <strong className="truncate text-sm font-bold text-slate-950">
                  {agent.name}
                </strong>
                {agent.description ? (
                  <small className="line-clamp-2 text-xs leading-5 text-slate-500">
                    {agent.description}
                  </small>
                ) : null}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
