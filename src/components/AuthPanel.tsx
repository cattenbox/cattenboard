import { SignIn, SignUp } from '@clerk/clerk-react';
import type { Messages } from '../i18n';

type AuthPanelProps = {
  mode?: 'sign-in' | 'sign-up';
  routed?: boolean;
  t: Messages;
};

export function AuthPanel({
  mode = 'sign-in',
  routed = false,
  t,
}: AuthPanelProps) {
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
      card: 'w-full border border-[color:var(--line)] bg-white/95 shadow-sm backdrop-blur-md',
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
        {isSignUp ? (
          <SignUp
            {...routingProps}
            appearance={appearance}
            signInUrl="/sign-in"
            forceRedirectUrl="/app"
          />
        ) : (
          <SignIn
            {...routingProps}
            appearance={appearance}
            signUpUrl="/sign-up"
            forceRedirectUrl="/app"
          />
        )}
      </div>
    </section>
  );
}
