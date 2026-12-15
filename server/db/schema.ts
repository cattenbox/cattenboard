import { sql } from 'drizzle-orm';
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
    defaultMemberRole: text('default_member_role').notNull().default('editor'),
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
    listIdx: index('boards_project_list_idx').on(
      table.userId, table.workspaceId, table.projectId, table.updatedAt.desc(), table.boardId.desc(),
    ),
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
    boardId: text('board_id'),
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
    ownerBoardIdx: index('board_files_owner_board_idx').on(table.ownerId, table.boardId),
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
    revision: integer('revision').notNull().default(1),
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
    listIdx: index('articles_project_list_idx').on(
      table.userId, table.workspaceId, table.projectId, table.updatedAt.desc(), table.articleId.desc(),
    ),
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
    allowDirectWrite: boolean('allow_direct_write').notNull().default(false),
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
    actorType: text('actor_type').notNull().default('human'),
    actorUserId: text('actor_user_id'),
    actorName: text('actor_name').notNull().default(''),
    changeSummary: jsonb('change_summary'),
    sourceDraftId: text('source_draft_id'),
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

// ── Multiplayer collaboration & AI Harness tables (Phase 1 & Phase 2/3) ──

export const boardYjsDocs = pgTable(
  'board_yjs_docs',
  {
    boardOwnerId: text('board_owner_id').notNull(),
    docType: text('doc_type').notNull(), // 'board' | 'article'
    docId: text('doc_id').notNull(), // boardId or articleId
    stateData: bytea('state_data').notNull(), // Y.encodeStateAsUpdate(ydoc)
    stateVector: bytea('state_vector').notNull(), // Y.encodeStateVector(ydoc)
    compactedSeq: integer('compacted_seq').notNull().default(0),
    schemaVersion: integer('schema_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.boardOwnerId, table.docType, table.docId] }),
  }),
);

export const boardYjsUpdates = pgTable(
  'board_yjs_updates',
  {
    updateId: text('update_id').primaryKey(), // upd_<uuid> or ULID
    boardOwnerId: text('board_owner_id').notNull(),
    docType: text('doc_type').notNull(), // 'board' | 'article'
    docId: text('doc_id').notNull(),
    seq: integer('seq').notNull(),
    updateData: bytea('update_data').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    docSeqIdx: index('board_yjs_updates_doc_seq_idx').on(
      table.boardOwnerId,
      table.docType,
      table.docId,
      table.seq,
    ),
  }),
);

export const boardMembers = pgTable(
  'board_members',
  {
    memberId: text('member_id').primaryKey(), // mbr_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    memberUserId: text('member_user_id'), // Clerk userId once accepted
    invitedEmail: text('invited_email'), // lowercased email
    role: text('role').notNull(), // 'owner' | 'editor' | 'commenter' | 'viewer'
    status: text('status').notNull().default('pending'), // 'pending' | 'active' | 'revoked'
    inviteTokenHash: text('invite_token_hash'),
    invitedBy: text('invited_by').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardUserUnique: uniqueIndex('board_members_board_user_unique')
      .on(table.boardOwnerId, table.boardId, table.memberUserId)
      .where(sql`${table.status} <> 'revoked' AND ${table.memberUserId} IS NOT NULL`),
    boardEmailUnique: uniqueIndex('board_members_board_email_unique')
      .on(table.boardOwnerId, table.boardId, sql`lower(${table.invitedEmail})`)
      .where(sql`${table.status} <> 'revoked' AND ${table.invitedEmail} IS NOT NULL`),
    boardEmailIdx: index('board_members_board_email_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.invitedEmail,
    ),
    userBoardsIdx: index('board_members_user_boards_idx').on(table.memberUserId, table.status),
    inviteTokenIdx: uniqueIndex('board_members_invite_token_unique').on(table.inviteTokenHash),
  }),
);

export const boardShareLinks = pgTable(
  'board_share_links',
  {
    linkId: text('link_id').primaryKey(), // shl_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    shareToken: text('share_token').notNull(), // sh_<32hex>
    role: text('role').notNull(), // 'viewer' | 'commenter' | 'editor'
    requireAuth: boolean('require_auth').notNull().default(true),
    includeArticles: boolean('include_articles').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex('board_share_links_token_unique').on(table.shareToken),
    boardIdx: index('board_share_links_board_idx').on(table.boardOwnerId, table.boardId),
  }),
);

