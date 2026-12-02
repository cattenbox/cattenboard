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
