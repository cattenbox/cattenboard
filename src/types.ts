export type Tool =
  | 'select'
  | 'hand'
  | 'pen'
  | 'rectangle'
  | 'ellipse'
  | 'sticky'
  | 'text'
  | 'connector';

export type Point = {
  x: number;
  y: number;
};

export type BoardShape =
  | {
      id: string;
      type: 'pen';
      points: number[];
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'rectangle' | 'ellipse';
      x: number;
      y: number;
      width: number;
      height: number;
      fill: string;
      stroke: string;
      strokeWidth: number;
      opacity: number;
    }
  | {
      id: string;
      type: 'sticky';
      x: number;
      y: number;
      width: number;
      height: number;
      fill: string;
      text: string;
    }
  | {
      id: string;
      type: 'text';
      x: number;
      y: number;
      text: string;
      fill: string;
      fontSize: number;
    }
  | {
      id: string;
      type: 'connector';
      points: number[];
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'image';
      x: number;
      y: number;
      width: number;
      height: number;
      src: string;
      name: string;
      opacity: number;
    }
  | {
      id: string;
      type: 'article';
      x: number;
      y: number;
      width: number;
      height: number;
      articleId: string;
      title: string;
      excerpt: string;
    };

export type BoardStyle = {
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  fontSize: number;
};

export type Language = 'en' | 'zh';

export type BoardSnapshot = {
  version: 1;
  boardId: string;
  name: string;
  savedAt: string;
  language: Language;
  shapes: BoardShape[];
  viewport: {
    scale: number;
    position: Point;
  };
};

export type BoardSummary = {
  boardId: string;
  name: string;
  referencedArticleIds?: string[];
  updatedAt: string;
  createdAt: string;
};

export type AssetKind = 'image' | 'video';

export type AssetItem = {
  assetId: string;
  kind: AssetKind;
  name: string;
  mimeType: string;
  dataUrl: string;
  prompt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ArticleSummary = {
  articleId: string;
  title: string;
  excerpt: string;
  boardId?: string | null;
  embeddedBoardIds?: string[];
  createdAt: string;
  updatedAt: string;
};

export type ArticleDocument = ArticleSummary & {
  content: unknown;
  html: string;
};
