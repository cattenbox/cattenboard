import { Bot, Check, ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentSummary } from '../types';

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
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedAgent = useMemo(() => agents.find((agent) => agent.agentId === value), [agents, value]);
  const isDisabled = disabled || agents.length === 0;

  useEffect(() => {
    if (!open) return undefined;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={['agent-select-field', open ? 'open' : '', className].filter(Boolean).join(' ')}>
      <span className="agent-select-label">
        <Bot size={14} />
        {label}
      </span>
      <button type="button" className="agent-select-trigger" disabled={isDisabled} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <span>{selectedAgent?.name || emptyLabel}</span>
        <ChevronDown size={15} />
      </button>
      {open ? (
        <div className="agent-select-menu" role="listbox" aria-label={label}>
          {agents.map((agent) => (
            <button
              key={agent.agentId}
              type="button"
              role="option"
              aria-selected={agent.agentId === value}
              className={agent.agentId === value ? 'selected' : ''}
              onClick={() => {
                onChange(agent.agentId);
                setOpen(false);
              }}
            >
              <span>
                <strong>{agent.name}</strong>
                {agent.description ? <small>{agent.description}</small> : null}
              </span>
              {agent.agentId === value ? <Check size={15} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
