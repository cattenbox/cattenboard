import { SignIn, SignUp } from '@clerk/clerk-react';
import { readDevE2EAuthBridge } from '@/lib/appAuth';
import type { Messages } from '../i18n';

type AuthPanelProps = {
  mode?: 'sign-in' | 'sign-up';
  routed?: boolean;
  redirectUrl?: string;
  t: Messages;
};

export function sanitizeRedirectUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '/app';
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /^\/\\/.test(trimmed) ||
    trimmed.includes('\\') ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return '/app';
  }
  try {
    const parsed = new URL(trimmed, 'https://example.com');
    if (parsed.origin !== 'https://example.com') {
      return '/app';
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/app';
  }
}

export function AuthPanel({
  mode = 'sign-in',
  routed = false,
  redirectUrl,
  t,
}: AuthPanelProps) {
  const safeRedirectUrl = sanitizeRedirectUrl(redirectUrl);
  const isSignUp = mode === 'sign-up';
  const routingProps = routed
    ? { routing: 'path' as const, path: isSignUp ? '/sign-up' : '/sign-in' }
    : { routing: 'hash' as const };
  const appearance = {
    variables: {
      borderRadius: '10px',
      colorPrimary: 'var(--theme)',
      colorText: '#0f172a',
      colorTextSecondary: '#64748b',
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    },
    elements: {
      card: 'w-full glass-strong',
      footerActionLink: 'font-bold text-slate-900 hover:text-slate-950',
      formButtonPrimary: 'min-h-10 font-bold',
      formFieldInput:
        'min-h-10 border-slate-300 shadow-none focus:border-[color:var(--theme)] focus:ring-2 focus:ring-[rgba(var(--theme-rgb),0.12)]',
      rootBox: 'w-full',
    },
  };

  return (
    <section
      className="mx-auto grid w-full max-w-245 grid-cols-[minmax(0,0.9fr)_minmax(320px,420px)] gap-8 rounded-lg p-6 backdrop-blur max-[680px]:grid-cols-1"
      aria-label={isSignUp ? t.signUp : t.signIn}
    >
      <div className="flex items-center gap-4">
        <img
          className="size-14 rounded-xl shadow"
          src="/assets/cattenbox-icon.png"
          alt=""
          aria-hidden="true"
        />
        <div>
          <h1 className="m-0 text-3xl font-black text-slate-950">
            {t.authBrandTitle}
          </h1>
          <p className="m-0 text-sm text-slate-500">{t.authBrandSubtitle}</p>
        </div>
      </div>
      <div className="grid min-h-[420px] place-items-center">
        {readDevE2EAuthBridge() ? (
          <div
            data-slot="auth-signin-required"
            data-redirect-url={safeRedirectUrl}
            className="glass-strong grid w-full gap-3 rounded-xl p-6 text-center"
          >
            <h2 className="m-0 text-lg font-extrabold text-slate-900 dark:text-slate-100">
              {isSignUp ? t.signUp : t.signIn}
            </h2>
            <p className="m-0 text-sm text-slate-600 dark:text-slate-300">{t.authSetupRequired}</p>
          </div>
        ) : isSignUp ? (
          <SignUp
            {...routingProps}
            appearance={appearance}
            signInUrl="/sign-in"
            forceRedirectUrl={safeRedirectUrl}
          />
        ) : (
          <SignIn
            {...routingProps}
            appearance={appearance}
            signUpUrl="/sign-up"
            forceRedirectUrl={safeRedirectUrl}
          />
        )}
      </div>
    </section>
  );
}
