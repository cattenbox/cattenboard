import type { Messages } from '@/i18n';
import type { Language } from '@/types';

export type ArticleLibraryProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  articleId?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onNotify?: (message: string) => void;
  onLanguageChange: (language: Language) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string) => void;
};
