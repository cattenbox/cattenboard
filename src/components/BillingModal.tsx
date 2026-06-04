import { useAuth } from '@clerk/clerk-react';
import { Check, Coins, CreditCard, Crown, ExternalLink, Gauge, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
} from '@/features/home/components/homeStyles';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import type { BillingStatus } from '@/types';

type BillingModalProps = {
  apiEndpoint?: string;
  open: boolean;
  t: Messages;
  onClose: () => void;
};

type CheckoutPlan = 'premium' | 'credits';

const developerTools = [
  {
    name: 'Lemon Squeezy',
    href: 'https://www.lemonsqueezy.com/reporting/merchant-of-record',
    tone: 'bg-emerald-500/12 text-emerald-700',
    copyKey: 'developerToolMor',
  },
  {
    name: 'Paddle',
    href: 'https://www.paddle.com/',
    tone: 'bg-cyan-500/12 text-cyan-700',
    copyKey: 'developerToolMor',
  },
  {
    name: 'Stripe',
    href: 'https://stripe.com/payments',
    tone: 'bg-indigo-500/12 text-indigo-700',
    copyKey: 'developerToolStripe',
  },
  {
    name: '爱发电 / AFDian',
    href: 'https://www.afdian.com/',
    tone: 'bg-rose-500/12 text-rose-700',
    copyKey: 'developerToolCreator',
  },
  {
    name: 'XorPay',
    href: 'https://xorpay.com/',
    tone: 'bg-amber-500/12 text-amber-700',
    copyKey: 'developerToolChina',
  },
  {
    name: 'PAYJS',
    href: 'https://payjs.cn/docs/',
    tone: 'bg-slate-500/12 text-slate-700',
    copyKey: 'developerToolChina',
  },
] as const;

const confettiPieces = [
  'left-[18%] top-[18%] bg-cyan-400',
  'left-[31%] top-[11%] bg-emerald-400',
  'left-[48%] top-[16%] bg-amber-400',
  'left-[63%] top-[10%] bg-rose-400',
  'left-[78%] top-[20%] bg-indigo-400',
  'left-[86%] top-[34%] bg-cyan-500',
  'left-[12%] top-[38%] bg-amber-500',
  'left-[38%] top-[28%] bg-rose-500',
];

