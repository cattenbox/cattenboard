import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Messages } from '@/i18n';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { ApiTokenSummary } from '@/types';

export type ApiTokensModalProps = {
  open?: boolean;
  apiEndpoint?: string;
  workspaceId: string;
  t: Messages;
  onOpenChange?: (open: boolean) => void;
  onClose?: () => void;
};

type CreateTokenPayload = {
  token?: string | ApiTokenSummary;
  rawToken?: string;
  plaintextToken?: string;
  apiToken?: ApiTokenSummary;
  summary?: ApiTokenSummary;
} & Partial<ApiTokenSummary>;

export const AGENT_SKILL_INSTALL_PATH = '.claude/skills/cattenbox-whiteboard/SKILL.md';

export function resolveMcpEndpointUrl(apiEndpoint?: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const cleaned = (apiEndpoint?.replace(/\/$/, '') ?? '').replace(/\/api$/i, '');
  if (!cleaned) return `${origin}/mcp`;
  if (/^https?:\/\//i.test(cleaned)) return `${cleaned}/mcp`;
  return `${origin}${cleaned.startsWith('/') ? '' : '/'}${cleaned}/mcp`;
}

export function buildMcpConfigJson(mcpUrl: string, bearerToken: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        cattenbox: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${bearerToken}`,
          },
        },
      },
    },
    null,
    2,
  );
}

export function buildAgentSkillGuide(mcpUrl: string): string {
  return [
    '# Cattenbox Whiteboard Agent Skill Setup',
    '',
    `Install \`skills/cattenbox-whiteboard/SKILL.md\` to \`${AGENT_SKILL_INSTALL_PATH}\` (or add the workflow below to your agent instructions).`,
    '',
    `- MCP Endpoint: ${mcpUrl}`,
    '- Auth Header: Authorization: Bearer cbx_YOUR_API_TOKEN',
    '',
    '## Mandatory AI Harness Loop (Draft -> Layout Check -> PNG Preview -> Visual Diff Merge)',
    '1. Inspect: call `list_boards` / `read_board` first — never overwrite an existing board blind.',
    '2. Isolate: call `create_draft` on existing boards (use `create_diagram_board` only for brand-new boards).',
    '3. Compose: call `update_draft` with 24px/32px grid alignment, >= 48px sibling gaps, >= 80px rank spacing, Frame 44px header clearance + 32px padding, and bound connectors (`startBindingId` / `endBindingId`).',
    '4. Verify (Structural): call `check_board_layout({ boardId, draftId })` and apply suggestions via `update_draft` until `issueCount === 0` (max 3 iterations).',
    '5. Verify (Visual): call `render_board_preview({ boardId, draftId })` to inspect PNG hierarchy, connector crossings, and whitespace.',
    '6. Submit: call `submit_draft({ boardId, draftId, title, summary })` and return the `reviewUrl` (`/boards/:boardId?draft=:draftId`) with a `+N / ~M / -K` summary.',
  ].join('\n');
}

export function buildCreateApiTokenPayload(input: {
  name: string;
  workspaceId: string;
  allowDirectWrite: boolean;
}) {
  return {
    name: input.name.trim() || 'MCP Client',
    workspaceId: input.workspaceId,
    allowDirectWrite: Boolean(input.allowDirectWrite),
  };
}

export function ApiTokenPolicyBadge({
  allowDirectWrite,
  t,
}: {
  allowDirectWrite?: boolean;
  t: Messages;
}) {
  if (allowDirectWrite) {
    return (
      <span
        data-slot="token-policy-badge"
        data-policy="direct-write"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-600/25 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold leading-none text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-200"
      >
        <Zap size={10} className="shrink-0" aria-hidden="true" />
        {t.tokenBadgeDirectWriteSolo}
      </span>
    );
  }
  return (
    <span
      data-slot="token-policy-badge"
      data-policy="draft-protected"
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-600/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold leading-none text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200"
    >
      <ShieldCheck size={10} className="shrink-0" aria-hidden="true" />
      {t.tokenBadgeDraftProtected}
    </span>
  );
}

