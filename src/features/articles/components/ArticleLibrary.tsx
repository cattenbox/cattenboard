import { SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { ArrowLeft } from 'lucide-react';
import { AuthPanel } from '@/components/AuthPanel';
import { Button } from '@/components/ui/button';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import { createArticleId } from '../articleContent';
import type { ArticleLibraryProps } from '../types';
import { ArticleEditor } from './ArticleEditor';

export { ArticleEditor } from './ArticleEditor';
export { ArticleList } from './ArticleList';

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  return (
    <main className="board-home">
      <header className="board-home-header">
        <div className="board-home-left">
          <Button type="button" variant="ghost" className="nav-button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
            <ArrowLeft size={16} />
            <span>{t.backToBoards}</span>
          </Button>
          <div className="brand">
            <div className="mark" />
            <div>
              <h1 className="board-home-title">{t.articleLibrary}</h1>
              <p>{t.articleLibrarySubtitle}</p>
            </div>
          </div>
        </div>
        <div className="board-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
          {authEnabled ? <UserButton /> : null}
        </div>
      </header>

      {!authEnabled ? <section className="board-home-section"><p className="board-home-status">{t.authSetupRequired}</p></section> : null}

      {authEnabled ? (
        <>
          <SignedOut>
            <AuthPanel t={t} />
          </SignedOut>
          <SignedIn>
            <div className="article-editor-page">
              <ArticleEditor
                articleId={props.articleId || createArticleId()}
                authEnabled={props.authEnabled}
                apiEndpoint={props.apiEndpoint}
                language={props.language}
                onNotify={props.onNotify}
                t={props.t}
                onOpenBoard={props.onOpenBoard}
              />
            </div>
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
