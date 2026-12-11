import { AlertTriangle, Check, CreditCard, Loader2, Sparkles, X, Zap } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import {
  modalHeaderClassName,
  modalTitleClassName,
  modalSubtitleClassName,
} from '@/features/home/components/homeStyles';
import type { BillingStatus } from '@/hooks/useBillingStatus';
import type { Messages } from '@/i18n';

/**
 * Navigates to an external billing URL (Checkout or Customer Portal) in the current tab
 * via `window.location.assign(url)` so iOS Safari never silently blocks an async popup.
 */
export function navigateToExternalBillingUrl(
  url: string,
  navigateAssign?: (targetUrl: string) => void,
): void {
  if (!url) return;
  if (navigateAssign) {
    navigateAssign(url);
    return;
  }
  if (typeof window !== 'undefined' && typeof window.location?.assign === 'function') {
    window.location.assign(url);
  }
}

export type BillingModalProps = {
  open: boolean;
  urgentMode?: boolean;
  apiEndpoint?: string;
  billingStatus: BillingStatus | null;
  t: Messages;
  onClose: () => void;
  onRefresh?: () => void;
  /** Optional navigation override for deterministic testing. */
  onNavigateExternalUrl?: (url: string) => void;
};

const dialogOverlayClassName =
  'fixed inset-0 z-[140] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0';
const dialogContentClassName =
  'fixed left-1/2 top-1/2 z-[140] grid max-h-[min(840px,calc(100dvh-32px))] w-[min(620px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-auto rounded-xl glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95';

