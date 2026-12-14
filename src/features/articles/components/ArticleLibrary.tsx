import { useState } from 'react';
import { useProjectList } from '@/features/home/useProjectList';
import { LoadMore } from '@/features/home/components/LoadMore';
import { SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { readDevE2EAuthBridge } from '@/lib/appAuth';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { ArrowLeft, FilePlus2, FileText } from 'lucide-react';
import { useAppContext } from '@/AppContext';
import { AuthPanel } from '@/components/AuthPanel';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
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
import { createArticleId } from '../articleContent';
import type { ArticleLibraryProps } from '../types';
import { ArticleEditor } from './ArticleEditor';

export { ArticleEditor } from './ArticleEditor';
export { ArticleList } from './ArticleList';

function WorkspaceArticlesSwitcher({
  apiEndpoint,
  activeArticleId,
  labelsVisible,
  onOpenArticle,
  t,
}: {
  apiEndpoint?: string;
  activeArticleId?: string;
  labelsVisible: boolean;
  onOpenArticle: (articleId: string) => void;
  t: ArticleLibraryProps['t'];
}) {
  const { workspaceId, projectId } = useAppContext();
  const { items: list, query } = useProjectList('articles', { apiEndpoint, workspaceId, projectId, enabled: labelsVisible });

  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          className={getRailButtonClassName(labelsVisible)}
          title={t.newArticle}
          aria-label={t.newArticle}
          onClick={() => onOpenArticle(createArticleId())}
        >
          <FilePlus2 size={16} />
          <span>{t.newArticle}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>

      {labelsVisible && list.length > 0 ? (
        <div className="mt-3 border-t border-slate-200/70 pt-2 dark:border-slate-800">
          <div className="px-2.5 pb-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
            {t.articles}
          </div>
          <div className="grid max-h-[52vh] gap-0.5 overflow-y-auto pr-0.5">
            {list.map((item) => {
              const active = item.articleId === activeArticleId;
              return (
                <button
                  key={item.articleId}
                  type="button"
                  onClick={() => onOpenArticle(item.articleId)}
                  title={item.title || t.untitledArticle}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[rgba(var(--theme-rgb),0.12)] font-bold text-[color:var(--theme)]'
                      : 'font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <FileText size={13} className="shrink-0 opacity-75" />
                  <span className="truncate">{item.title || t.untitledArticle}</span>
                </button>
              );
            })}
            <LoadMore query={query} t={t} />
          </div>
        </div>
      ) : null}
    </>
  );
}

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;
  const devBridge = readDevE2EAuthBridge();
  const viewport = useWorkspaceViewport();
  const { workspaceId } = useAppContext();
  const [newArticleId] = useState(createArticleId);
  const resolvedArticleId = props.articleId || newArticleId;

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

  const phoneStandaloneContent = (
    <div
      data-slot="phone-standalone-article-shell"
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[color:var(--surface)]"
    >
      <div
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        style={{
          scrollPaddingBottom: 'calc(var(--keyboard-inset, 0px) + var(--kb-accessory-h, 44px) + 28px)',
        }}
      >
        <ArticleEditor
          key={JSON.stringify([workspaceId, props.boardOwnerId, props.boardId, resolvedArticleId])}
          compactMode
          phoneStandaloneHeader={{
            onBack,
            onCreateArticle: () => props.onOpenArticle(createArticleId()),
          }}
          articleId={resolvedArticleId}
          boardId={props.boardId}
          boardOwnerId={props.boardOwnerId}
          shareToken={props.shareToken}
          authEnabled={props.authEnabled}
          apiEndpoint={props.apiEndpoint}
          language={props.language}
          onNotify={props.onNotify}
          t={props.t}
          onOpenBoard={props.onOpenBoard}
          onUsageLimitExceeded={props.onUsageLimitExceeded}
        />
      </div>
    </div>
  );

  const signedInContent = viewport.isPhone ? (
    phoneStandaloneContent
  ) : (
    <ResizableSidebarProvider
      collapseLabel={t.collapseSidebar}
      expandLabel={t.expandSidebar}
    >
      {({ labelsVisible, toggleButton }) => (
        <>
          <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.articleLibrary}>
            <SidebarContent className={sidebarContentClassName}>
              <div className={railBrandClassName} aria-hidden="true">
                <div className={brandMarkClassName} />
              </div>
              <SidebarMenu className={`${getRailNavClassName(labelsVisible)} mt-4`} aria-label={t.articleLibrary}>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" className={getRailButtonClassName(labelsVisible)} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                    <ArrowLeft size={16} />
                    <span>{t.backToBoards}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <WorkspaceArticlesSwitcher
                  apiEndpoint={props.apiEndpoint}
                  activeArticleId={resolvedArticleId}
                  labelsVisible={labelsVisible}
                  onOpenArticle={props.onOpenArticle}
                  t={t}
                />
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
                  <span className={eyebrowClassName}>{t.articles}</span>
                  <h1 className={pageTitleClassName}>{t.articleLibrary}</h1>
                  <p className={statusTextClassName}>{t.articleLibrarySubtitle}</p>
                </div>
              </div>
              <div className={headerActionsClassName}>
                <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                <ThemeToggle t={t} />
                {devBridge ? (
                  <span
                    aria-hidden="true"
                    className="grid size-7 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white"
                  >
                    {(devBridge.displayName || 'U').slice(0, 1).toUpperCase()}
                  </span>
                ) : (
                  <UserButton />
                )}
              </div>
            </header>
            <div className={subpageContentClassName}>
              <ArticleEditor
                key={JSON.stringify([workspaceId, props.boardOwnerId, props.boardId, resolvedArticleId])}
                articleId={resolvedArticleId}
                boardId={props.boardId}
                boardOwnerId={props.boardOwnerId}
                shareToken={props.shareToken}
                authEnabled={props.authEnabled}
                apiEndpoint={props.apiEndpoint}
                language={props.language}
                onNotify={props.onNotify}
                t={props.t}
                onOpenBoard={props.onOpenBoard}
                onUsageLimitExceeded={props.onUsageLimitExceeded}
              />
            </div>
          </div>
        </>
      )}
    </ResizableSidebarProvider>
  );

  if (devBridge) {
    return (
      <main className={gridPageClassName}>
        {devBridge.isSignedIn ? (
          signedInContent
        ) : (
          <section className={authConfigPanelClassName}>
            <p className={statusTextClassName}>{t.authSetupRequired}</p>
          </section>
        )}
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
      <SignedIn>{signedInContent}</SignedIn>
    </main>
  );
}
