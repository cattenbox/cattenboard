import { useAuth } from '@clerk/clerk-react';
import { CreditCard, Sparkles, X, Zap } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { showToast } from '@/lib/notifications';
import {
  modalHeaderClassName,
  modalTitleClassName,
  modalSubtitleClassName,
} from '@/features/home/components/homeStyles';
import type { Messages } from '@/i18n';

type BillingModalProps = {
  open: boolean;
  apiEndpoint?: string;
  t: Messages;
  onClose: () => void;
};

const dialogOverlayClassName = 'fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0';
const dialogContentClassName = 'fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(620px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-auto rounded-lg border border-[color:var(--line)] bg-white/95 p-5 shadow-sm backdrop-blur-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95';

export function BillingModal({ open, apiEndpoint, t, onClose }: BillingModalProps) {
  const { getToken } = useAuth();
  const [loading, setLoading] = useState<'premium' | 'credits' | null>(null);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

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
            <div className="rounded-lg border border-[rgba(var(--theme-rgb),0.3)] bg-[rgba(var(--theme-rgb),0.04)] p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]">
                    <Sparkles size={18} />
                  </span>
                  <div>
                    <h3 className="m-0 text-sm font-black text-slate-950">{t.premiumPlan}</h3>
                    <p className="m-0 text-xs text-slate-500">{t.premiumPlanDescription}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={loading !== null}
                  onClick={() => void startCheckout('premium')}
                >
                  {loading === 'premium' ? t.loading : t.purchasePremium}
                </Button>
              </div>
            </div>

            {/* Extra credits */}
            <div className="rounded-lg border border-slate-200 bg-white p-4">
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
                  variant="outline"
                  size="sm"
                  disabled={loading !== null}
                  onClick={() => void startCheckout('credits')}
                >
                  {loading === 'credits' ? t.loading : t.purchaseCredits}
                </Button>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
