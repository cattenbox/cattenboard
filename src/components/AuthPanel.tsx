import { SignIn } from '@clerk/clerk-react';
import type { Messages } from '../i18n';

type AuthPanelProps = {
  t: Messages;
};

export function AuthPanel({ t }: AuthPanelProps) {
  return (
    <section className="board-home-section auth-panel">
      <div>
        <h2>{t.signIn}</h2>
        <p className="board-home-status">{t.authSetupRequired}</p>
      </div>
      <SignIn routing="hash" signUpUrl="#/sign-up" />
    </section>
  );
}
