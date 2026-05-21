import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton, useAuth } from '@clerk/clerk-react';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { ArrowLeft, FilePlus2, FolderOpen, RefreshCw, Save, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import type { Messages } from '../i18n';
import type { ArticleDocument, ArticleSummary, BoardSummary, Language } from '../types';

type ArticleLibraryProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
  articleId?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onLanguageChange: (language: Language) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string) => void;
};

const emptyContent: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
    },
  ],
};

function createArticleId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `article-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function ArticleEditor({
  articleId,
  databaseEndpoint,
  language,
  t,
  onOpenBoard,
}: Pick<ArticleLibraryProps, 'articleId' | 'databaseEndpoint' | 'language' | 't' | 'onOpenBoard'>) {
  const { getToken } = useAuth();
  const endpoint = databaseEndpoint?.replace(/\/$/, '');
  const [currentArticleId, setCurrentArticleId] = useState(articleId || createArticleId());
  const [title, setTitle] = useState<string>(t.untitledArticle);
  const [boardId, setBoardId] = useState('');
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({
        openOnClick: false,
      }),
      Placeholder.configure({
        placeholder: t.articlePlaceholder,
      }),
    ],
    content: emptyContent,
    editorProps: {
      attributes: {
        class: 'article-editor-surface',
      },
    },
  });

  const loadBoards = async () => {
    if (!endpoint) return;

    const token = await getToken();
    const response = await fetch(`${endpoint}/boards`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) return;

    const data = (await response.json()) as { boards?: BoardSummary[] };
    setBoards(data.boards ?? []);
  };

  const loadArticle = async (nextArticleId: string) => {
    if (!endpoint || !editor) return;

    setLoading(true);
    setStatus(t.loading);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(nextArticleId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (response.status === 404) {
        setCurrentArticleId(nextArticleId);
        setTitle(t.untitledArticle);
        setBoardId('');
        editor.commands.setContent(emptyContent);
        setStatus('');
        return;
      }
      if (!response.ok) throw new Error('Failed to load article');

      const data = (await response.json()) as { article?: ArticleDocument };
      if (!data.article) throw new Error('Missing article');

      setCurrentArticleId(data.article.articleId);
      setTitle(data.article.title);
      setBoardId(data.article.boardId ?? '');
      editor.commands.setContent(data.article.content as JSONContent);
      setStatus('');
    } catch {
      setStatus(t.articleLoadFailed);
    } finally {
      setLoading(false);
    }
  };

  const saveArticle = async () => {
    if (!endpoint || !editor) {
      setStatus(t.noDatabase);
      return;
    }

    setLoading(true);
    setStatus(t.saving);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          article: {
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
            content: editor.getJSON(),
            html: editor.getHTML(),
            boardId: boardId || undefined,
          },
        }),
      });
      if (!response.ok) throw new Error('Failed to save article');
      setStatus(t.saved);
    } catch {
      setStatus(t.articleSaveFailed);
    } finally {
      setLoading(false);
    }
  };

  const optimizeSelection = async () => {
    if (!endpoint || !editor) {
      setStatus(t.noDatabase);
      return;
    }

    const { from, to, empty } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, '\n').trim();

    if (empty || !selectedText) {
      setStatus(t.noTextSelection);
      return;
    }

    setOptimizing(true);
    setStatus(t.optimizingText);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/optimize-selection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: selectedText,
          language,
        }),
      });
      if (!response.ok) throw new Error('Failed to optimize selected text');

      const data = (await response.json()) as { text?: string };
      if (!data.text) throw new Error('Missing optimized text');

      editor.chain().focus().insertContent(data.text).run();
      setStatus(t.textOptimized);
    } catch {
      setStatus(t.textOptimizeFailed);
    } finally {
      setOptimizing(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, []);

  useEffect(() => {
    if (articleId && editor) {
      void loadArticle(articleId);
    } else if (editor) {
      setCurrentArticleId(createArticleId());
      setTitle(t.untitledArticle);
      setBoardId('');
      editor.commands.setContent(emptyContent);
    }
  }, [articleId, editor]);

  const toolbarDisabled = !editor || loading || optimizing;

  return (
    <section className="article-workspace">
      <div className="article-title-row">
        <input value={title} aria-label={t.articleTitle} onChange={(event) => setTitle(event.target.value)} />
        <button type="button" className="primary-button" disabled={loading} onClick={saveArticle}>
          <Save size={16} />
          {loading ? t.loading : t.save}
        </button>
      </div>

      <div className="article-meta-row">
        <label>
          <span>{t.linkedBoard}</span>
          <select value={boardId} onChange={(event) => setBoardId(event.target.value)}>
            <option value="">{t.noLinkedBoard}</option>
            {boards.map((board) => (
              <option key={board.boardId} value={board.boardId}>
                {board.name}
              </option>
            ))}
          </select>
        </label>
        {boardId ? (
          <button type="button" className="ghost-button" onClick={() => onOpenBoard(boardId)}>
            <FolderOpen size={16} />
            {t.openBoard}
          </button>
        ) : null}
        {status ? <span className="save-status">{status}</span> : null}
      </div>

      <div className="article-toolbar" aria-label={t.articleToolbar}>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleBold().run()}>
          B
        </button>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleItalic().run()}>
          I
        </button>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>
          H2
        </button>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleBulletList().run()}>
          • List
        </button>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
          1. List
        </button>
        <button type="button" disabled={toolbarDisabled} onClick={() => editor?.chain().focus().toggleBlockquote().run()}>
          Quote
        </button>
        <button type="button" className="article-ai-button" disabled={toolbarDisabled} onClick={optimizeSelection}>
          <Sparkles size={14} />
          {optimizing ? t.optimizingText : t.optimizeSelectedText}
        </button>
      </div>

      <EditorContent editor={editor} />
    </section>
  );
}

export function ArticleList({ databaseEndpoint, t, onOpenArticle }: Pick<ArticleLibraryProps, 'databaseEndpoint' | 't' | 'onOpenArticle'>) {
  const { getToken } = useAuth();
  const endpoint = databaseEndpoint?.replace(/\/$/, '');
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const loadArticles = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }

    setLoading(true);
    setStatus(t.loading);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load articles');
      const data = (await response.json()) as { articles?: ArticleSummary[] };
      setArticles(data.articles ?? []);
      setStatus('');
    } catch {
      setStatus(t.articleLoadFailed);
    } finally {
      setLoading(false);
    }
  };

  const deleteArticle = async (articleId: string) => {
    if (!endpoint) return;

    setLoading(true);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(articleId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete article');
      setArticles((current) => current.filter((article) => article.articleId !== articleId));
      setStatus(t.deleted);
    } catch {
      setStatus(t.articleDeleteFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadArticles();
  }, []);

  return (
    <section className="board-home-section article-list-section">
      <div className="board-home-section-header">
        <h2>{t.articles}</h2>
        <div className="board-home-actions">
          <button type="button" className="primary-button" onClick={() => onOpenArticle(createArticleId())}>
            <FilePlus2 size={16} />
            {t.newArticle}
          </button>
          <button type="button" className="ghost-button" disabled={loading} onClick={loadArticles}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
      </div>
      {status ? <p className="board-home-status">{status}</p> : null}
      <div className="article-list">
        {articles.length === 0 && !loading ? <div className="empty-state">{t.noArticles}</div> : null}
        {articles.map((article) => (
          <article key={article.articleId} className="article-card">
            <button type="button" onClick={() => onOpenArticle(article.articleId)}>
              <strong>{article.title}</strong>
              <span>{article.excerpt || t.emptyArticle}</span>
            </button>
            <button type="button" className="icon-button" title={t.deleteArticle} aria-label={t.deleteArticle} disabled={loading} onClick={() => deleteArticle(article.articleId)}>
              <Trash2 size={16} />
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  return (
    <main className="board-home">
      <header className="board-home-header">
        <div className="brand">
          <div className="mark" />
          <div>
            <h1 className="board-home-title">{t.articleLibrary}</h1>
            <p>{t.articleLibrarySubtitle}</p>
          </div>
        </div>
        <div className="board-home-actions">
          <label className="language-select">
            <span>{t.language}</span>
            <select value={language} onChange={(event) => onLanguageChange(event.target.value as Language)}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          <button type="button" className="ghost-button" onClick={onBack}>
            <ArrowLeft size={16} />
            {t.backToBoards}
          </button>
          {authEnabled ? <UserButton /> : null}
        </div>
      </header>

      {!authEnabled ? <section className="board-home-section"><p className="board-home-status">{t.authSetupRequired}</p></section> : null}

      {authEnabled ? (
        <>
          <SignedOut>
            <section className="board-home-section">
              <p className="board-home-status">{t.authSetupRequired}</p>
              <div className="board-home-actions left">
                <SignInButton mode="modal">
                  <button type="button" className="primary-button">
                    {t.signIn}
                  </button>
                </SignInButton>
                <SignUpButton mode="modal">
                  <button type="button" className="ghost-button">
                    {t.signUp}
                  </button>
                </SignUpButton>
              </div>
            </section>
          </SignedOut>
          <SignedIn>
            <div className="article-editor-page">
              <ArticleEditor articleId={props.articleId || createArticleId()} databaseEndpoint={props.databaseEndpoint} language={props.language} t={props.t} onOpenBoard={props.onOpenBoard} />
            </div>
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
