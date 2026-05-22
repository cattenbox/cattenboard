import { SignIn, SignUp } from '@clerk/clerk-react';
import type { Messages } from '../i18n';

type AuthPanelProps = {
  mode?: 'sign-in' | 'sign-up';
  routed?: boolean;
  t: Messages;
};

export function AuthPanel({ mode = 'sign-in', routed = false, t }: AuthPanelProps) {
  const isSignUp = mode === 'sign-up';
  const routingProps = routed ? { routing: 'path' as const, path: isSignUp ? '/sign-up' : '/sign-in' } : { routing: 'hash' as const };
  const appearance = {
    variables: {
      borderRadius: '10px',
      colorPrimary: 'var(--theme)',
      colorText: '#0f172a',
      colorTextSecondary: '#64748b',
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    },
    elements: {
      card: 'auth-clerk-card',
      footer: 'auth-clerk-footer',
      footerActionLink: 'auth-clerk-link',
      formButtonPrimary: 'auth-clerk-primary',
      formFieldInput: 'auth-clerk-input',
      header: 'auth-clerk-header',
      headerSubtitle: 'auth-clerk-subtitle',
      headerTitle: 'auth-clerk-title',
      rootBox: 'auth-clerk-root',
      socialButtonsBlockButton: 'auth-clerk-social',
    },
  };

  return (
    <section className="auth-panel" aria-label={isSignUp ? t.signUp : t.signIn}>
      {isSignUp ? (
        <SignUp {...routingProps} appearance={appearance} signInUrl="/sign-in" forceRedirectUrl="/" />
      ) : (
        <SignIn {...routingProps} appearance={appearance} signUpUrl="/sign-up" forceRedirectUrl="/" />
      )}
    </section>
  );
}
