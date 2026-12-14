import type { JSONContent } from '@tiptap/core';
import type { ArticleCollaborationHandle } from '@/features/collaboration';
import type { Messages } from '@/i18n';
import type { ToastKind } from '@/lib/notifications';
import type { Language } from '@/types';

export type ArticleLibraryProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  articleId?: string;
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onNotify?: (message: string, kind?: ToastKind) => void;
  onLanguageChange: (language: Language) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string) => void;
  onUsageLimitExceeded: () => void;
};

export type ArticleEditorExtraProps = {
  compactMode?: boolean;
  phoneCompactHeader?: {
    articleId: string;
    options: readonly { articleId: string; title: string }[];
    onSelectArticle: (articleId: string) => void;
    onCreateArticle?: () => void;
    onOpenFullPage?: () => void;
  };
  phoneStandaloneHeader?: {
    onBack: () => void;
    onCreateArticle: () => void;
  };
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  initialDraft?: { title: string; content: JSONContent } | null;
  pendingAppendBlocks?: { id: string; blocks: JSONContent[] } | null;
  onConsumedAppendBlocks?: (id: string) => void;
  onSendSelectionToCanvas?: (blocks: JSONContent[], plainText: string) => void;
  onConvertSelectionToDiagram?: (plainText: string) => void;
  onArticleMetaChange?: (meta: { articleId: string; title: string; excerpt: string }) => void;
  collabHandle?: ArticleCollaborationHandle | null;
  collabReadOnly?: boolean;
  collabUser?: { name: string; color: string };
};

export type ArticleEditorProps = Pick<ArticleLibraryProps,
  'articleId' | 'authEnabled' | 'apiEndpoint' | 'language' | 'onNotify' |
  't' | 'onOpenBoard' | 'onUsageLimitExceeded'
> & ArticleEditorExtraProps;
