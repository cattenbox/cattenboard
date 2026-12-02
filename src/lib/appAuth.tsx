import { useAuth, useUser } from '@clerk/clerk-react';
import { createContext, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

/** The slice of Clerk's auth state the app reads. Signed-out values outside Clerk mode. */
export type AppAuth = {
  getToken: (options?: { organizationId?: string; skipCache?: boolean }) => Promise<string | null>;
  /** undefined while Clerk is still restoring the session. */
  isSignedIn: boolean | undefined;
  userId: string | null | undefined;
  orgId: string | null | undefined;
  displayName?: string | null;
  avatarUrl?: string | null;
};

/** Dev-only E2E test harness auth injection contract (tree-shaken in production builds). */
export type DevE2EAuthBridge = {
  authEnabled?: boolean;
  isSignedIn: boolean;
  userId: string | null;
  orgId?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  apiEndpoint?: string;
  token?: string | null;
};

declare global {
  interface Window {
    __WHITEBOARD_E2E_AUTH__?: DevE2EAuthBridge;
  }
}

export function readDevE2EAuthBridge(): DevE2EAuthBridge | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const bridge = window.__WHITEBOARD_E2E_AUTH__;
  if (!bridge || typeof bridge !== 'object') return null;
  return bridge;
}

/** No-login mode (no VITE_CLERK_PUBLISHABLE_KEY): nobody is signed in and there is never a token. */
export const SIGNED_OUT_APP_AUTH: AppAuth = {
  getToken: async () => null,
  isSignedIn: false,
  orgId: null,
  userId: null,
  displayName: null,
  avatarUrl: null,
};

const AppAuthContext = createContext<AppAuth>(SIGNED_OUT_APP_AUTH);

/** Must sit inside <ClerkProvider>. Without it, useAppAuth() reads SIGNED_OUT_APP_AUTH. */
export function ClerkAppAuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const { getToken, isSignedIn, orgId, userId } = useAuth();
  const { user } = useUser();
  const displayName =
    user?.fullName?.trim() ||
    user?.username?.trim() ||
    user?.primaryEmailAddress?.emailAddress ||
    null;
  const avatarUrl = user?.imageUrl ?? null;

  const value = useMemo<AppAuth>(
    () => ({ getToken, isSignedIn, orgId, userId, displayName, avatarUrl }),
    [getToken, isSignedIn, orgId, userId, displayName, avatarUrl],
  );
  return <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>;
}

/** Provides an explicit AppAuth value (used by dev-only multi-user E2E harness). */
export function StaticAppAuthProvider({
  value,
  children,
}: {
  value: AppAuth;
  children: ReactNode;
}): JSX.Element {
  return <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>;
}

export function useAppAuth(): AppAuth {
  return useContext(AppAuthContext);
}
