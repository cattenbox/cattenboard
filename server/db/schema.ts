import { boolean, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

// node-postgres returns bytea as Buffer and serialises Buffer parameters.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const workspaces = pgTable(
  'workspaces',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.workspaceId] }),
  }),
);

export const projects = pgTable(
  'projects',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    projectId: text('project_id').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.projectId] }),
    workspaceIdx: index('projects_workspace_idx').on(table.userId, table.workspaceId),
  }),
);

export const boards = pgTable(
  'boards',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    boardId: text('board_id').notNull().default('default'),
    name: text('name').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    // Bumped on every save; clients send the revision they loaded so a stale
    // tab cannot silently overwrite newer work (optimistic locking).
    revision: integer('revision').notNull().default(1),
    publicShareId: text('public_share_id'),
    sharedAt: timestamp('shared_at', { withTimezone: true }),
    shareIncludesArticles: boolean('share_includes_articles').notNull().default(false),
    allowPublicComments: boolean('allow_public_comments').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.boardId] }),
    projectIdx: index('boards_project_idx').on(table.userId, table.projectId),
    publicShareIdIdx: uniqueIndex('boards_public_share_id_unique').on(table.publicShareId),
  }),
);

export const assets = pgTable(
  'assets',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    mimeType: text('mime_type').notNull(),
    dataUrl: text('data_url').notNull(),
    storageKey: text('storage_key'),
    prompt: text('prompt'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.assetId] }),
    userIdx: index('assets_user_idx').on(table.userId),
  }),
);

// Images referenced by board snapshots. Not part of the asset library: a board
// file has no name/prompt and never appears in GET /assets.
// `data` holds the bytes only when S3 is not configured; rows created while S3
// is enabled keep them in object storage under `storageKey`.
export const boardFiles = pgTable(
  'board_files',
  {
    ownerId: text('owner_id').notNull(),
    fileId: text('file_id').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key'),
    data: bytea('data'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.ownerId, table.fileId] }),
    // One copy per identical file per owner, also resolving concurrent uploads.
    sha256Idx: uniqueIndex('board_files_owner_sha256_unique').on(table.ownerId, table.sha256),
  }),
);

export const articles = pgTable(
  'articles',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    articleId: text('article_id').notNull(),
    title: text('title').notNull(),
    excerpt: text('excerpt').notNull().default(''),
    content: jsonb('content').notNull(),
    html: text('html').notNull().default(''),
    boardId: text('board_id'),
    publicShareId: text('public_share_id'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.articleId] }),
    publicShareIdIdx: uniqueIndex('articles_public_share_id_unique').on(table.publicShareId),
    projectIdx: index('articles_project_idx').on(table.userId, table.projectId),
    publishedIdx: index('articles_published_idx').on(table.publishedAt),
  }),
);

export const agents = pgTable(
  'agents',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    agentId: text('agent_id').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    prompt: text('prompt').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.agentId] }),
    projectIdx: index('agents_project_idx').on(table.userId, table.projectId),
  }),
);

export const userBilling = pgTable('user_billing', {
  userId: text('user_id').primaryKey(),
  isPremium: boolean('is_premium').notNull().default(false),
  aiCount: integer('ai_count').notNull().default(0),
  aiLimit: integer('ai_limit').notNull().default(10),
  extraCredits: integer('extra_credits').notNull().default(0),
  creemCustomerId: text('creem_customer_id'),
  creemSubscriptionId: text('creem_subscription_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// One row per Creem checkout that has already been applied, so a checkout
// seen by both the webhook and the post-redirect verification (or replayed by
// a client) grants its credits exactly once.
export const billingCheckouts = pgTable('billing_checkouts', {
  checkoutId: text('checkout_id').primaryKey(),
  userId: text('user_id').notNull(),
  plan: text('plan').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiTokens = pgTable(
  'api_tokens',
  {
    tokenId: text('token_id').primaryKey(),
    userId: text('user_id').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    workspaceId: text('workspace_id').notNull().default('default'),
    name: text('name').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenHashIdx: uniqueIndex('api_tokens_token_hash_unique').on(table.tokenHash),
    userIdx: index('api_tokens_user_idx').on(table.userId, table.workspaceId),
  }),
);

export const boardVersions = pgTable(
  'board_versions',
  {
    versionId: text('version_id').primaryKey(),
    userId: text('user_id').notNull(),
    boardId: text('board_id').notNull(),
    revision: integer('revision').notNull(),
    label: text('label').notNull().default(''),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardIdx: index('board_versions_board_idx').on(table.userId, table.boardId, table.revision),
  }),
);

export const boardComments = pgTable(
  'board_comments',
  {
    commentId: text('comment_id').primaryKey(),
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    parentCommentId: text('parent_comment_id'),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    targetShapeId: text('target_shape_id'),
    authorUserId: text('author_user_id').notNull(),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    reaction: text('reaction'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardIdx: index('board_comments_board_idx').on(table.boardOwnerId, table.boardId, table.createdAt),
  }),
);
