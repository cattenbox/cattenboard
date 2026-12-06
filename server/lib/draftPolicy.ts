export type BuiltInAiDraftPolicyInput = {
  /** Number of distinct connected human users in the live room. */
  activeHumanPeers?: number;
  /** Alias accepted for callers referencing editors or peers. */
  activeHumanEditorsOrPeers?: number;
  /** Explicit user preference to always preview AI proposals as a Draft. */
  preferDraft?: boolean;
};

export type BuiltInAiDraftPolicyDecision = {
  routeToDraft: boolean;
  reason: 'multiplayer_active' | 'user_preference' | 'single_user_direct';
};

export type McpWriteDraftPolicyInput = {
  /** Creating a brand-new board (`create_diagram_board`) does not need a Draft. */
  isNewBoardCreation?: boolean;
  /** Number of distinct connected human users in the live room. */
  activeHumanPeers?: number;
  /** Token-level opt-in allowing direct single-user writes without Draft review. */
  allowDirectWrite?: boolean;
  /** Explicit caller override forcing Draft isolation. */
  forceDraft?: boolean;
};

export type McpWriteDraftPolicyDecision = {
  routeToDraft: boolean;
  reason:
    | 'new_board'
    | 'multiplayer_active'
    | 'token_default_draft_protection'
    | 'trusted_token_single_user';
};

export type ActiveDraftQuotaInput = {
  activeDraftCount: number;
  /** `null` represents unlimited (Premium tier); Free tier uses `1`. */
  maxActiveDrafts: number | null;
  /** True when updating an already-active draft owned by the same actor/token. */
  isUpdatingOwnDraft?: boolean;
};

export type ActiveDraftQuotaDecision =
  | { allowed: true }
  | { allowed: false; error: 'draft_limit_reached'; maxActiveDrafts: number };

/**
 * Determines whether built-in Neon AI Gateway mutations (`generate-content`,
 * `ai-cluster`, `ai-synthesize-article`) should write into an isolated Draft
 * rather than mutating the live canvas directly.
 */
export function evaluateBuiltInAiDraftPolicy(
  input: BuiltInAiDraftPolicyInput,
): BuiltInAiDraftPolicyDecision {
  const activeHumans = Math.max(
    0,
    input.activeHumanPeers ?? input.activeHumanEditorsOrPeers ?? 0,
  );

  if (activeHumans >= 2) {
    return { routeToDraft: true, reason: 'multiplayer_active' };
  }

  if (input.preferDraft === true) {
    return { routeToDraft: true, reason: 'user_preference' };
  }

  return { routeToDraft: false, reason: 'single_user_direct' };
}

/**
 * Determines whether an external MCP agent write should route into an isolated
 * Draft. New board creation is exempt; `>= 2` humans online ALWAYS enforces
 * Draft isolation even when `allowDirectWrite === true`.
 */
export function evaluateMcpWriteDraftPolicy(
  input: McpWriteDraftPolicyInput,
): McpWriteDraftPolicyDecision {
  if (input.isNewBoardCreation === true) {
    return { routeToDraft: false, reason: 'new_board' };
  }

  const activeHumans = Math.max(0, input.activeHumanPeers ?? 0);
  if (input.forceDraft === true || activeHumans >= 2) {
    return { routeToDraft: true, reason: 'multiplayer_active' };
  }

  if (input.allowDirectWrite !== true) {
    return { routeToDraft: true, reason: 'token_default_draft_protection' };
  }

  return { routeToDraft: false, reason: 'trusted_token_single_user' };
}

/**
 * Enforces the Free vs Premium active Draft cap per board (`1` vs unlimited).
 */
export function checkActiveDraftQuota(
  input: ActiveDraftQuotaInput,
): ActiveDraftQuotaDecision {
  if (input.isUpdatingOwnDraft) {
    return { allowed: true };
  }
  if (input.maxActiveDrafts === null) {
    return { allowed: true };
  }
  if (input.activeDraftCount >= input.maxActiveDrafts) {
    return {
      allowed: false,
      error: 'draft_limit_reached',
      maxActiveDrafts: input.maxActiveDrafts,
    };
  }
  return { allowed: true };
}