export type AgentSkillGuideCardProps = {
  mcpUrl: string;
  copied: boolean;
  t: Messages;
  onCopy: () => void;
};

export function AgentSkillGuideCard({
  mcpUrl,
  copied,
  t,
  onCopy,
}: AgentSkillGuideCardProps) {
  const steps = [
    { key: 'draft', label: t.agentSkillStepDraft },
    { key: 'layout', label: t.agentSkillStepLayoutCheck },
    { key: 'preview', label: t.agentSkillStepPngPreview },
    { key: 'merge', label: t.agentSkillStepVisualDiffMerge },
  ] as const;

  return (
    <section
      data-slot="agent-skill-guide"
      aria-labelledby="agent-skill-guide-heading"
      className="grid gap-3 rounded-xl border border-[color:var(--line)] bg-[#FAFAF9]/95 p-3.5 dark:border-white/12 dark:bg-slate-900/80"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex items-center gap-1.5">
            <Sparkles size={14} className="shrink-0 text-[color:var(--theme)]" aria-hidden="true" />
            <h3
              id="agent-skill-guide-heading"
              className="m-0 text-xs font-extrabold tracking-wide text-slate-900 dark:text-slate-50"
            >
              {t.agentSkillGuideTitle}
            </h3>
          </div>
          <p className="m-0 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t.agentSkillGuideSubtitle}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="copy-agent-skill-button"
          aria-label={copied ? t.agentSkillCopied : t.copyAgentSkillGuide}
          onClick={onCopy}
          className="dark:border-[rgba(var(--theme-rgb),0.36)] dark:bg-[rgba(var(--theme-rgb),0.18)] dark:text-slate-100 dark:hover:bg-[rgba(var(--theme-rgb),0.26)] dark:hover:text-white"
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? t.agentSkillCopied : t.copyAgentSkillGuide}
        </Button>
      </div>

      <ol
        data-slot="agent-skill-flow"
        aria-label={t.agentSkillStepFlowLabel}
        className="m-0 flex list-none flex-wrap items-center gap-1.5 p-0"
      >
        {steps.map((step, index) => (
          <Fragment key={step.key}>
            <li
              data-slot="agent-skill-step"
              data-step={step.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(var(--theme-rgb),0.22)] bg-[rgba(var(--theme-rgb),0.08)] px-2.5 py-1 text-[11px] font-bold leading-none text-slate-900 dark:border-[rgba(var(--theme-rgb),0.38)] dark:bg-[rgba(var(--theme-rgb),0.18)] dark:text-slate-100"
            >
              <span
                aria-hidden="true"
                className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[color:var(--theme)] text-[10px] font-extrabold text-white"
              >
                {index + 1}
              </span>
              <span>{step.label}</span>
            </li>
            {index < steps.length - 1 ? (
              <li aria-hidden="true" className="inline-flex items-center text-slate-400 dark:text-slate-500">
                <ArrowRight size={12} />
              </li>
            ) : null}
          </Fragment>
        ))}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--line)] pt-2.5 text-[11px] dark:border-white/10">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-semibold text-slate-600 dark:text-slate-300">
            {t.agentSkillPathLabel}:
          </span>
          <code className="truncate rounded bg-slate-900/6 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-white/10 dark:text-slate-200">
            {AGENT_SKILL_INSTALL_PATH}
          </code>
        </div>
        <span
          className="text-slate-600 dark:text-slate-300"
          data-mcp-endpoint={mcpUrl}
        >
          {t.agentSkillCompatibleClients}
        </span>
      </div>
    </section>
  );
}

