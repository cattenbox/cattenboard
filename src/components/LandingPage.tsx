import { Link } from '@tanstack/react-router';
import { ArrowRight, BookOpenText, Boxes, CreditCard, Sparkles, UsersRound } from 'lucide-react';
import { motion } from 'motion/react';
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

const spring = { type: 'spring' as const, stiffness: 450, damping: 30 };
const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: { opacity: 1, y: 0 },
};
const fadeIn = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
};

const navLinkClassName =
  'rounded-md px-2 py-1 text-sm font-bold text-slate-700 no-underline transition-colors duration-150 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] max-[480px]:text-xs';

const GITHUB_REPO_URL = 'https://github.com/cattenbox/cattenboard';
const rawDiscordInviteUrl = (import.meta.env.VITE_DISCORD_INVITE_URL as string | undefined)?.trim() ?? '';
const DISCORD_INVITE_URL = rawDiscordInviteUrl.startsWith('https://') ? rawDiscordInviteUrl : '';

export function LandingPage({ authEnabled, isSignedIn, language, t, onLanguageChange }: LandingPageProps) {
  const primaryTo = authEnabled && !isSignedIn ? '/sign-up' : '/app';
  const primaryLabel = isSignedIn ? t.landingOpenApp : t.landingPrimaryCta;
  const secondaryTo = authEnabled && !isSignedIn ? '/sign-in' : '/app';
  const secondarySearch = authEnabled && !isSignedIn ? undefined : { section: 'boards' as const };
  const secondaryLabel = authEnabled && !isSignedIn ? t.signIn : t.landingSecondaryCta;

  return (
    <main className="h-screen overflow-y-auto scroll-smooth bg-white text-slate-950 motion-reduce:scroll-auto">
      {/* Skip to content */}
      <a
        href="#product"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[150] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:shadow-lg"
      >
        {t.landingSkipToContent}
      </a>

      {/* ── Hero ── */}
      <section className="relative isolate min-h-[82svh] overflow-hidden bg-white">
        <img
          className="absolute inset-0 -z-10 h-full w-full object-cover object-center"
          src="/assets/cattenbox-brand-bg.png"
          alt=""
          aria-hidden="true"
          loading="eager"
        />
        <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(255,255,255,0.98)_0%,rgba(255,255,255,0.86)_34%,rgba(255,255,255,0.36)_62%,rgba(255,255,255,0.12)_100%)]" />

        <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-6 py-5 max-[720px]:px-4">
          <Link className="flex min-w-0 items-center gap-3 text-slate-950 no-underline" to="/">
            <img className="size-9 rounded-lg shadow-sm" src="/assets/cattenbox-icon.png" alt="Cattenbox" />
            <span className="text-base font-black tracking-normal max-[480px]:sr-only">{t.authBrandTitle}</span>
          </Link>
          <nav className="flex items-center gap-1" aria-label={t.landingNav}>
            <a className={navLinkClassName} href="#product">
              {t.landingNavProduct}
            </a>
            <a className={navLinkClassName} href="#pricing">
              {t.landingNavPricing}
            </a>
            <a
              className={navLinkClassName}
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.landingNavGithub}
            </a>
            <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
            <ThemeToggle t={t} />
          </nav>
        </header>

        <motion.div
          className="mx-auto grid w-full max-w-7xl gap-9 px-6 pb-12 pt-[clamp(36px,9vh,104px)] max-[720px]:px-4"
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.12 }}
        >
          <div className="max-w-[720px]">
            <motion.h1
              className="m-0 text-[clamp(42px,7vw,88px)] font-black leading-[0.96] tracking-normal text-slate-950 [text-wrap:balance]"
              variants={fadeUp}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            >
              {t.landingHeroTitle}
            </motion.h1>
            <motion.p
              className="mt-6 max-w-[560px] text-[clamp(17px,2vw,22px)] font-semibold leading-8 text-slate-700 [text-wrap:pretty]"
              variants={fadeUp}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            >
              {t.landingHeroSubtitle}
            </motion.p>
            <motion.div
              className="mt-8 flex flex-wrap items-center gap-3"
              variants={fadeUp}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            >
              <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.96 }} transition={spring}>
                <Button asChild size="lg" className="h-11 px-4 text-sm font-black">
                  <Link to={primaryTo}>
                    {primaryLabel}
                    <ArrowRight size={16} />
                  </Link>
                </Button>
              </motion.div>
              <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.96 }} transition={spring}>
                <Button asChild variant="outline" size="lg" className="h-11 px-4 text-sm font-black">
                  <Link to={secondaryTo} search={secondarySearch}>{secondaryLabel}</Link>
                </Button>
              </motion.div>
            </motion.div>
          </div>

          {/* Capability strip */}
          <motion.div
            className="relative max-w-[780px] overflow-hidden rounded-xl border border-slate-200/60 bg-white shadow-[0_8px_32px_rgba(15,23,42,0.06)]"
            variants={fadeIn}
            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.3 }}
          >
            <div className="grid grid-cols-[1fr_1px_1fr_1px_1fr] items-stretch max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_1px_auto_1px_auto]">
              <div className="flex items-start gap-3 p-5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.08)] text-[color:var(--theme)]">
                  <Sparkles size={16} />
                </span>
                <div>
                  <strong className="block text-sm font-black text-slate-950">AI</strong>
                  <span className="text-[13px] leading-5 text-slate-600">{t.landingMetricAi}</span>
                </div>
              </div>
              <div className="bg-slate-100 max-[760px]:h-px max-[760px]:w-full min-[761px]:w-px" aria-hidden="true" />
              <div className="flex items-start gap-3 p-5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.08)] text-[color:var(--theme)]">
                  <Boxes size={16} />
                </span>
                <div>
                  <strong className="block text-sm font-black text-slate-950">{t.landingMetricBoardsValue}</strong>
                  <span className="text-[13px] leading-5 text-slate-600">{t.landingMetricBoards}</span>
                </div>
              </div>
              <div className="bg-slate-100 max-[760px]:h-px max-[760px]:w-full min-[761px]:w-px" aria-hidden="true" />
              <div className="flex items-start gap-3 p-5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.08)] text-[color:var(--theme)]">
                  <CreditCard size={16} />
                </span>
                <div>
                  <strong className="block text-sm font-black text-slate-950">{t.landingMetricBillingValue}</strong>
                  <span className="text-[13px] leading-5 text-slate-600">{t.landingMetricBilling}</span>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      </section>

      {/* ── Features — asymmetric layout ── */}
      <section id="product" className="border-t border-slate-200 bg-white px-6 py-14 max-[720px]:px-4">
        <div className="mx-auto grid max-w-7xl gap-10">
          <div className="flex items-end justify-between gap-6 max-[760px]:grid">
            <div>
              <h2 className="m-0 text-[clamp(28px,4vw,48px)] font-black leading-tight text-slate-950 [text-wrap:balance]">
                {t.landingProductTitle}
              </h2>
              <p className="mt-3 max-w-2xl text-base font-semibold leading-7 text-slate-600 [text-wrap:pretty]">
                {t.landingProductSubtitle}
              </p>
            </div>
            <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.96 }} transition={spring}>
              <Button asChild variant="outline" className="w-fit">
                <Link to="/app">{t.landingOpenApp}</Link>
              </Button>
            </motion.div>
          </div>

          {/* Featured: AI creation — larger, distinct treatment */}
          <motion.article
            className="grid grid-cols-[auto_1fr] items-start gap-5 rounded-xl border border-slate-200 bg-slate-50/50 p-6 max-[620px]:grid-cols-1"
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          >
            <span className="grid size-12 place-items-center rounded-xl bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)]">
              <Sparkles size={22} />
            </span>
            <div className="grid gap-2">
              <h3 className="m-0 text-lg font-black text-slate-950">{t.landingFeatureAiTitle}</h3>
              <p className="m-0 max-w-xl text-sm leading-6 text-slate-600">{t.landingFeatureAiBody}</p>
            </div>
          </motion.article>

          {/* Secondary features — varied treatment */}
          <div className="grid grid-cols-3 gap-3 max-[820px]:grid-cols-1">
            {/* Docs — borderless, tinted background */}
            <motion.article
              className="grid gap-3 rounded-lg bg-slate-50/80 p-4"
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            >
              <BookOpenText size={18} className="text-slate-400" />
              <div className="grid gap-1.5">
                <h3 className="m-0 text-sm font-black text-slate-950">{t.landingFeatureDocsTitle}</h3>
                <p className="m-0 text-[13px] leading-5 text-slate-600">{t.landingFeatureDocsBody}</p>
              </div>
            </motion.article>

            {/* Canvas — bordered, white bg */}
            <motion.article
              className="grid gap-3 rounded-lg border border-slate-200/80 p-4"
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.08 }}
            >
              <Boxes size={18} className="text-[color:var(--theme)] opacity-50" />
              <div className="grid gap-1.5">
                <h3 className="m-0 text-sm font-black text-slate-950">{t.landingFeatureCanvasTitle}</h3>
                <p className="m-0 text-[13px] leading-5 text-slate-600">{t.landingFeatureCanvasBody}</p>
              </div>
            </motion.article>

            {/* Team — borderless, tinted background */}
            <motion.article
              className="grid gap-3 rounded-lg bg-slate-50/80 p-4"
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.16 }}
            >
              <UsersRound size={18} className="text-slate-400" />
              <div className="grid gap-1.5">
                <h3 className="m-0 text-sm font-black text-slate-950">{t.landingFeatureTeamTitle}</h3>
                <p className="m-0 text-[13px] leading-5 text-slate-600">{t.landingFeatureTeamBody}</p>
              </div>
            </motion.article>
          </div>
        </div>
      </section>

      {/* ── Pricing ── */}
      <section id="pricing" className="border-t border-slate-200 bg-slate-950 px-6 py-14 text-white max-[720px]:px-4">
        <motion.div
          className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_minmax(260px,420px)] items-center gap-8 max-[820px]:grid-cols-1"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        >
          <div>
            <h2 className="m-0 text-[clamp(28px,4vw,48px)] font-black leading-tight [text-wrap:balance]">
              {t.landingBillingTitle}
            </h2>
            <p className="mt-3 max-w-2xl text-base font-semibold leading-7 text-slate-300 [text-wrap:pretty]">
              {t.landingBillingSubtitle}
            </p>
          </div>
          <div className="grid gap-3 rounded-lg border border-white/10 bg-white/10 p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-black text-slate-200">{t.freeTier}</span>
              <span className="rounded-md bg-white/12 px-2 py-1 text-xs font-black text-white">10 free</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-black text-slate-200">{t.premiumPlan}</span>
              <span className="rounded-md bg-[color:var(--theme)] px-2 py-1 text-xs font-black text-white">$8/mo</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-black text-slate-200">{t.extraCreditsPack}</span>
              <span className="rounded-md bg-white/12 px-2 py-1 text-xs font-black text-white">$2</span>
            </div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-400">
              <CreditCard size={16} />
              {t.landingBillingNote}
            </div>
          </div>
        </motion.div>
      </section>

      {/* ── Footer ── */}
      <footer className="border-t border-slate-200 bg-white px-6 py-8 max-[720px]:px-4">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 max-[620px]:flex-col max-[620px]:text-center">
          <div className="flex items-center gap-3">
            <img className="size-6 rounded-md" src="/assets/cattenbox-icon.png" alt="Cattenbox" />
            <span className="text-sm font-semibold text-slate-500">{t.landingFooterTagline}</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-slate-400 hover:text-slate-600"
            >
              {t.landingNavGithub}
            </a>
            {DISCORD_INVITE_URL ? (
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-slate-400 hover:text-slate-600"
              >
                {t.landingDiscord}
              </a>
            ) : null}
            <a href="/terms.html" className="text-xs text-slate-400 hover:text-slate-600">{t.landingTerms}</a>
            <a href="/privacy.html" className="text-xs text-slate-400 hover:text-slate-600">{t.landingPrivacy}</a>
            <a href="/aup.html" className="text-xs text-slate-400 hover:text-slate-600">{t.landingAup}</a>
            <a href="mailto:support@cattenbox.com" className="text-xs text-slate-400 hover:text-slate-600">{t.landingContact}</a>
            <span className="text-xs text-slate-400">{t.landingFooterCopyright}</span>
          </div>
        </div>
      </footer>
    </main>
  );
}
