export type Tool =
  | 'select'
  | 'marquee'
  | 'hand'
  | 'frame'
  | 'pen'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'sticky'
  | 'text'
  | 'connector'
  /** A plain line: a connector without arrowheads that does not attach to shapes. */
  | 'line'
  | 'eraser';

export type ThemeColor = 'purple' | 'cyan' | 'emerald' | 'rose' | 'amber' | 'slate';

export type Point = {
  x: number;
  y: number;
};

export type ConnectorSide = 'top' | 'bottom' | 'left' | 'right';
export type ConnectorAnchor = {
  /** Position in the bound shape's own (unrotated) bounding box, normalised to 0–1. */
  x: number;
  y: number;
};
export type ConnectorRouting = 'straight' | 'curve' | 'elbow';
export type LineStyle = 'solid' | 'dashed' | 'dotted';
export type ConnectorArrowHead = 'none' | 'end' | 'both';
export type TextHorizontalAlign = 'left' | 'center' | 'right';
export type TextVerticalAlign = 'top' | 'middle' | 'bottom';

/** Fields every shape can carry, whatever its type. */
type ShapeMeta = {
  /** Local mind map within the board. The root points to itself via topicRoot. */
  topicRoot?: string;
  topicParent?: string;
  topicIndex?: number;
  /** Linked text retains its last visible value if the source disappears. */
  sourceId?: string;
  /** Presentation order is independent of frame.order (document order). Zero excludes a frame. */
  pageRank?: number;
  /** Generated text box within a frame. 0 is the heading, 1..3 are bullets. */
  pageSlot?: number;
  /** Locked shapes cannot be selected by click or marquee, moved or edited. */
  locked?: boolean;
  /** Shapes sharing a group id are selected and moved together. */
  groupId?: string;
  /** Parent frame container id; shapes inside a frame move with it. */
  frameId?: string;
  /**
   * Clockwise rotation in degrees around the shape's own origin (its x/y),
   * as Konva applies it. Not used by pen strokes and connectors.
   */
  rotation?: number;
};

export type BoardShape = ShapeMeta & (
  | {
      id: string;
      type: 'pen';
      points: number[];
      stroke: string;
      strokeWidth: number;
      opacity?: number;
    }
  | {
      id: string;
      type: 'rectangle' | 'ellipse' | 'diamond';
      x: number;
      y: number;
      width: number;
      height: number;
      /** A colour, or 'transparent' for outline-only shapes. */
      fill: string;
      stroke: string;
      strokeWidth: number;
      opacity: number;
      /** Outline style; solid when absent. */
      strokeStyle?: LineStyle;
      /** Rectangles have rounded corners unless this is set. */
      sharpCorners?: boolean;
      text?: string;
      textColor?: string;
      fontFamily?: string;
      fontSize?: number;
      textAlign?: TextHorizontalAlign;
      verticalAlign?: TextVerticalAlign;
    }
  | {
      id: string;
      type: 'sticky';
      x: number;
      y: number;
      width: number;
      height: number;
      fill: string;
      opacity?: number;
      text: string;
      textColor?: string;
      fontFamily?: string;
      fontSize?: number;
      textAlign?: TextHorizontalAlign;
      verticalAlign?: TextVerticalAlign;
    }
  | {
      id: string;
      type: 'text';
      x: number;
      y: number;
      text: string;
      fill: string;
      opacity?: number;
      textColor?: string;
      fontSize: number;
      fontFamily?: string;
      textAlign?: TextHorizontalAlign;
      verticalAlign?: TextVerticalAlign;
    }
  | {
      id: string;
      type: 'connector';
      points: number[];
      stroke: string;
      strokeWidth: number;
      opacity?: number;
      routing?: ConnectorRouting;
      lineStyle?: LineStyle;
      arrowHead?: ConnectorArrowHead;
      startBindingId?: string;
      endBindingId?: string;
      startBindingPoint?: ConnectorSide;
      endBindingPoint?: ConnectorSide;
      /** Exact outline attachment; takes priority over the side midpoint. */
      startAnchor?: ConnectorAnchor;
      endAnchor?: ConnectorAnchor;
      label?: string;
      textColor?: string;
      fontFamily?: string;
      fontSize?: number;
    }
  | {
      id: string;
      type: 'image';
      x: number;
      y: number;
      width: number;
      height: number;
      src: string;
      /** Board-file id once src has been uploaded; legacy snapshots have only src. */
      fileId?: string;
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
    }
  | {
      id: string;
      type: 'frame';
      x: number;
      y: number;
      width: number;
      height: number;
      title: string;
      fill: string;
      stroke: string;
      opacity?: number;
      order?: number;
    }
  | {
      id: string;
      type: 'bookmark';
      x: number;
      y: number;
      width: number;
      height: number;
      url: string;
      title: string;
      description: string;
      siteName?: string;
      faviconUrl?: string;
      imageUrl?: string;
      loading?: boolean;
    }
  | {
      id: string;
      type: 'video';
      x: number;
      y: number;
      width: number;
      height: number;
      src: string;
      fileId?: string;
      assetId?: string;
      posterUrl?: string;
      name: string;
      opacity: number;
    }
  | {
      id: string;
      type: 'boardRef';
      x: number;
      y: number;
      width: number;
      height: number;
      targetBoardId: string;
      title: string;
      excerpt?: string;
      shapeCount?: number;
    }
  | {
      id: string;
      type: 'pdfPage';
      x: number;
      y: number;
      width: number;
      height: number;
      fileName: string;
      pageNumber: number;
      totalPages: number;
      excerptText: string;
      dataUrl?: string;
      src?: string;
    }
);

