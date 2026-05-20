import { SignInButton, SignUpButton, SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { BoardSnapshot } from '../types';

type ClerkSaveControlsProps = {
  t: Messages;
  databaseEndpoint?: string;
  boardId: string;
  snapshot: BoardSnapshot;
};
function OnlineSaveButtons({ t, databaseEndpoint, boardId, snapshot }: ClerkSaveControlsProps) {
  const { getToken } = useAuth();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const boardUrl = buildBoardUrl(databaseEndpoint, boardId);

  const saveBoard = async () => {
    if (!boardUrl) {
      setStatus(t.noDatabase);
      return;
    }

    setBusy(true);
    setStatus(t.saving);
    try {
      const token = await getToken();
      const response = await fetch(boardUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ snapshot }),
      });

      if (!response.ok) throw new Error('Save failed');
      setStatus(t.saved);
    } catch {
      setStatus(t.saveFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="ghost-button" disabled={busy} onClick={saveBoard}>
        {busy ? t.saving : t.save}
      </button>
      {status ? <span className="save-status">{status}</span> : null}
    </>
  );
}

function buildBoardUrl(endpoint?: string, boardId = 'default') {
  if (!endpoint) return undefined;
  return `${endpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`;
}

export function ClerkSaveControls(props: ClerkSaveControlsProps) {
  const { t } = props;

  return (
    <>
      <SignedOut>
        <SignInButton mode="modal">
          <button type="button" className="ghost-button">
            {t.signIn}
          </button>
        </SignInButton>
        <SignUpButton mode="modal">
          <button type="button" className="ghost-button">
            {t.signUp}
          </button>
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
