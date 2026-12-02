import { Check, Copy, KeyRound, Plus, ShieldCheck, Trash2, X, Zap } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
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

function resolveMcpEndpointUrl(apiEndpoint?: string): string {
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
        <Zap size={10} className="shrink-0" />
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
      <ShieldCheck size={10} className="shrink-0" />
      {t.tokenBadgeDraftProtected}
    </span>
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
  const [copiedKey, setCopiedKey] = useState<'token' | 'mcp' | null>(null);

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

  const copyText = async (value: string, key: 'token' | 'mcp') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast(t.linkCopied, 'success');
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

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] flex max-h-[min(800px,calc(100vh-40px))] w-[min(680px,calc(100vw-36px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-[color:var(--theme)]" />
                <Dialog.Title className="m-0 text-xl font-black text-slate-950 dark:text-slate-50">
                  {t.apiTokens}
                </Dialog.Title>
              </div>
              <Dialog.Description className="m-0 text-sm text-slate-500 dark:text-slate-400">
                {t.apiTokensSubtitle}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close}>
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>

          {!isSignedIn ? (
            <div className="rounded-lg border border-[color:var(--line)] bg-white/80 p-4 text-sm text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
              {t.authSetupRequired}
            </div>
          ) : (
            <>
              <form onSubmit={(event) => void handleCreateToken(event)} className="grid gap-2.5">
                <div className="flex items-center gap-2">
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={t.tokenNamePlaceholder}
                    disabled={creating}
                  />
                  <Button type="submit" disabled={creating}>
                    <Plus size={14} />
                    {t.createToken}
                  </Button>
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[color:var(--line)] bg-white/75 px-3 py-2 text-left dark:bg-slate-900/65">
                  <input
                    type="checkbox"
                    data-slot="token-allow-direct-write-checkbox"
                    checked={allowDirectWrite}
                    disabled={creating}
                    onChange={(event) => setAllowDirectWrite(event.target.checked)}
                    className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[color:var(--theme)]"
                  />
                  <span className="grid gap-0.5">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {t.tokenAllowDirectWriteLabel}
                    </span>
                    <span className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                      {t.tokenAllowDirectWriteHint}
                    </span>
                  </span>
                </label>
              </form>

              {createdRawToken ? (
                <div className="grid gap-2 rounded-xl border border-amber-500/30 bg-amber-50/85 p-3.5 dark:bg-amber-950/35">
                  <span className="text-xs font-bold text-amber-800 dark:text-amber-300">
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
                      onClick={() => void copyText(createdRawToken, 'token')}
                    >
                      {copiedKey === 'token' ? <Check size={14} /> : <Copy size={14} />}
                      {t.commandLabels.copy}
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-2 rounded-xl border border-[color:var(--line)] bg-white/85 p-3.5 dark:bg-slate-900/75">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="grid gap-0.5">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
                    onClick={() => void copyText(mcpSnippet, 'mcp')}
                  >
                    {copiedKey === 'mcp' ? <Check size={14} /> : <Copy size={14} />}
                    {t.copyMcpConfig}
                  </Button>
                </div>
                <pre className="m-0 overflow-x-auto rounded-lg bg-slate-950/92 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                  {mcpSnippet}
                </pre>
              </div>

              <div className="grid gap-2">
                {loading ? (
                  <p className="m-0 text-xs font-semibold text-slate-500">{t.loading}</p>
                ) : tokens.length === 0 ? (
                  <div className="rounded-xl border border-[color:var(--line)] bg-white/75 p-4 text-center text-sm text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
                    {t.noApiTokens}
                  </div>
                ) : (
                  tokens.map((token) => (
                    <div
                      key={token.tokenId}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[color:var(--line)] bg-white/90 px-3.5 py-2.5 dark:bg-slate-900/80"
                    >
                      <div className="grid min-w-0 gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                            {token.name}
                          </span>
                          <code className="rounded bg-slate-900/5 px-1.5 py-0.5 font-mono text-xs text-slate-600 dark:bg-white/10 dark:text-slate-300">
                            {token.tokenPrefix}…
                          </code>
                          <ApiTokenPolicyBadge allowDirectWrite={token.allowDirectWrite} t={t} />
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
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
                        disabled={revokingId === token.tokenId}
                        onClick={() => void handleRevokeToken(token.tokenId)}
                      >
                        <Trash2 size={13} />
                        {t.revokeToken}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