export type ApiTokensModalBodyProps = {
  isSignedIn: boolean;
  mcpUrl: string;
  mcpSnippet: string;
  name: string;
  allowDirectWrite: boolean;
  creating: boolean;
  loading: boolean;
  revokingId: string | null;
  tokens: ApiTokenSummary[];
  createdRawToken: string | null;
  copiedKey: 'token' | 'mcp' | 'skill' | null;
  t: Messages;
  onNameChange: (value: string) => void;
  onAllowDirectWriteChange: (value: boolean) => void;
  onCreateSubmit: (event: React.FormEvent) => void;
  onCopyRawToken: () => void;
  onCopyMcpConfig: () => void;
  onCopyAgentSkill: () => void;
  onRevokeToken: (tokenId: string) => void;
};

export function ApiTokensModalBody({
  isSignedIn,
  mcpUrl,
  mcpSnippet,
  name,
  allowDirectWrite,
  creating,
  loading,
  revokingId,
  tokens,
  createdRawToken,
  copiedKey,
  t,
  onNameChange,
  onAllowDirectWriteChange,
  onCreateSubmit,
  onCopyRawToken,
  onCopyMcpConfig,
  onCopyAgentSkill,
  onRevokeToken,
}: ApiTokensModalBodyProps) {
  if (!isSignedIn) {
    return (
      <div className="rounded-lg border border-[color:var(--line)] bg-white/80 p-4 text-sm text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
        {t.authSetupRequired}
      </div>
    );
  }

  return (
    <>
      <form onSubmit={onCreateSubmit} className="grid gap-2.5">
        <div className="flex items-center gap-2">
          <Input
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={t.tokenNamePlaceholder}
            aria-label={t.tokenNamePlaceholder}
            disabled={creating}
          />
          <Button type="submit" disabled={creating}>
            <Plus size={14} aria-hidden="true" />
            {t.createToken}
          </Button>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[color:var(--line)] bg-white/75 px-3 py-2 text-left dark:border-white/12 dark:bg-slate-900/65">
          <input
            type="checkbox"
            data-slot="token-allow-direct-write-checkbox"
            checked={allowDirectWrite}
            disabled={creating}
            onChange={(event) => onAllowDirectWriteChange(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-[color:var(--theme)] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)]"
          />
          <span className="grid gap-0.5">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              {t.tokenAllowDirectWriteLabel}
            </span>
            <span className="text-[11px] leading-snug text-slate-600 dark:text-slate-300">
              {t.tokenAllowDirectWriteHint}
            </span>
          </span>
        </label>
      </form>

      {createdRawToken ? (
        <div className="grid gap-2 rounded-xl border border-amber-500/30 bg-amber-50/85 p-3.5 dark:bg-amber-950/35">
          <span className="text-xs font-bold text-amber-800 dark:text-amber-200">
            {t.tokenCreatedNotice}
          </span>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={createdRawToken}
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              type="button"
              variant="outline"
              onClick={onCopyRawToken}
              className="dark:bg-slate-900 dark:text-slate-100 dark:hover:text-white"
            >
              {copiedKey === 'token' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {t.commandLabels.copy}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-2 rounded-xl border border-[color:var(--line)] bg-white/85 p-3.5 dark:border-white/12 dark:bg-slate-900/75">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-0.5">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              {t.mcpEndpointLabel}
            </span>
            <code className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {mcpUrl}
            </code>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCopyMcpConfig}
            className="dark:border-[rgba(var(--theme-rgb),0.36)] dark:bg-[rgba(var(--theme-rgb),0.18)] dark:text-slate-100 dark:hover:bg-[rgba(var(--theme-rgb),0.26)] dark:hover:text-white"
          >
            {copiedKey === 'mcp' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {t.copyMcpConfig}
          </Button>
        </div>
        <pre className="m-0 overflow-x-auto rounded-lg bg-slate-950/92 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
          {mcpSnippet}
        </pre>
      </div>

      <AgentSkillGuideCard
        mcpUrl={mcpUrl}
        copied={copiedKey === 'skill'}
        t={t}
        onCopy={onCopyAgentSkill}
      />

      <div className="grid gap-2">
        {loading ? (
          <p className="m-0 text-xs font-semibold text-slate-600 dark:text-slate-300">{t.loading}</p>
        ) : tokens.length === 0 ? (
          <div className="rounded-xl border border-[color:var(--line)] bg-white/75 p-4 text-center text-sm text-slate-600 dark:border-white/12 dark:bg-slate-900/60 dark:text-slate-300">
            {t.noApiTokens}
          </div>
        ) : (
          tokens.map((token) => (
            <div
              key={token.tokenId}
              data-slot="api-token-row"
              className="flex items-center justify-between gap-3 rounded-xl border border-[color:var(--line)] bg-white/90 px-3.5 py-2.5 dark:border-white/12 dark:bg-slate-900/80"
            >
              <div className="grid min-w-0 gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                    {token.name}
                  </span>
                  <code className="rounded bg-slate-900/5 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:bg-white/10 dark:text-slate-200">
                    {token.tokenPrefix}…
                  </code>
                  <ApiTokenPolicyBadge allowDirectWrite={token.allowDirectWrite} t={t} />
                </div>
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  {new Date(token.createdAt).toLocaleDateString()}
                  {token.lastUsedAt
                    ? ` · ${t.updated} ${new Date(token.lastUsedAt).toLocaleString()}`
                    : ''}
                </span>
              </div>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                data-testid={`revoke-token-${token.tokenId}`}
                disabled={revokingId === token.tokenId}
                onClick={() => onRevokeToken(token.tokenId)}
              >
                <Trash2 size={13} aria-hidden="true" />
                {t.revokeToken}
              </Button>
            </div>
          ))
        )}
      </div>
    </>
  );
}

export function ApiTokensModal({
  open = true,
  apiEndpoint,
  workspaceId,
  t,
  onOpenChange,
  onClose,
}: ApiTokensModalProps) {
  const { getToken, isSignedIn } = useAppAuth();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const mcpUrl = useMemo(() => resolveMcpEndpointUrl(apiEndpoint), [apiEndpoint]);

  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [allowDirectWrite, setAllowDirectWrite] = useState(false);
  const [createdRawToken, setCreatedRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'token' | 'mcp' | 'skill' | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setCreatedRawToken(null);
      onClose?.();
    }
    onOpenChange?.(nextOpen);
  };

  const loadTokens = useCallback(async () => {
    if (!endpoint || !isSignedIn) return;
    setLoading(true);
    try {
      const jwt = await getToken();
      const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
      const response = await fetch(`${endpoint}/api-tokens${query}`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      if (!response.ok) throw new Error('Failed to load tokens');
      const data = (await response.json()) as { tokens?: ApiTokenSummary[] } | ApiTokenSummary[];
      const list = Array.isArray(data) ? data : (data.tokens ?? []);
      setTokens(list.filter((item) => !item.revokedAt));
    } catch {
      showToast(t.loadFailed, 'error');
    } finally {
      setLoading(false);
    }
  }, [endpoint, getToken, isSignedIn, t.loadFailed, workspaceId]);

  useEffect(() => {
    if (open) {
      void loadTokens();
    }
  }, [open, loadTokens]);

  const handleCreateToken = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!endpoint || !isSignedIn || creating) return;
    const payload = buildCreateApiTokenPayload({
      name,
      workspaceId,
      allowDirectWrite,
    });

    setCreating(true);
    try {
      const jwt = await getToken();
      const response = await fetch(`${endpoint}/api-tokens`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error('Failed to create token');

      const data = (await response.json()) as CreateTokenPayload;
      const raw =
        data.rawToken ??
        data.plaintextToken ??
        (typeof data.token === 'string' ? data.token : undefined) ??
        null;

      if (raw) {
        setCreatedRawToken(raw);
      }

      const summaryCandidate =
        data.apiToken ??
        data.summary ??
        (typeof data.token === 'object' && data.token ? data.token : undefined) ??
        (data.tokenId && data.tokenPrefix
          ? {
              tokenId: data.tokenId,
              workspaceId: data.workspaceId ?? workspaceId,
              name: data.name ?? payload.name,
              tokenPrefix: data.tokenPrefix,
              allowDirectWrite: data.allowDirectWrite ?? payload.allowDirectWrite,
              lastUsedAt: data.lastUsedAt ?? null,
              expiresAt: data.expiresAt ?? null,
              revokedAt: null,
              createdAt: data.createdAt ?? new Date().toISOString(),
            }
          : undefined);

      if (summaryCandidate) {
        setTokens((prev) => [
          {
            ...summaryCandidate,
            allowDirectWrite: summaryCandidate.allowDirectWrite ?? payload.allowDirectWrite,
          },
          ...prev.filter((item) => item.tokenId !== summaryCandidate.tokenId),
        ]);
      } else {
        await loadTokens();
      }
      setName('');
      setAllowDirectWrite(false);
    } catch {
      showToast(t.saveFailed, 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    if (!endpoint || !isSignedIn || revokingId) return;
    setRevokingId(tokenId);
    try {
      const jwt = await getToken();
      const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
      const response = await fetch(`${endpoint}/api-tokens/${encodeURIComponent(tokenId)}${query}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${jwt}` },
      });
      if (!response.ok) throw new Error('Failed to revoke token');
      setTokens((prev) => prev.filter((item) => item.tokenId !== tokenId));
      showToast(t.deleted, 'success');
    } catch {
      showToast(t.saveFailed, 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const copyText = async (value: string, key: 'token' | 'mcp' | 'skill') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast(key === 'skill' ? t.agentSkillCopied : t.linkCopied, 'success');
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      showToast(t.markdownCopyFailed, 'error');
    }
  };

  const mcpSnippet = useMemo(
    () => buildMcpConfigJson(mcpUrl, createdRawToken ?? 'cbx_YOUR_API_TOKEN'),
    [createdRawToken, mcpUrl],
  );

  const agentSkillSnippet = useMemo(() => buildAgentSkillGuide(mcpUrl), [mcpUrl]);

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] flex max-h-[min(820px,calc(100vh-40px))] w-[min(680px,calc(100vw-36px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-[color:var(--theme)]" aria-hidden="true" />
                <Dialog.Title className="m-0 text-xl font-black text-slate-950 dark:text-slate-50">
                  {t.apiTokens}
                </Dialog.Title>
              </div>
              <Dialog.Description className="m-0 text-sm text-slate-600 dark:text-slate-300">
                {t.apiTokensSubtitle}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t.close}
                className="dark:text-slate-300 dark:hover:text-white"
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>

          <span className="sr-only" aria-live="polite">
            {copiedKey === 'skill' ? t.agentSkillCopied : copiedKey ? t.linkCopied : ''}
          </span>

          <ApiTokensModalBody
            isSignedIn={Boolean(isSignedIn)}
            mcpUrl={mcpUrl}
            mcpSnippet={mcpSnippet}
            name={name}
            allowDirectWrite={allowDirectWrite}
            creating={creating}
            loading={loading}
            revokingId={revokingId}
            tokens={tokens}
            createdRawToken={createdRawToken}
            copiedKey={copiedKey}
            t={t}
            onNameChange={setName}
            onAllowDirectWriteChange={setAllowDirectWrite}
            onCreateSubmit={(event) => void handleCreateToken(event)}
            onCopyRawToken={() => {
              if (createdRawToken) void copyText(createdRawToken, 'token');
            }}
            onCopyMcpConfig={() => void copyText(mcpSnippet, 'mcp')}
            onCopyAgentSkill={() => void copyText(agentSkillSnippet, 'skill')}
            onRevokeToken={(tokenId) => void handleRevokeToken(tokenId)}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