export function BillingModal({ apiEndpoint, open, t, onClose }: BillingModalProps) {
  const { getToken } = useAuth();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [status, setStatus] = useState<BillingStatus>();
  const [loading, setLoading] = useState(false);
  const [checkoutPlan, setCheckoutPlan] = useState<CheckoutPlan | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);

  const totalCredits = (status?.aiLimit ?? 10) + (status?.extraCredits ?? 0);
  const remainingCredits = status?.isPremium ? Number.POSITIVE_INFINITY : Math.max(0, totalCredits - (status?.aiCount ?? 0));
  const progressPercent = status?.isPremium ? 100 : Math.min(100, totalCredits > 0 ? ((status?.aiCount ?? 0) / totalCredits) * 100 : 0);
  const usageLabel = status?.isPremium
    ? t.unlimitedUsage
    : `${status?.aiCount ?? 0} / ${totalCredits} ${t.generationsUsed}`;

  const planCards = useMemo(
    () => [
      {
        id: 'free',
        icon: Gauge,
        title: t.freeTier,
        description: t.freeTierDescription,
        meta: '10',
        action: usageLabel,
        disabled: true,
      },
      {
        id: 'premium',
        icon: Crown,
        title: t.premiumPlan,
        description: t.premiumPlanDescription,
        meta: t.unlimitedUsage,
        action: status?.isPremium ? t.active : t.purchasePremium,
        disabled: status?.isPremium || checkoutPlan !== null,
      },
      {
        id: 'credits',
        icon: Coins,
        title: t.extraCreditsPack,
        description: t.extraCreditsDescription,
        meta: '+20',
        action: t.purchaseCredits,
        disabled: Boolean(status?.isPremium) || checkoutPlan !== null,
      },
    ],
    [
      checkoutPlan,
      status,
      t.active,
      t.extraCreditsDescription,
      t.extraCreditsPack,
      t.freeTier,
      t.freeTierDescription,
      t.generate,
      t.loading,
      t.premiumPlan,
      t.premiumPlanDescription,
      t.purchaseCredits,
      t.purchasePremium,
      t.unlimitedUsage,
      usageLabel,
    ],
  );

  useEffect(() => {
    if (!open) return undefined;

    const controller = new AbortController();
    const loadStatus = async () => {
      if (!endpoint) {
        showToast(t.noDatabase, 'error');
        return;
      }

      setLoading(true);
      try {
        const token = await getToken();
        const response = await fetch(`${endpoint}/billing/status`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Billing status failed');

        const data = (await response.json()) as { status?: BillingStatus };
        if (data.status) setStatus(data.status);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        showToast(t.billingLoadFailed, 'error');
      } finally {
        setLoading(false);
      }
    };

    void loadStatus();
    return () => controller.abort();
  }, [endpoint, getToken, open, t.billingLoadFailed, t.noDatabase]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const checkout = async (plan: CheckoutPlan) => {
    if (!endpoint) {
      showToast(t.noDatabase, 'error');
      return;
    }

    setCheckoutPlan(plan);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/billing/checkout-mock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan }),
      });
      if (!response.ok) throw new Error('Checkout failed');

      const data = (await response.json()) as { status?: BillingStatus };
      if (data.status) setStatus(data.status);
      setShowConfetti(true);
      window.setTimeout(() => setShowConfetti(false), 1200);
      showToast(t.checkoutSuccess, 'success');
    } catch {
      showToast(t.checkoutFailed, 'error');
    } finally {
      setCheckoutPlan(null);
    }
  };

  if (!open) return null;

  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section
        className={`${modalPanelClassName} relative w-[min(980px,calc(100vw-32px))] gap-5 overflow-hidden p-0`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="billing-modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {showConfetti ? (
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
            {confettiPieces.map((className, index) => (
              <span
                key={className}
                className={`absolute size-2 animate-bounce rounded-[2px] ${className}`}
                style={{ animationDelay: `${index * 80}ms`, animationDuration: '900ms' }}
              />
            ))}
          </div>
        ) : null}

        <div className="grid gap-5 p-5">
          <div className={modalHeaderClassName}>
            <div className="grid gap-1">
              <h2 className="m-0 text-xl font-black text-slate-950 dark:text-white" id="billing-modal-title">
                {t.pricingTitle}
              </h2>
              <p className="m-0 max-w-2xl text-sm leading-5 text-slate-500 dark:text-slate-400">
                {t.pricingSubtitle}
              </p>
            </div>
            <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close} onClick={onClose}>
              <X size={16} />
            </Button>
          </div>

          <div className="grid gap-3 rounded-lg border border-slate-200/70 bg-white/80 p-4 dark:border-slate-800 dark:bg-slate-950/55">
            <div className="flex items-center justify-between gap-3 text-sm font-bold text-slate-700 dark:text-slate-200">
              <span className="inline-flex items-center gap-2">
                <Sparkles size={16} className="text-cyan-600" />
                {usageLabel}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {status?.isPremium
                  ? t.active
                  : `${Number.isFinite(remainingCredits) ? remainingCredits : 0} ${t.creditsRemaining}`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-emerald-500 to-amber-400 transition-[width] duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {loading ? <p className="m-0 text-xs font-semibold text-slate-500">{t.loading}</p> : null}
          </div>

          <div className="grid grid-cols-3 gap-3 max-[820px]:grid-cols-1">
            {planCards.map((plan) => {
              const Icon = plan.icon;
              const isCheckoutPlan = checkoutPlan === plan.id;
              const isPurchasable = plan.id === 'premium' || plan.id === 'credits';

              return (
                <article
                  key={plan.id}
                  className="grid min-h-[210px] content-between gap-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-950/55"
                >
                  <div className="grid gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="grid size-9 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)]">
                        <Icon size={18} />
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-black text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {plan.meta}
                      </span>
                    </div>
                    <div className="grid gap-1">
                      <h3 className="m-0 text-base font-black text-slate-950 dark:text-white">{plan.title}</h3>
                      <p className="m-0 text-sm leading-5 text-slate-500 dark:text-slate-400">{plan.description}</p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant={plan.id === 'premium' ? 'default' : 'outline'}
                    disabled={plan.disabled}
                    onClick={() => {
                      if (isPurchasable) void checkout(plan.id as CheckoutPlan);
                    }}
                  >
                    {status?.isPremium && plan.id === 'premium' ? <Check size={15} /> : <CreditCard size={15} />}
                    {isCheckoutPlan ? t.mockCheckout : plan.action}
                  </Button>
                </article>
              );
            })}
          </div>

          <section className="grid gap-3">
            <div className="grid gap-1">
              <h3 className="m-0 text-base font-black text-slate-950 dark:text-white">{t.developerToolsTitle}</h3>
              <p className="m-0 text-sm leading-5 text-slate-500 dark:text-slate-400">{t.developerToolsSubtitle}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 max-[680px]:grid-cols-1">
              {developerTools.map((tool) => (
                <a
                  key={tool.name}
                  className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left no-underline transition-colors hover:border-[rgba(var(--theme-rgb),0.36)] hover:bg-[rgba(var(--theme-rgb),0.05)] dark:border-slate-800 dark:bg-slate-950/55"
                  href={tool.href}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-sm font-black text-slate-950 dark:text-white">{tool.name}</span>
                    <span className="line-clamp-2 text-xs leading-4 text-slate-500 dark:text-slate-400">
                      {t[tool.copyKey]}
                    </span>
                  </span>
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${tool.tone}`}>
                    <ExternalLink size={14} />
                  </span>
                </a>
              ))}
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
