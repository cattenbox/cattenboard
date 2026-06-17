import { useAuth } from '@clerk/clerk-react';
import { AlertTriangle, Check, CreditCard, Sparkles, X, Zap } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { showToast } from '@/lib/notifications';
import {
  modalHeaderClassName,
  modalTitleClassName,
  modalSubtitleClassName,
} from '@/features/home/components/homeStyles';
import type { BillingStatus } from '@/hooks/useBillingStatus';
import type { Messages } from '@/i18n';

type BillingModalProps = {
  open: boolean;
  urgentMode?: boolean;
  apiEndpoint?: string;
  billingStatus: BillingStatus | null;
  t: Messages;
  onClose: () => void;
  onRefresh?: () => void;
};

const dialogOverlayClassName = 'fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0';
const dialogContentClassName = 'fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(620px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-auto rounded-lg border border-[color:var(--line)] bg-white/95 p-5 shadow-sm backdrop-blur-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95';

export function BillingModal({ open, urgentMode, apiEndpoint, billingStatus, t, onClose, onRefresh }: BillingModalProps) {
  const { getToken } = useAuth();
  const [loading, setLoading] = useState<'premium' | 'credits' | null>(null);
  const [actionLoading, setActionLoading] = useState<'portal' | 'cancel' | 'pause' | null>(null);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const isPremium = billingStatus?.isPremium ?? false;
  const aiCount = billingStatus?.aiCount ?? 0;
  const aiLimit = billingStatus?.aiLimit ?? 10;
  const extraCredits = billingStatus?.extraCredits ?? 0;
  const remaining = isPremium ? '∞' : Math.max(0, aiLimit + extraCredits - aiCount);

  const startCheckout = useCallback(async (plan: 'premium' | 'credits') => {
    if (!endpoint) {
      showToast(t.noDatabase, 'error');
      return;
    }

    setLoading(plan);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/billing/create-checkout-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan }),
      });

      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || 'Checkout failed');
      }

      const data = (await response.json()) as { url?: string };
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.checkoutFailed, 'error');
    } finally {
      setLoading(null);
    }
  }, [endpoint, getToken, t.checkoutFailed, t.noDatabase]);

  const openPortal = useCallback(async () => {
    if (!endpoint) return;
    setActionLoading('portal');
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/billing/customer-portal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Failed to get portal link');
      const data = (await response.json()) as { url?: string };
      if (data.url) window.open(data.url, '_blank');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed', 'error');
    } finally {
      setActionLoading(null);
    }
  }, [endpoint, getToken]);

  const cancelSubscription = useCallback(async () => {
    if (!endpoint) return;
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
  }, [endpoint, getToken, t.subscriptionCancelConfirm, t.subscriptionCanceled, onRefresh]);

  return (
    <Dialog.Root open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClassName} />
        <Dialog.Content className={dialogContentClassName}>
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
              <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close}>
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>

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
            <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-slate-600">{t.creditsRemaining}:</span>
                <span className="font-black text-slate-950">{remaining}</span>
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
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-lg bg-slate-200 text-slate-600">
                  <CreditCard size={18} />
                </span>
                <div>
                  <h3 className="m-0 text-sm font-black text-slate-950">{t.freeTier}</h3>
                  <p className="m-0 text-xs text-slate-500">{t.freeTierDescription}</p>
                </div>
              </div>
            </div>

            {/* Premium plan */}
            <div className={`rounded-lg border p-4 ${isPremium ? 'border-[rgba(var(--theme-rgb),0.3)] bg-[rgba(var(--theme-rgb),0.04)]' : 'border-slate-200 bg-white'}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className={`grid size-9 place-items-center rounded-lg ${isPremium ? 'bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]' : 'bg-slate-100 text-slate-500'}`}>
                    <Sparkles size={18} />
                  </span>
                  <div>
                    <h3 className="m-0 text-sm font-black text-slate-950">{t.premiumPlan}</h3>
                    <p className="m-0 text-xs text-slate-500">{t.premiumPlanDescription}</p>
                  </div>
                </div>
                {isPremium ? (
                  <div className="flex items-center gap-2">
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
                          disabled={actionLoading !== null}
                          onClick={() => void openPortal()}
                        >
                          {actionLoading === 'portal' ? t.loading : t.manageSubscriptionPortal}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-red-600 hover:text-red-700"
                          disabled={actionLoading !== null}
                          onClick={() => void cancelSubscription()}
                        >
                          {actionLoading === 'cancel' ? t.loading : t.cancelSubscription}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={loading !== null}
                    onClick={() => void startCheckout('premium')}
                  >
                    {loading === 'premium' ? t.loading : t.purchasePremium}
                  </Button>
                )}
              </div>
            </div>

            {/* Extra credits — hidden for premium subscribers */}
            {!isPremium ? <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-lg bg-amber-100 text-amber-600">
                    <Zap size={18} />
                  </span>
                  <div>
                    <h3 className="m-0 text-sm font-black text-slate-950">{t.extraCreditsPack}</h3>
                    <p className="m-0 text-xs text-slate-500">{t.extraCreditsDescription}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant={urgentMode ? 'default' : 'outline'}
                  size="sm"
                  disabled={loading !== null}
                  onClick={() => void startCheckout('credits')}
                >
                  {loading === 'credits' ? t.loading : t.purchaseCredits}
                </Button>
              </div>
            </div> : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
