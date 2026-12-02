import { SignInButton, SignUpButton, SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { Button } from '@/components/ui/button';
import { readDevE2EAuthBridge } from '@/lib/appAuth';
import type { Messages } from '../i18n';

type ClerkSaveControlsProps = {
  t: Messages;
  busy?: boolean;
  onSave: () => void | Promise<void>;
};

function OnlineSaveButtons({ t, busy, onSave }: ClerkSaveControlsProps) {
  return (
    <Button type="button" variant="outline" disabled={busy} onClick={() => void onSave()}>
      {busy ? t.saving : t.save}
    </Button>
  );
}

export function ClerkSaveControls(props: ClerkSaveControlsProps) {
  const { t } = props;
  const devBridge = readDevE2EAuthBridge();
  if (devBridge) {
    return devBridge.isSignedIn ? <OnlineSaveButtons {...props} /> : null;
  }

  return (
    <>
      <SignedOut>
        <SignInButton mode="modal">
          <Button type="button" variant="outline">
            {t.signIn}
          </Button>
        </SignInButton>
        <SignUpButton mode="modal">
          <Button type="button" variant="outline">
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
  const devBridge = readDevE2EAuthBridge();
  if (devBridge) {
    return null;
  }

  return (
    <SignedIn>
      <UserButton />
    </SignedIn>
  );
}
