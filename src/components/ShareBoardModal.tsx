import { Copy, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { showToast } from '@/lib/notifications';
import {
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
  modalSubtitleClassName,
  modalTitleClassName,
} from '@/features/home/components/homeStyles';
import { useBoardShareMutation, useBoardShareQuery, useResetBoardShareMutation } from '@/hooks/useBoardShare';
import type { Messages } from '../i18n';

type ShareBoardModalProps = {
  apiEndpoint?: string;
  boardId: string;
  workspaceId: string;
  articleCount: number;
  t: Messages;
  getToken: () => Promise<string | null>;
  /** Persist the board so it has a DB row before the first share. Resolves false on failure. */
  ensureSaved: () => Promise<boolean>;
  onClose: () => void;
};

function ShareSwitch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-slate-900' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  );
}

export function ShareBoardModal({ apiEndpoint, boardId, workspaceId, articleCount, t, getToken, ensureSaved, onClose }: ShareBoardModalProps) {
  const options = { apiEndpoint, boardId, workspaceId, getToken };
  const shareQuery = useBoardShareQuery({ ...options, enabled: true });
  const shareMutation = useBoardShareMutation(options);
  const resetMutation = useResetBoardShareMutation(options);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const share = shareQuery.data ?? null;
  const isShared = Boolean(share?.publicPath);
  const busy = shareQuery.isLoading || shareMutation.isPending || resetMutation.isPending;
  const publicUrl = share?.publicPath ? `${window.location.origin}${share.publicPath}` : '';

  const updateShare = async (input: { enabled: boolean; includeArticles?: boolean; allowPublicComments?: boolean }) => {
    try {
      if ((input.enabled && !share) || input.includeArticles === true || input.allowPublicComments === true) {
        if (!(await ensureSaved())) return;
      }
      await shareMutation.mutateAsync(input);
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      showToast(t.linkCopied, 'success');
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  const resetLink = async () => {
    try {
      await resetMutation.mutateAsync();
      setConfirmingReset(false);
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section className={modalPanelClassName} role="dialog" aria-modal="true" aria-labelledby="share-board-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className={modalHeaderClassName}>
          <h2 className={modalTitleClassName} id="share-board-title">{t.shareBoardTitle}</h2>
          <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </Button>
        </div>

        {shareQuery.isLoading ? <p className={modalSubtitleClassName}>{t.shareBoardLoading}</p> : null}

        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <span className="text-sm font-bold text-slate-900">{t.shareBoardPublicAccess}</span>
            <span className={modalSubtitleClassName}>{t.shareBoardPublicAccessHint}</span>
          </div>
          <ShareSwitch checked={isShared} disabled={busy} label={t.shareBoardPublicAccess} onChange={(enabled) => void updateShare({ enabled })} />
        </div>

        {isShared ? (
          <>
            <div className="flex items-center gap-2">
              <Input readOnly value={publicUrl} onFocus={(event) => event.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => void copyLink()}>
                <Copy size={14} />
                {t.shareBoardCopyLink}
              </Button>
            </div>

            {articleCount > 0 ? (
              <div className="flex items-start justify-between gap-4">
                <div className="grid gap-1">
                  <span className="text-sm font-bold text-slate-900">{t.shareBoardIncludeArticles.replace('{count}', String(articleCount))}</span>
                  {share?.shareIncludesArticles ? <span className="text-xs font-semibold text-amber-700">⚠ {t.shareBoardIncludeArticlesWarning}</span> : null}
                </div>
                <ShareSwitch
                  checked={Boolean(share?.shareIncludesArticles)}
                  disabled={busy}
                  label={t.shareBoardIncludeArticles.replace('{count}', String(articleCount))}
                  onChange={(includeArticles) => void updateShare({ enabled: true, includeArticles })}
                />
              </div>
            ) : null}

            <div className="flex items-start justify-between gap-4">
              <div className="grid gap-1">
                <span className="text-sm font-bold text-slate-900">{t.comments}</span>
                <span className={modalSubtitleClassName}>{t.shareAllowComments}</span>
              </div>
              <ShareSwitch
                checked={Boolean(share?.allowPublicComments)}
                disabled={busy}
                label={t.shareAllowComments}
                onChange={(allowPublicComments) => void updateShare({ enabled: true, allowPublicComments })}
              />
            </div>

            {confirmingReset ? (
              <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="text-sm text-slate-700">{t.shareBoardResetHint}</span>
                <div className="flex gap-2">
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => void resetLink()}>{t.shareBoardResetConfirm}</Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmingReset(false)}>{t.shareBoardResetCancel}</Button>
                </div>
              </div>
            ) : (
              <button type="button" className="justify-self-start text-xs font-semibold text-slate-500 underline underline-offset-4" onClick={() => setConfirmingReset(true)}>
                {t.shareBoardReset} · {t.shareBoardResetHint}
              </button>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
