import { useAuth } from '@clerk/clerk-react';
import { createContext, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

/** The slice of Clerk's auth state the app reads. Signed-out values outside Clerk mode. */
export type AppAuth = {
  getToken: (options?: { organizationId?: string; skipCache?: boolean }) => Promise<string | null>;
  /** undefined while Clerk is still restoring the session. */
  isSignedIn: boolean | undefined;
  userId: string | null | undefined;
  orgId: string | null | undefined;
};

/** No-login mode (no VITE_CLERK_PUBLISHABLE_KEY): nobody is signed in and there is never a token. */
export const SIGNED_OUT_APP_AUTH: AppAuth = {
  getToken: async () => null,
  isSignedIn: false,
  orgId: null,
  userId: null,
};

const AppAuthContext = createContext<AppAuth>(SIGNED_OUT_APP_AUTH);

/** Must sit inside <ClerkProvider>. Without it, useAppAuth() reads SIGNED_OUT_APP_AUTH. */
export function ClerkAppAuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const { getToken, isSignedIn, orgId, userId } = useAuth();
  const value = useMemo<AppAuth>(() => ({ getToken, isSignedIn, orgId, userId }), [getToken, isSignedIn, orgId, userId]);
  return <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>;
}

export function useAppAuth(): AppAuth {
  return useContext(AppAuthContext);
}
