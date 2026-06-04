import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bot, Save, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthPanel } from '@/components/AuthPanel';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Textarea } from '@/components/ui/textarea';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  authActionsClassName,
  authPanelShellClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  eyebrowClassName,
  getRailButtonClassName,
  getRailNavClassName,
  gridPageClassName,
  headerActionsClassName,
  mainClassName,
  pageTitleClassName,
  railBrandClassName,
  sidebarClassName,
  sidebarContentClassName,
  statusTextClassName,
  subpageContentClassName,
  subpageHeaderClassName,
} from '@/features/home/components/homeStyles';
import { ResizableSidebarProvider } from '@/features/home/components/ResizableSidebar';
import type { Messages } from '@/i18n';
import type { ToastKind } from '@/lib/notifications';
import type { AgentDocument, Language } from '@/types';

type AgentLibraryProps = {
  agentId?: string;
  authEnabled: boolean;
  apiEndpoint?: string;
  initialProjectId?: string;
  initialWorkspaceId?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onLanguageChange: (language: Language) => void;
  onNotify?: (message: string, kind?: ToastKind) => void;
};

const AUTOSAVE_DELAY_MS = 1400;
const TYPEWRITER_STEP_MS = 12;
const TYPEWRITER_CHARS_PER_STEP = 4;

export const agentEditorLayoutClassName =
  'grid min-h-[calc(100vh-150px)] w-full grid-cols-[minmax(0,860px)_176px] items-start justify-center gap-4 p-0 max-[1100px]:grid-cols-1';

export const agentEditorDocumentClassName =
  'mx-auto w-full rounded-lg border border-slate-200 bg-white p-10 shadow-sm max-[680px]:p-5';

export const agentActionsAsideClassName =
  'sticky top-6 z-20 grid w-44 gap-3 rounded-lg border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur max-[1100px]:static max-[1100px]:order-first max-[1100px]:mx-auto max-[1100px]:w-[min(860px,100%)] max-[1100px]:grid-cols-[auto_auto_minmax(0,1fr)] max-[680px]:grid-cols-1';

export const agentNameTextareaClassName =
  'mb-6 min-h-[72px] w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-3xl font-black leading-[1.08] text-slate-950 shadow-none outline-none focus-visible:ring-0 md:text-5xl max-[680px]:text-3xl';

export const agentPromptTextareaClassName =
  'min-h-[560px] resize-none border-0 bg-transparent p-0 text-base leading-7 text-slate-800 shadow-none outline-none focus-visible:ring-0';

function createAgentId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function resolveAgentEditorScopeForAuth(
  scope: { workspaceId: string; projectId: string },
  auth: { isSignedIn?: boolean; orgId?: string | null },
) {
  if (auth.isSignedIn && auth.orgId && scope.workspaceId !== auth.orgId) {
    return { workspaceId: auth.orgId, projectId: 'default' };
  }

  return scope;
}

function waitForTypewriterFrame() {
  return new Promise((resolve) => window.setTimeout(resolve, TYPEWRITER_STEP_MS));
}

function AgentEditorSkeleton() {
  return (
    <div className="grid gap-6" aria-hidden="true">
      <Skeleton className="h-9 w-1/2 rounded-lg" />
      <div className="grid gap-3">
        <Skeleton className="h-4 w-full rounded-lg" />
        <Skeleton className="h-4 w-5/6 rounded-lg" />
        <Skeleton className="h-4 w-1/3 rounded-lg" />
      </div>
      <div className="grid gap-3">
        <Skeleton className="h-4 w-1/2 rounded-lg" />
        <Skeleton className="h-4 w-full rounded-lg" />
        <Skeleton className="h-4 w-4/5 rounded-lg" />
      </div>
    </div>
  );
}

