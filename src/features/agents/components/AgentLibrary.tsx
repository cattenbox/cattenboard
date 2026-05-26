import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, PanelsTopLeft, Save, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthPanel } from '@/components/AuthPanel';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Textarea } from '@/components/ui/textarea';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  authActionsClassName,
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

function createAgentId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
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
  const { getToken } = useAuth();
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
        }),
      });
      if (!response.ok) throw new Error('Failed to improve agent');

      const data = (await response.json()) as { agent?: { name?: unknown; prompt?: unknown } };
      const nextPrompt = typeof data.agent?.prompt === 'string' ? data.agent.prompt.trim() : '';
      const nextName = typeof data.agent?.name === 'string' ? data.agent.name.trim() : '';
      if (!nextPrompt) throw new Error('Missing improved prompt');

      if (nextName) setName(nextName);
      setPrompt(nextPrompt);
      markDirty();
      setSaveStatus(t.agentImproved);
      onNotify?.(t.agentImproved, 'success');
    } catch {
      setSaveStatus(t.agentImproveFailed);
      onNotify?.(t.agentImproveFailed, 'error');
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
    if (loading || saving || improving) return undefined;
    if (changeVersion <= lastSavedVersionRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveAgent('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [changeVersion, improving, loading, saveAgent, saving]);

  return (
    <section className="grid min-h-[calc(100vh-150px)] w-full items-start justify-center p-0">
      <div className="mx-auto w-[min(920px,calc(100vw-104px))] rounded-lg border border-slate-200 bg-white p-10 shadow-sm max-[680px]:w-full max-[680px]:p-5" aria-busy={loading}>
        {loading ? (
          <AgentEditorSkeleton />
        ) : (
          <>
            <Textarea
              ref={nameInputRef}
              className="mb-5 w-full resize-none border-0 bg-transparent p-0 text-4xl font-black leading-tight text-slate-950 shadow-none outline-none focus-visible:ring-0 max-[680px]:text-3xl"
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
              <span>
                <Bot size={16} />
                {t.agentPrompt}
              </span>
              <div className="grid gap-3">
                <Textarea
                  className="min-h-[460px]"
                  value={prompt}
                  aria-label={t.agentPrompt}
                  placeholder={t.agentPromptPlaceholder}
                  onChange={(event) => {
                    setPrompt(event.target.value);
                    markDirty();
                  }}
                />
                <div className="flex items-center gap-2">
                  {saveStatus ? <span className="m-0 text-sm text-slate-500">{saveStatus}</span> : null}
                  <Button type="button" variant="outline" disabled={loading || saving || improving} onClick={() => void improveAgent()}>
                    <Sparkles size={16} />
                    {improving ? t.improvingAgent : t.improveAgent}
                  </Button>
                  <Button type="button" disabled={loading || saving || improving} onClick={() => void saveAgent('manual')}>
                    <Save size={16} />
                    {loading || saving ? t.loading : t.save}
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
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
        <AuthPanel t={t} />
      </SignedOut>
      <SignedIn>
        <ResizableSidebarProvider
          collapseLabel={t.collapseSidebar}
          expandLabel={t.expandSidebar}
          resizeLabel={t.resizeSidebar}
        >
          {({ labelsVisible, resizeHandle, toggleButton }) => (
            <>
              <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.agentLibrary}>
                <SidebarContent className={sidebarContentClassName}>
                  <div className={railBrandClassName} aria-hidden="true">
                    <div className={brandMarkClassName} />
                  </div>
                  <SidebarMenu className={`${getRailNavClassName(labelsVisible)} mt-4`} aria-label={t.agentLibrary}>
                    <SidebarMenuItem>
                      {toggleButton}
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" className={getRailButtonClassName(labelsVisible)} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                        <PanelsTopLeft size={16} />
                        <span>{t.backToBoards}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarContent>
                {resizeHandle}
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
