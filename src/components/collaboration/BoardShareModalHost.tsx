import { useMemo } from 'react';
import {
  CollaborationShareModal,
  type LegacyPublicShareControls,
} from './CollaborationShareModal';
import {
  useBoardShareMutation,
  useBoardShareQuery,
  useResetBoardShareMutation,
} from '@/hooks/useBoardShare';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import type { BoardRole } from '@/types/collaboration';

export type BoardShareModalHostProps = {
  open: boolean;
  apiEndpoint?: string;
  boardId: string;
  boardOwnerId?: string;
  shareToken?: string;
  workspaceId: string;
  articleCount: number;
  currentRole?: BoardRole;
  getToken: () => Promise<string | null>;
  ensureSaved: () => Promise<boolean>;
  onUpgradePremium: () => void;
  onClose: () => void;
  t: Messages;
};

export function BoardShareModalHost({
  open,
  apiEndpoint,
  boardId,
  boardOwnerId,
  shareToken,
  workspaceId,
  articleCount,
  currentRole,
  getToken,
  ensureSaved,
  onUpgradePremium,
  onClose,
  t,
}: BoardShareModalHostProps) {
  const options = { apiEndpoint, boardId, boardOwnerId, shareToken, workspaceId, getToken };
  const canManageLegacy = currentRole === undefined || currentRole === 'owner';
  const shareQuery = useBoardShareQuery({ ...options, enabled: open && canManageLegacy && Boolean(apiEndpoint) });
  const shareMutation = useBoardShareMutation(options);
  const resetMutation = useResetBoardShareMutation(options);

  const share = shareQuery.data ?? null;
  const isShared = Boolean(share?.publicPath);
  const busy = shareQuery.isLoading || shareMutation.isPending || resetMutation.isPending;
  const publicUrl =
    share?.publicPath && typeof window !== 'undefined'
      ? `${window.location.origin}${share.publicPath}`
      : '';

  const legacyPublicShare = useMemo<LegacyPublicShareControls | null>(() => {
    if (!canManageLegacy) return null;

    const updateShare = async (input: {
      enabled: boolean;
      includeArticles?: boolean;
      allowPublicComments?: boolean;
    }) => {
      try {
        if ((input.enabled && !share) || input.includeArticles === true || input.allowPublicComments === true) {
          if (!(await ensureSaved())) return;
        }
        await shareMutation.mutateAsync(input);
      } catch {
        showToast(t.shareBoardUpdateFailed, 'error');
      }
    };

    return {
      enabled: isShared,
      publicUrl,
      includeArticles: Boolean(share?.shareIncludesArticles),
      allowPublicComments: Boolean(share?.allowPublicComments),
      busy,
      onToggleEnabled: (enabled) => updateShare({ enabled }),
      onToggleIncludeArticles: (includeArticles) => updateShare({ enabled: true, includeArticles }),
      onToggleAllowPublicComments: (allowPublicComments) =>
        updateShare({ enabled: true, allowPublicComments }),
      onCopyUrl: async () => {
        if (!publicUrl) return;
        try {
          await navigator.clipboard.writeText(publicUrl);
          showToast(t.linkCopied, 'success');
        } catch {
          showToast(t.shareBoardUpdateFailed, 'error');
        }
      },
      onResetUrl: async () => {
        try {
          await resetMutation.mutateAsync();
        } catch {
          showToast(t.shareBoardUpdateFailed, 'error');
        }
      },
    };
  }, [
    busy,
    canManageLegacy,
    ensureSaved,
    isShared,
    publicUrl,
    resetMutation,
    share,
    shareMutation,
    t.linkCopied,
    t.shareBoardUpdateFailed,
  ]);

  if (!open) return null;

  return (
    <CollaborationShareModal
      open={open}
      boardId={boardId}
      boardOwnerId={boardOwnerId}
      shareToken={shareToken}
      workspaceId={workspaceId}
      apiEndpoint={apiEndpoint}
      articleCount={articleCount}
      getToken={getToken}
      ensureSaved={ensureSaved}
      currentRole={currentRole}
      legacyPublicShare={legacyPublicShare}
      onUpgradePremium={onUpgradePremium}
      onClose={onClose}
      t={t}
    />
  );
}
