import { Link } from '@tanstack/react-router';
import { ArrowRight, BookOpenText, Boxes, CreditCard, Sparkles, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { Messages } from '@/i18n';
import type { Language } from '@/types';

type LandingPageProps = {
  authEnabled: boolean;
  isSignedIn?: boolean;
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
};

const featureItems = [
  { icon: Sparkles, titleKey: 'landingFeatureAiTitle', bodyKey: 'landingFeatureAiBody' },
  { icon: BookOpenText, titleKey: 'landingFeatureDocsTitle', bodyKey: 'landingFeatureDocsBody' },
  { icon: Boxes, titleKey: 'landingFeatureCanvasTitle', bodyKey: 'landingFeatureCanvasBody' },
  { icon: UsersRound, titleKey: 'landingFeatureTeamTitle', bodyKey: 'landingFeatureTeamBody' },
] as const;

export function LandingPage({ authEnabled, isSignedIn, language, t, onLanguageChange }: LandingPageProps) {
  const primaryTo = authEnabled && !isSignedIn ? '/sign-up' : '/app';
  const primaryLabel = isSignedIn ? t.landingOpenApp : t.landingPrimaryCta;
  const secondaryTo = authEnabled && !isSignedIn ? '/sign-in' : '/app';
  const secondarySearch = authEnabled && !isSignedIn ? undefined : { section: 'boards' as const };
  const secondaryLabel = authEnabled && !isSignedIn ? t.signIn : t.landingSecondaryCta;

  return (
    <main className="h-screen overflow-auto bg-white text-slate-950">
      <section className="relative isolate min-h-[82svh] overflow-hidden bg-white">
        <img
          className="absolute inset-0 -z-10 h-full w-full object-cover object-center"
          src="/assets/cattenbox-brand-bg.png"
          alt=""
          aria-hidden="true"
        />
        <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(255,255,255,0.98)_0%,rgba(255,255,255,0.86)_34%,rgba(255,255,255,0.36)_62%,rgba(255,255,255,0.12)_100%)]" />
        <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-6 py-5 max-[720px]:px-4">
          <Link className="flex min-w-0 items-center gap-3 text-slate-950 no-underline" to="/">
            <img className="size-9 rounded-lg shadow-sm" src="/assets/cattenbox-icon.png" alt="" aria-hidden="true" />
            <span className="text-base font-black tracking-normal">{t.authBrandTitle}</span>
          </Link>
          <nav className="flex items-center gap-2" aria-label={t.landingNav}>
            <a className="px-2 text-sm font-bold text-slate-700 no-underline hover:text-slate-950 max-[620px]:hidden" href="#product">
              {t.landingNavProduct}
            </a>
            <a className="px-2 text-sm font-bold text-slate-700 no-underline hover:text-slate-950 max-[620px]:hidden" href="#pricing">
              {t.landingNavPricing}
            </a>
            <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
            <ThemeToggle t={t} />
          </nav>
        </header>

        <div className="mx-auto grid w-full max-w-7xl gap-9 px-6 pb-12 pt-[clamp(36px,9vh,104px)] max-[720px]:px-4">
          <div className="max-w-[720px]">
            <h1 className="m-0 text-[clamp(42px,7vw,88px)] font-black leading-[0.96] tracking-normal text-slate-950">
              {t.landingHeroTitle}
            </h1>
            <p className="mt-6 max-w-[560px] text-[clamp(17px,2vw,22px)] font-semibold leading-8 text-slate-700">
              {t.landingHeroSubtitle}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild size="lg" className="h-11 px-4 text-sm font-black">
                <Link to={primaryTo}>
                  {primaryLabel}
                  <ArrowRight size={16} />
                </Link>
              </Button>
              <Button asChild variant="outline" size="lg" className="h-11 px-4 text-sm font-black">
                <Link to={secondaryTo} search={secondarySearch}>{secondaryLabel}</Link>
              </Button>
            </div>
          </div>

          <div className="grid max-w-[780px] grid-cols-3 gap-3 max-[760px]:grid-cols-1">
            <div className="rounded-lg border border-white/70 bg-white/76 p-3 shadow-sm backdrop-blur">
              <strong className="block text-2xl font-black">AI</strong>
              <span className="text-sm font-semibold text-slate-600">{t.landingMetricAi}</span>
            </div>
            <div className="rounded-lg border border-white/70 bg-white/76 p-3 shadow-sm backdrop-blur">
              <strong className="block text-2xl font-black">{t.landingMetricBoardsValue}</strong>
              <span className="text-sm font-semibold text-slate-600">{t.landingMetricBoards}</span>
            </div>
            <div className="rounded-lg border border-white/70 bg-white/76 p-3 shadow-sm backdrop-blur">
              <strong className="block text-2xl font-black">{t.landingMetricBillingValue}</strong>
              <span className="text-sm font-semibold text-slate-600">{t.landingMetricBilling}</span>
            </div>
          </div>
        </div>
      </section>

      <section id="product" className="border-t border-slate-200 bg-white px-6 py-14 max-[720px]:px-4">
        <div className="mx-auto grid max-w-7xl gap-7">
          <div className="flex items-end justify-between gap-6 max-[760px]:grid">
            <div>
              <h2 className="m-0 text-[clamp(28px,4vw,48px)] font-black leading-tight text-slate-950">{t.landingProductTitle}</h2>
              <p className="mt-3 max-w-2xl text-base font-semibold leading-7 text-slate-600">{t.landingProductSubtitle}</p>
            </div>
            <Button asChild variant="outline" className="w-fit">
              <Link to="/app">{t.landingOpenApp}</Link>
            </Button>
          </div>

          <div className="grid grid-cols-4 gap-3 max-[980px]:grid-cols-2 max-[620px]:grid-cols-1">
            {featureItems.map((item) => {
              const Icon = item.icon;
              return (
                <article key={item.titleKey} className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                  <span className="grid size-10 place-items-center rounded-lg bg-white text-[color:var(--theme)] shadow-sm">
                    <Icon size={19} />
                  </span>
                  <div className="grid gap-2">
                    <h3 className="m-0 text-base font-black text-slate-950">{t[item.titleKey]}</h3>
                    <p className="m-0 text-sm leading-6 text-slate-600">{t[item.bodyKey]}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section id="pricing" className="border-t border-slate-200 bg-slate-950 px-6 py-14 text-white max-[720px]:px-4">
        <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_minmax(260px,420px)] items-center gap-8 max-[820px]:grid-cols-1">
          <div>
            <h2 className="m-0 text-[clamp(28px,4vw,48px)] font-black leading-tight">{t.landingBillingTitle}</h2>
            <p className="mt-3 max-w-2xl text-base font-semibold leading-7 text-slate-300">{t.landingBillingSubtitle}</p>
          </div>
          <div className="grid gap-3 rounded-lg border border-white/10 bg-white/8 p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-black text-slate-200">{t.freeTier}</span>
              <span className="rounded-md bg-white px-2 py-1 text-xs font-black text-slate-950">10</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-black text-slate-200">{t.premiumPlan}</span>
              <span className="rounded-md bg-cyan-300 px-2 py-1 text-xs font-black text-slate-950">{t.unlimitedUsage}</span>
            </div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-300">
              <CreditCard size={16} />
              {t.landingBillingMock}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
