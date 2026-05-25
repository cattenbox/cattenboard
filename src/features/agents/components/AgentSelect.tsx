import { Bot } from 'lucide-react';
import { useMemo } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { AgentSummary } from '@/types';

type AgentSelectProps = {
  agents: AgentSummary[];
  disabled?: boolean;
  emptyLabel: string;
  label: string;
  value: string;
  className?: string;
  onChange: (agentId: string) => void;
};

export function AgentSelect({ agents, className, disabled, emptyLabel, label, value, onChange }: AgentSelectProps) {
  const selectedAgent = useMemo(() => agents.find((agent) => agent.agentId === value), [agents, value]);
  const isDisabled = disabled || agents.length === 0;

  return (
    <div className={['agent-select-field', className].filter(Boolean).join(' ')}>
      <span className="agent-select-label">
        <Bot size={14} />
        {label}
      </span>
      <Select value={selectedAgent?.agentId} disabled={isDisabled} onValueChange={onChange}>
        <SelectTrigger className="agent-select-trigger" aria-label={label}>
          <SelectValue placeholder={emptyLabel}>{selectedAgent?.name || emptyLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent className="agent-select-menu">
          {agents.map((agent) => (
            <SelectItem key={agent.agentId} value={agent.agentId}>
              <span>
                <strong>{agent.name}</strong>
                {agent.description ? <small>{agent.description}</small> : null}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
