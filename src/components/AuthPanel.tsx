import { SignIn, SignUp } from '@clerk/clerk-react';
import type { Messages } from '../i18n';

type AuthPanelProps = {
  mode?: 'sign-in' | 'sign-up';
  t: Messages;
};

export function AuthPanel({ mode = 'sign-in', t }: AuthPanelProps) {
  const isSignUp = mode === 'sign-up';

  return (
    <section className="board-home-section auth-panel">
      <div>
        <h2>{isSignUp ? t.signUp : t.signIn}</h2>
        <p className="board-home-status">{t.authSetupRequired}</p>
      </div>
      {isSignUp ? (
        <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" fallbackRedirectUrl="/" />
      ) : (
        <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" fallbackRedirectUrl="/" />
      )}
    </section>
  );
}
