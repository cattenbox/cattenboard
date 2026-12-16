import type { ReactNode } from 'react';
import type { GeneratedDiagram } from '@/diagramGeneration';
import type { Messages } from '@/i18n';
import type { AgentLayout, ArticleSummary, BoardSnapshot, Language } from '@/types';

export type HomeViewMode = 'cards' | 'list';
export type HomeSection = 'recent' | 'mindmaps' | 'slides' | 'generate' | 'boards' | 'articles' | 'agents';
export type GenerationKind = 'article' | 'board';

export type Scope = {
  workspaceId: string;
  projectId: string;
};

export type GeneratedBoardResponse = {
  board?: {
    boardId?: string;
    revision?: number;
    name?: string;
    agent?: string;
    agentId?: string;
    agentLayout?: AgentLayout;
    diagram?: GeneratedDiagram;
    articles?: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>;
  };
};

export type GeneratedArticleResponse = {
  article?: Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>;
};

export type GenerationResult =
  | {
      id: string;
      kind: 'article';
      title: string;
      excerpt: string;
      articleId: string;
      createdAt: string;
    }
  | {
      id: string;
      kind: 'board';
      title: string;
      excerpt: string;
      boardId: string;
      snapshot: BoardSnapshot;
      revision?: number;
      createdAt: string;
    };

export type QuickAction = {
  title: string;
  description: string;
  prompt: string;
  kind: GenerationKind;
  tone: 'cyan' | 'pink' | 'violet' | 'orange' | 'blue' | 'lime' | 'rose' | 'amber';
};

export type BoardHomeProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
  onNewBoard: (scope?: Scope) => void;
  onImport: () => void;
  onOpenAssets: () => void;
  onOpenAgent: (agentId: string, scope: Scope) => void;
  onOpenArticle: (articleId: string) => void;
  /** `revision` is the server revision the snapshot was loaded at, when it came from the server. */
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot, revision?: number) => void;
  onOpenSharedBoard?: (boardId: string, boardOwnerId: string) => void;
  onOpenBilling: () => void;
  onUsageLimitExceeded: () => void;
};

export type ViewToggleSlot = ReactNode;