export const boardDrafts = pgTable(
  'board_drafts',
  {
    draftId: text('draft_id').primaryKey(), // drf_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    baseRevision: integer('base_revision').notNull(),
    baseSnapshot: jsonb('base_snapshot').notNull(),
    draftSnapshot: jsonb('draft_snapshot').notNull(),
    articleDiffs: jsonb('article_diffs'),
    title: text('title').notNull().default(''),
    summary: text('summary').notNull().default(''),
    status: text('status').notNull().default('editing'), // 'editing' | 'ready_for_review' | 'merged' | 'changes_requested' | 'discarded'
    actorType: text('actor_type').notNull(), // 'human' | 'ai_builtin' | 'mcp_agent'
    actorUserId: text('actor_user_id').notNull(),
    actorName: text('actor_name').notNull().default(''),
    layoutReport: jsonb('layout_report'),
    reviewNote: text('review_note'),
    mergedVersionId: text('merged_version_id'),
    sourceJobId: text('source_job_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardStatusIdx: index('board_drafts_board_status_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.status,
      table.createdAt,
    ),
    sourceJobIdx: index('board_drafts_source_job_idx')
      .on(table.sourceJobId)
      .where(sql`${table.sourceJobId} IS NOT NULL`),
  }),
);

// ── Durable AI Jobs (Trigger.dev v4 / local_async) ──

export const aiJobs = pgTable(
  'ai_jobs',
  {
    jobId: text('job_id').primaryKey(), // job_<uuid>
    idempotencyKey: text('idempotency_key').notNull(),
    ownerId: text('owner_id').notNull(), // Billing tenant (auth.scope.dataOwnerId)
    userId: text('user_id').notNull(), // Initiating Clerk actorUserId
    boardOwnerId: text('board_owner_id'), // Target board owner (nullable for home/asset jobs)
    boardId: text('board_id'),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    taskType: text('task_type').notNull(),
    executionMode: text('execution_mode').notNull().default('trigger'), // 'trigger' | 'local_async'
    triggerRunId: text('trigger_run_id'),
    queueName: text('queue_name').notNull().default('ai-free'), // 'ai-premium' | 'ai-free' | 'ai-image' | 'local'
    status: text('status').notNull().default('queued'), // 'queued' | 'running' | 'waiting_review' | 'completed' | 'failed' | 'refunded' | 'canceled'
    currentStep: integer('current_step').notNull().default(0),
    totalSteps: integer('total_steps').notNull().default(3),
    stepLabel: text('step_label').notNull().default(''),
    creditCost: integer('credit_cost').notNull().default(1),
    charged: boolean('charged').notNull().default(false),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    draftId: text('draft_id'),
    waitpointTokenId: text('waitpoint_token_id'),
    revisionCount: integer('revision_count').notNull().default(0),
    maxRevisions: integer('max_revisions').notNull().default(2),
    lastCommitKey: text('last_commit_key'),
    inputSummary: text('input_summary').notNull().default(''),
    stepArtifacts: jsonb('step_artifacts'),
    resultRef: jsonb('result_ref'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    ownerIdempotencyUnique: uniqueIndex('ai_jobs_owner_idempotency_unique').on(
      table.ownerId,
      table.idempotencyKey,
    ),
    boardActiveIdx: index('ai_jobs_board_active_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.status,
      table.createdAt,
    ),
    ownerActiveIdx: index('ai_jobs_owner_active_idx').on(
      table.ownerId,
      table.status,
      table.createdAt,
    ),
    draftIdx: index('ai_jobs_draft_idx').on(table.draftId),
    triggerRunIdx: uniqueIndex('ai_jobs_trigger_run_unique')
      .on(table.triggerRunId)
      .where(sql`${table.triggerRunId} IS NOT NULL`),
  }),
);

// ── Channel Attribution & Cold-Start Funnel Tracking ──

export const attributionVisits = pgTable(
  'attribution_visits',
  {
    visitId: text('visit_id').primaryKey(),
    visitorId: text('visitor_id').notNull(),
    ref: text('ref').notNull().default('direct'),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    landingPath: text('landing_path').notNull().default('/'),
    referrerHost: text('referrer_host'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    refCreatedIdx: index('attribution_visits_ref_created_idx').on(table.ref, table.createdAt),
    visitorRefIdx: index('attribution_visits_visitor_ref_idx').on(table.visitorId, table.ref),
  }),
);

export const userAttributions = pgTable(
  'user_attributions',
  {
    userId: text('user_id').primaryKey(),
    visitorId: text('visitor_id'),
    ref: text('ref').notNull().default('direct'),
    lastRef: text('last_ref'),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    landingPath: text('landing_path').notNull().default('/'),
    referrerHost: text('referrer_host'),
    firstTouchAt: timestamp('first_touch_at', { withTimezone: true }),
    signedUpAt: timestamp('signed_up_at', { withTimezone: true }).notNull().defaultNow(),
    firstBoardAt: timestamp('first_board_at', { withTimezone: true }),
    firstAiAt: timestamp('first_ai_at', { withTimezone: true }),
    firstCollabAt: timestamp('first_collab_at', { withTimezone: true }),
    firstApiTokenAt: timestamp('first_api_token_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    refSignedUpIdx: index('user_attributions_ref_signed_up_idx').on(table.ref, table.signedUpAt),
  }),
);

export const resources = pgTable(
  'resources',
  {
    ownerId: text('owner_id').notNull(),
    id: text('id').notNull(),
    body: jsonb('body').$type<import('../../shared/resources').Resource>().notNull(),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.id] })],
);
