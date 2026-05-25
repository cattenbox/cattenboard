import { SignInButton, SignUpButton, SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '../i18n';

type ClerkSaveControlsProps = {
  t: Messages;
  busy?: boolean;
  onSave: () => void | Promise<void>;
};

function OnlineSaveButtons({ t, busy, onSave }: ClerkSaveControlsProps) {
  return (
    <Button type="button" variant="outline" className="ghost-button" disabled={busy} onClick={() => void onSave()}>
      {busy ? t.saving : t.save}
    </Button>
  );
}

export function ClerkSaveControls(props: ClerkSaveControlsProps) {
  const { t } = props;

  return (
    <>
      <SignedOut>
        <SignInButton mode="modal">
          <Button type="button" variant="outline" className="ghost-button">
            {t.signIn}
          </Button>
        </SignInButton>
        <SignUpButton mode="modal">
          <Button type="button" variant="outline" className="ghost-button">
            {t.signUp}
          </Button>
        </SignUpButton>
      </SignedOut>
      <SignedIn>
        <OnlineSaveButtons {...props} />
      </SignedIn>
    </>
  );
}

export function ClerkUserMenu() {
  return (
    <SignedIn>
      <UserButton />
    </SignedIn>
  );
}