export type BoardStyle = {
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  textColor: string;
  fontFamily: string;
  fontSize: number;
  connectorRouting: ConnectorRouting;
  lineStyle: LineStyle;
  connectorArrowHead: ConnectorArrowHead;
  textAlign: TextHorizontalAlign;
  verticalAlign: TextVerticalAlign;
  sharpCorners: boolean;
};

export type Language = 'en' | 'zh';

export type BoardSnapshot = {
  version: 1;
  boardId: string;
  workspaceId?: string;
  projectId?: string;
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
  workspaceId?: string;
  projectId?: string;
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
  /** Resolved public URL — use this for display instead of dataUrl when available (S3 storage). */
  url?: string;
  prompt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ArticleSummary = {
  articleId: string;
  workspaceId?: string;
  projectId?: string;
  title: string;
  excerpt: string;
  boardId?: string | null;
  embeddedBoardIds?: string[];
  publicShareId?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentLayout = 'travel' | 'architecture' | 'generic';

export type AgentSummary = {
  agentId: string;
  workspaceId?: string;
  projectId?: string;
  name: string;
  description: string;
  builtin?: boolean;
  layout?: AgentLayout;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceSummary = {
  workspaceId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type ProjectSummary = {
  workspaceId: string;
  projectId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type ArticleDocument = ArticleSummary & {
  content: unknown;
  html: string;
};

export type AgentDocument = AgentSummary & {
  prompt: string;
};


export type WorkspaceSearchResultKind = 'board' | 'article' | 'image' | 'agent';

export type WorkspaceSearchResult = {
  kind: WorkspaceSearchResultKind;
  id: string;
  title: string;
  description: string;
  updatedAt?: string;
  meta?: {
    boardId?: string;
    articleId?: string;
    assetId?: string;
    agentId?: string;
    workspaceId?: string;
    projectId?: string;
    mimeType?: string;
    dataUrl?: string;
  };
};

export type ApiTokenSummary = {
  tokenId: string;
  workspaceId: string;
  name: string;
  tokenPrefix: string;
  allowDirectWrite?: boolean;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
};

export type BoardVersionActorType = 'human' | 'ai_builtin' | 'mcp_agent';

export type BoardVersionChangeSummary = {
  added?: number;
  modified?: number;
  deleted?: number;
  articlesChanged?: number;
};

export type BoardVersionSummary = {
  versionId: string;
  boardId: string;
  revision: number;
  label: string;
  shapeCount: number;
  actorType?: BoardVersionActorType;
  actorUserId?: string | null;
  actorName?: string;
  changeSummary?: BoardVersionChangeSummary | null;
  sourceDraftId?: string | null;
  createdAt: string;
};

export type BoardCommentItem = {
  commentId: string;
  boardId: string;
  parentCommentId?: string | null;
  x: number;
  y: number;
  targetShapeId?: string | null;
  authorUserId: string;
  authorName: string;
  body: string;
  reaction?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
};