export function BillingModal({
  open,
  urgentMode,
  apiEndpoint,
  billingStatus,
  t,
  onClose,
  onRefresh,
  onNavigateExternalUrl,
}: BillingModalProps) {
  const { getToken } = useAppAuth();
  const viewport = useWorkspaceViewport();
  const [loading, setLoading] = useState<'premium' | 'credits' | null>(null);
  const [actionLoading, setActionLoading] = useState<'portal' | 'cancel' | 'pause' | null>(null);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const isTouchMode = viewport.isTouch || viewport.isCompactWorkspace;
  const isBusy = loading !== null || actionLoading !== null;

  const isPremium = billingStatus?.isPremium ?? false;
  const aiCount = billingStatus?.aiCount ?? 0;
  const aiLimit = billingStatus?.aiLimit ?? 10;
  const extraCredits = billingStatus?.extraCredits ?? 0;
  const remaining = isPremium ? '∞' : Math.max(0, aiLimit + extraCredits - aiCount);

  const startCheckout = useCallback(
    async (plan: 'premium' | 'credits') => {
      if (loading !== null || actionLoading !== null) return;
      if (!endpoint) {
        showToast(t.noDatabase, 'error');
        return;
      }

      setLoading(plan);
      try {
        const token = await getToken();
        const currentReturnUrl =
          typeof window !== 'undefined' && window.location?.href ? window.location.href : undefined;
        const response = await fetch(`${endpoint}/billing/create-checkout-session`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            plan,
            ...(currentReturnUrl ? { returnUrl: currentReturnUrl, cancelUrl: currentReturnUrl } : {}),
          }),
        });

        if (!response.ok) {
          const data = (await response.json()) as { error?: string };
          throw new Error(data.error || 'Checkout failed');
        }

        const data = (await response.json()) as { url?: string };
        if (data.url) {
          navigateToExternalBillingUrl(data.url, onNavigateExternalUrl);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : t.checkoutFailed, 'error');
        setLoading(null);
      }
    },
    [actionLoading, endpoint, getToken, loading, onNavigateExternalUrl, t.checkoutFailed, t.noDatabase],
  );

  const openPortal = useCallback(async () => {
    if (!endpoint || loading !== null || actionLoading !== null) return;
    setActionLoading('portal');
    try {
      const token = await getToken();
      const currentReturnUrl =
        typeof window !== 'undefined' && window.location?.href ? window.location.href : undefined;
      const response = await fetch(`${endpoint}/billing/customer-portal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ...(currentReturnUrl ? { returnUrl: currentReturnUrl } : {}),
        }),
      });
      if (!response.ok) throw new Error('Failed to get portal link');
      const data = (await response.json()) as { url?: string };
      if (data.url) {
        // Same-tab navigation prevents iOS Safari from silently blocking async popups
        navigateToExternalBillingUrl(data.url, onNavigateExternalUrl);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed', 'error');
      setActionLoading(null);
    }
  }, [actionLoading, endpoint, getToken, loading, onNavigateExternalUrl]);

  const cancelSubscription = useCallback(async () => {
    if (!endpoint || loading !== null || actionLoading !== null) return;
    if (!confirm(t.subscriptionCancelConfirm)) return;
    setActionLoading('cancel');
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/billing/cancel-subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Failed to cancel subscription');
      showToast(t.subscriptionCanceled, 'success');
      onRefresh?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed', 'error');
    } finally {
      setActionLoading(null);
    }
  }, [actionLoading, endpoint, getToken, loading, t.subscriptionCancelConfirm, t.subscriptionCanceled, onRefresh]);

  const actionBtnClass = isTouchMode ? 'min-h-11 min-w-11' : undefined;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isBusy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClassName} />
        <Dialog.Content data-slot="billing-modal-content" className={dialogContentClassName}>
          <div className={modalHeaderClassName}>
            <div className="grid gap-1">
              <Dialog.Title className={`${modalTitleClassName} dark:text-white`}>
                {t.pricingTitle}
              </Dialog.Title>
              <Dialog.Description className={`${modalSubtitleClassName} max-w-2xl leading-5 dark:text-slate-400`}>
                {t.pricingSubtitle}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className={isTouchMode ? 'size-11 shrink-0' : undefined}
                title={t.close}
                aria-label={t.close}
              >
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>

          {/* Redirect status notice with clear return path */}
          {loading !== null || actionLoading === 'portal' ? (
            <div
              role="status"
              data-slot="billing-redirect-banner"
              className="flex items-center gap-2.5 rounded-xl border border-[rgba(var(--theme-rgb),0.25)] bg-[color:var(--theme-soft)] px-3.5 py-2.5 text-xs font-semibold text-[color:var(--theme)]"
            >
              <Loader2 size={15} className="shrink-0 animate-spin motion-reduce:animate-none" />
              <div className="grid gap-0.5">
                <span>
                  {actionLoading === 'portal' ? t.billingPortalRedirecting : t.billingRedirecting}
                </span>
                <span className="text-[11px] font-medium opacity-85">{t.billingReturnHint}</span>
              </div>
            </div>
          ) : null}

          {/* Urgent mode banner */}
          {urgentMode && !isPremium ? (
            <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
              <div>
                <p className="m-0 text-sm font-semibold text-amber-900">{t.usageLimitBanner}</p>
                <p className="m-0 text-xs text-amber-700">{t.buyCreditsToContinue}</p>
              </div>
            </div>
          ) : null}

          {/* Current usage status */}
          {billingStatus ? (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3 dark:bg-slate-800/70">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-slate-600 dark:text-slate-300">{t.creditsRemaining}:</span>
                <span className="font-black text-slate-950 dark:text-white">{remaining}</span>
              </div>
              {isPremium ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgba(var(--theme-rgb),0.10)] px-2.5 py-1 text-xs font-bold text-[color:var(--theme)]">
                  <Check size={12} />
                  {t.active}
                </span>
              ) : (
                <span className="text-xs font-semibold text-slate-400">
                  {aiCount} / {aiLimit + extraCredits} {t.generationsUsed}
                </span>
              )}
            </div>
          ) : null}

          {/* Plan cards */}
          <div className="grid gap-3">
            {/* Free tier — info only */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
              <div className="flex items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  <CreditCard size={18} />
                </span>
                <div>
                  <h3 className="m-0 text-sm font-black text-slate-950 dark:text-white">{t.freeTier}</h3>
                  <p className="m-0 text-xs text-slate-500 dark:text-slate-400">{t.freeTierDescription}</p>
                </div>
              </div>
            </div>

            {/* Premium plan */}
            <div
              className={`rounded-lg border p-4 ${
                isPremium
                  ? 'border-[rgba(var(--theme-rgb),0.3)] bg-[rgba(var(--theme-rgb),0.04)]'
                  : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`grid size-9 shrink-0 place-items-center rounded-lg ${
                      isPremium
                        ? 'bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800'
                    }`}
                  >
                    <Sparkles size={18} />
                  </span>
                  <div>
                    <h3 className="m-0 text-sm font-black text-slate-950 dark:text-white">{t.premiumPlan}</h3>
                    <p className="m-0 text-xs text-slate-500 dark:text-slate-400">{t.premiumPlanDescription}</p>
                  </div>
                </div>
                {isPremium ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgba(var(--theme-rgb),0.10)] px-2.5 py-1 text-xs font-bold text-[color:var(--theme)]">
                      <Check size={12} />
                      {t.active}
                    </span>
                    {billingStatus?.hasCreemSubscription ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="billing-portal-button"
                          className={actionBtnClass}
                          disabled={isBusy}
                          onClick={() => void openPortal()}
                        >
                          {actionLoading === 'portal' ? (
                            <>
                              <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                              {t.loading}
                            </>
                          ) : (
                            t.manageSubscriptionPortal
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-slot="billing-cancel-button"
                          className={`text-red-600 hover:text-red-700 ${actionBtnClass ?? ''}`}
                          disabled={isBusy}
                          onClick={() => void cancelSubscription()}
                        >
                          {actionLoading === 'cancel' ? (
                            <>
                              <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                              {t.loading}
                            </>
                          ) : (
                            t.cancelSubscription
                          )}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    data-slot="billing-checkout-premium-button"
                    className={actionBtnClass}
                    disabled={isBusy}
                    onClick={() => void startCheckout('premium')}
                  >
                    {loading === 'premium' ? (
                      <>
                        <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                        {t.loading}
                      </>
                    ) : (
                      t.purchasePremium
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* Extra credits — hidden for premium subscribers */}
            {!isPremium ? (
              <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-600">
                      <Zap size={18} />
                    </span>
                    <div>
                      <h3 className="m-0 text-sm font-black text-slate-950 dark:text-white">{t.extraCreditsPack}</h3>
                      <p className="m-0 text-xs text-slate-500 dark:text-slate-400">{t.extraCreditsDescription}</p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant={urgentMode ? 'default' : 'outline'}
                    size="sm"
                    data-slot="billing-checkout-credits-button"
                    className={actionBtnClass}
                    disabled={isBusy}
                    onClick={() => void startCheckout('credits')}
                  >
                    {loading === 'credits' ? (
                      <>
                        <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                        {t.loading}
                      </>
                    ) : (
                      t.purchaseCredits
                    )}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
