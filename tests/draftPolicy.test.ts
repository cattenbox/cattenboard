import { describe, expect, test } from 'bun:test';
import {
  checkActiveDraftQuota,
  evaluateBuiltInAiDraftPolicy,
  evaluateMcpWriteDraftPolicy,
} from '../server/lib/draftPolicy';

describe('evaluateBuiltInAiDraftPolicy', () => {
  test('routes directly for single user without preferDraft', () => {
    expect(
      evaluateBuiltInAiDraftPolicy({ activeHumanPeers: 0, preferDraft: false }),
    ).toEqual({ routeToDraft: false, reason: 'single_user_direct' });

    expect(
      evaluateBuiltInAiDraftPolicy({ activeHumanPeers: 1, preferDraft: false }),
    ).toEqual({ routeToDraft: false, reason: 'single_user_direct' });
  });

  test('routes to Draft when >= 2 humans are online regardless of preferDraft', () => {
    expect(
      evaluateBuiltInAiDraftPolicy({ activeHumanPeers: 2, preferDraft: false }),
    ).toEqual({ routeToDraft: true, reason: 'multiplayer_active' });

    expect(
      evaluateBuiltInAiDraftPolicy({ activeHumanEditorsOrPeers: 4, preferDraft: true }),
    ).toEqual({ routeToDraft: true, reason: 'multiplayer_active' });
  });

  test('routes to Draft when single user opts into preferDraft', () => {
    expect(
      evaluateBuiltInAiDraftPolicy({ activeHumanPeers: 1, preferDraft: true }),
    ).toEqual({ routeToDraft: true, reason: 'user_preference' });
  });
});

describe('evaluateMcpWriteDraftPolicy', () => {
  test('exempts brand-new board creation (create_diagram_board)', () => {
    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: true,
        activeHumanPeers: 5,
        allowDirectWrite: false,
        forceDraft: true,
      }),
    ).toEqual({ routeToDraft: false, reason: 'new_board' });
  });

  test('protects existing boards by default when allowDirectWrite is false', () => {
    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 0,
        allowDirectWrite: false,
      }),
    ).toEqual({ routeToDraft: true, reason: 'token_default_draft_protection' });

    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 1,
      }),
    ).toEqual({ routeToDraft: true, reason: 'token_default_draft_protection' });
  });

  test('allows direct write ONLY when allowDirectWrite is true AND < 2 humans online', () => {
    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 0,
        allowDirectWrite: true,
      }),
    ).toEqual({ routeToDraft: false, reason: 'trusted_token_single_user' });

    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 1,
        allowDirectWrite: true,
      }),
    ).toEqual({ routeToDraft: false, reason: 'trusted_token_single_user' });
  });

  test('ALWAYS forces Draft when >= 2 humans are online even if allowDirectWrite is true', () => {
    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 2,
        allowDirectWrite: true,
      }),
    ).toEqual({ routeToDraft: true, reason: 'multiplayer_active' });

    expect(
      evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers: 0,
        allowDirectWrite: true,
        forceDraft: true,
      }),
    ).toEqual({ routeToDraft: true, reason: 'multiplayer_active' });
  });
});

describe('checkActiveDraftQuota', () => {
  test('enforces Free 1-active-draft cap but permits updating own draft', () => {
    expect(checkActiveDraftQuota({ activeDraftCount: 0, maxActiveDrafts: 1 })).toEqual({
      allowed: true,
    });

    expect(checkActiveDraftQuota({ activeDraftCount: 1, maxActiveDrafts: 1 })).toEqual({
      allowed: false,
      error: 'draft_limit_reached',
      maxActiveDrafts: 1,
    });

    expect(
      checkActiveDraftQuota({
        activeDraftCount: 1,
        maxActiveDrafts: 1,
        isUpdatingOwnDraft: true,
      }),
    ).toEqual({ allowed: true });
  });

  test('allows unlimited active drafts on Premium (maxActiveDrafts: null)', () => {
    expect(checkActiveDraftQuota({ activeDraftCount: 25, maxActiveDrafts: null })).toEqual({
      allowed: true,
    });
  });
});