function AgentEditor({
  agentId,
  apiEndpoint,
  initialProjectId = 'default',
  initialWorkspaceId = 'default',
  onNotify,
  t,
  language,
}: Pick<AgentLibraryProps, 'agentId' | 'apiEndpoint' | 'initialProjectId' | 'initialWorkspaceId' | 'language' | 'onNotify' | 't'>) {
  const { getToken, isSignedIn, orgId } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const nameInputRef = useRef<HTMLTextAreaElement>(null);
  const [currentAgentId, setCurrentAgentId] = useState(agentId || createAgentId());
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [name, setName] = useState<string>(t.untitledAgent);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(Boolean(agentId));
  const [saving, setSaving] = useState(false);
  const [improving, setImproving] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [changeVersion, setChangeVersion] = useState(0);
  const changeVersionRef = useRef(0);
  const lastSavedVersionRef = useRef(0);
  const loadingRef = useRef(Boolean(agentId));
  const getAgentToken = useCallback(
    () => (workspaceId && workspaceId !== 'default' ? getToken({ organizationId: workspaceId, skipCache: true }) : getToken()),
    [getToken, workspaceId],
  );

  const markDirty = useCallback(() => {
    if (loadingRef.current) return;
    changeVersionRef.current += 1;
    setChangeVersion(changeVersionRef.current);
  }, []);

  const markClean = useCallback((version = changeVersionRef.current) => {
    lastSavedVersionRef.current = version;
  }, []);

  const loadAgent = useCallback(async (nextAgentId: string) => {
    if (!endpoint) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setSaveStatus('');
    loadingRef.current = true;
    try {
      const token = await getAgentToken();
      const response = await fetch(`${endpoint}/agents/${encodeURIComponent(nextAgentId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.status === 404) {
        setCurrentAgentId(nextAgentId);
        setWorkspaceId(initialWorkspaceId);
        setProjectId(initialProjectId);
        setName(t.untitledAgent);
        setPrompt('');
        markClean();
        return;
      }
      if (!response.ok) throw new Error('Failed to load agent');

      const data = (await response.json()) as { agent?: AgentDocument };
      if (!data.agent) throw new Error('Missing agent');

      setCurrentAgentId(data.agent.agentId);
      setWorkspaceId(data.agent.workspaceId || initialWorkspaceId);
      setProjectId(data.agent.projectId || initialProjectId);
      setName(data.agent.name || t.untitledAgent);
      setPrompt(data.agent.prompt || '');
      markClean();
      onNotify?.(t.loaded, 'success');
    } catch {
      setCurrentAgentId(nextAgentId);
      setWorkspaceId(initialWorkspaceId);
      setProjectId(initialProjectId);
      setName(t.untitledAgent);
      setPrompt('');
      markClean();
      onNotify?.(t.agentLoadFailed, 'error');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [endpoint, getAgentToken, initialProjectId, initialWorkspaceId, markClean, onNotify, t.agentLoadFailed, t.loaded, t.untitledAgent]);

  const saveAgent = useCallback(async (mode: 'manual' | 'auto' = 'manual') => {
    if (!endpoint) {
      if (mode === 'manual') onNotify?.(t.noDatabase, 'error');
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      if (mode === 'manual') {
        setSaveStatus(t.agentPromptRequired);
        onNotify?.(t.agentPromptRequired, 'warning');
      }
      return;
    }

    const saveVersion = changeVersionRef.current;
    setSaving(true);
    setSaveStatus(mode === 'auto' ? t.autosaving : t.saving);
    try {
      const token = await getAgentToken();
      const response = await fetch(`${endpoint}/agents/${encodeURIComponent(currentAgentId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          agent: {
            name: name.trim() || t.untitledAgent,
            description: makeExcerpt(trimmedPrompt),
            prompt: trimmedPrompt,
            workspaceId,
            projectId,
          },
        }),
      });
      if (!response.ok) throw new Error('Failed to save agent');

      lastSavedVersionRef.current = saveVersion;
      if (changeVersionRef.current === saveVersion) {
        setSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
      }
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      if (mode === 'manual') onNotify?.(t.saved, 'success');
    } catch {
      setSaveStatus(t.agentSaveFailed);
      onNotify?.(t.agentSaveFailed, 'error');
    } finally {
      setSaving(false);
    }
  }, [
    currentAgentId,
    endpoint,
    getAgentToken,
    name,
    onNotify,
    projectId,
    prompt,
    queryClient,
    t.agentPromptRequired,
    t.agentSaveFailed,
    t.autosaved,
    t.autosaving,
    t.noDatabase,
    t.saved,
    t.saving,
    t.untitledAgent,
    workspaceId,
  ]);

  const improveAgent = useCallback(async () => {
    if (!endpoint) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    const trimmedName = name.trim();
    const trimmedPrompt = prompt.trim();
    const hasUsefulName = Boolean(trimmedName && trimmedName !== t.untitledAgent);
    if (!trimmedPrompt && !hasUsefulName) {
      setSaveStatus(t.agentImproveRequired);
      onNotify?.(t.agentImproveRequired, 'warning');
      return;
    }

    setImproving(true);
    setSaveStatus(t.improvingAgent);
    onNotify?.(t.improvingAgent, 'loading');
    try {
      const token = await getAgentToken();
      const response = await fetch(`${endpoint}/agents/optimize-prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: hasUsefulName ? trimmedName : '',
          prompt: trimmedPrompt,
          language,
          stream: true,
        }),
      });
      if (!response.ok) {
        let errMsg = 'Failed to improve agent';
        try {
          const errData = await response.json() as { error?: string };
          if (errData.error === 'security_threat') {
            errMsg = t.potentialSecurityThreat;
          } else if (errData.error) {
            errMsg = errData.error;
          }
        } catch {}
        throw new Error(errMsg);
      }

      const contentType = response.headers.get('content-type') ?? '';
      let nextPrompt = '';
      let nextName = '';

      if (contentType.includes('application/json')) {
        const data = (await response.json()) as { agent?: { name?: unknown; prompt?: unknown } };
        nextPrompt = typeof data.agent?.prompt === 'string' ? data.agent.prompt.trim() : '';
        nextName = typeof data.agent?.name === 'string' ? data.agent.name.trim() : '';
      } else {
        if (!response.body) throw new Error('Missing improved prompt stream');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let generatedPrompt = '';
        let renderedPrompt = '';

        const renderTypewriterText = async (targetText: string) => {
          while (renderedPrompt.length < targetText.length) {
            renderedPrompt = targetText.slice(0, Math.min(targetText.length, renderedPrompt.length + TYPEWRITER_CHARS_PER_STEP));
            setPrompt(renderedPrompt);
            await waitForTypewriterFrame();
          }
        };

        setPrompt('');

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;

          generatedPrompt += chunk;
          await renderTypewriterText(generatedPrompt);
        }

        const remaining = decoder.decode();
        if (remaining) {
          generatedPrompt += remaining;
          await renderTypewriterText(generatedPrompt);
        }

        nextPrompt = generatedPrompt.trim();
      }

      if (!nextPrompt) throw new Error('Missing improved prompt');

      if (nextName) setName(nextName);
      setPrompt(nextPrompt);
      markDirty();
      setSaveStatus(t.agentImproved);
      onNotify?.(t.agentImproved, 'success');
    } catch (err) {
      const failedMessage = err instanceof Error ? err.message : t.agentImproveFailed;
      setSaveStatus(failedMessage);
      onNotify?.(failedMessage, 'error');
    } finally {
      setImproving(false);
    }
  }, [
    endpoint,
    getAgentToken,
    language,
    markDirty,
    name,
    onNotify,
    prompt,
    t.agentImproveFailed,
    t.agentImproveRequired,
    t.agentImproved,
    t.improvingAgent,
    t.noDatabase,
    t.untitledAgent,
  ]);

  useEffect(() => {
    if (agentId) {
      void loadAgent(agentId);
      return;
    }

    loadingRef.current = true;
    setCurrentAgentId(createAgentId());
    setWorkspaceId(initialWorkspaceId);
    setProjectId(initialProjectId);
    setName(t.untitledAgent);
    setPrompt('');
    setSaveStatus('');
    markClean();
    loadingRef.current = false;
    setLoading(false);
  }, [agentId, initialProjectId, initialWorkspaceId, loadAgent, markClean, t.untitledAgent]);

  useEffect(() => {
    const nameInput = nameInputRef.current;
    if (!nameInput || loading) return;

    nameInput.style.height = 'auto';
    nameInput.style.height = `${nameInput.scrollHeight}px`;
  }, [loading, name]);

  useEffect(() => {
    const nextScope = resolveAgentEditorScopeForAuth(
      { workspaceId, projectId },
      { isSignedIn, orgId },
    );

    if (nextScope.workspaceId !== workspaceId) {
      setWorkspaceId(nextScope.workspaceId);
    }
    if (nextScope.projectId !== projectId) {
      setProjectId(nextScope.projectId);
    }
  }, [isSignedIn, orgId, projectId, workspaceId]);

  useEffect(() => {
    if (loading || saving || improving) return undefined;
    if (changeVersion <= lastSavedVersionRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveAgent('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [changeVersion, improving, loading, saveAgent, saving]);

  return (
    <section className={agentEditorLayoutClassName}>
      <div className={agentEditorDocumentClassName} aria-busy={loading}>
        {loading ? (
          <AgentEditorSkeleton />
        ) : (
          <>
            <Textarea
              ref={nameInputRef}
              className={agentNameTextareaClassName}
              value={name}
              rows={1}
              aria-label={t.agentName}
              placeholder={t.untitledAgent}
              onChange={(event) => {
                setName(event.target.value);
                markDirty();
              }}
            />
            <div className="grid gap-3">
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                <Bot size={16} />
                {t.agentPrompt}
              </span>
              <Textarea
                className={agentPromptTextareaClassName}
                value={prompt}
                aria-label={t.agentPrompt}
                placeholder={t.agentPromptPlaceholder}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  markDirty();
                }}
              />
            </div>
          </>
        )}
      </div>

      <aside className={agentActionsAsideClassName} aria-label={t.agentActions}>
        <div className="grid gap-1 max-[1100px]:col-span-3 max-[680px]:col-span-1">
          <span className="text-xs font-black uppercase tracking-[0.16em] text-slate-500">{t.agentActions}</span>
          {saveStatus ? <span className="text-xs font-semibold text-slate-500">{saveStatus}</span> : null}
        </div>
        <Button type="button" className="w-full justify-start" variant="outline" disabled={loading || saving || improving} onClick={() => void improveAgent()}>
          <Sparkles size={16} />
          {improving ? t.improvingAgent : t.improveAgent}
        </Button>
        <Button type="button" className="w-full justify-start" disabled={loading || saving || improving} onClick={() => void saveAgent('manual')}>
          <Save size={16} />
          {loading || saving ? t.loading : t.save}
        </Button>
      </aside>
    </section>
  );
}

export function AgentLibrary(props: AgentLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  if (!authEnabled) {
    return (
      <main className={gridPageClassName}>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <section className={authConfigPanelClassName}>
          <p className={statusTextClassName}>{t.authSetupRequired}</p>
        </section>
      </main>
    );
  }

  return (
    <main className={gridPageClassName}>
      <SignedOut>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <div className={authPanelShellClassName}>
          <AuthPanel t={t} />
        </div>
      </SignedOut>
      <SignedIn>
        <ResizableSidebarProvider
          collapseLabel={t.collapseSidebar}
          expandLabel={t.expandSidebar}
        >
          {({ labelsVisible, toggleButton }) => (
            <>
              <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.agentLibrary}>
                <SidebarContent className={sidebarContentClassName}>
                  <div className={railBrandClassName} aria-hidden="true">
                    <div className={brandMarkClassName} />
                  </div>
                  <SidebarMenu className={`${getRailNavClassName(labelsVisible)} mt-4`} aria-label={t.agentLibrary}>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" className={getRailButtonClassName(labelsVisible)} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                        <ArrowLeft size={16} />
                        <span>{t.backToBoards}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarContent>
                <SidebarFooter className={sidebarContentClassName}>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      {toggleButton}
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarFooter>
              </Sidebar>

              <div className={mainClassName}>
                <header className={subpageHeaderClassName}>
                  <div className={brandClassName}>
                    <div>
                      <span className={eyebrowClassName}>{t.agents}</span>
                      <h1 className={pageTitleClassName}>{t.agentLibrary}</h1>
                      <p className={statusTextClassName}>{t.agentLibrarySubtitle}</p>
                    </div>
                  </div>
                  <div className={headerActionsClassName}>
                    <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                    <ThemeToggle t={t} />
                    <UserButton />
                  </div>
                </header>
                <div className={subpageContentClassName}>
                  <AgentEditor {...props} />
                </div>
              </div>
            </>
          )}
        </ResizableSidebarProvider>
      </SignedIn>
    </main>
  );
}
