import './instrument'; // Sentry must init before any other code
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { reactErrorHandler } from '@sentry/react';
import { ClerkProvider, useAuth } from '@clerk/clerk-react';
import { enUS, zhCN } from '@clerk/localizations';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { router } from './routeTree';
import {
  ClerkAppAuthProvider,
  readDevE2EAuthBridge,
  StaticAppAuthProvider,
  useAppAuth,
  type AppAuth,
  type DevE2EAuthBridge,
} from './lib/appAuth';
import {
  captureAttributionFromLocation,
  identifyAttributedUserOnce,
  reportBrowserVisitOnce,
} from './lib/attribution';
import { applyThemeColor, getInitialThemeColor } from './components/ThemeToggle';
import { WorkspaceViewportProvider } from './hooks/useWorkspaceViewport';
import { getInitialLanguage } from './i18n';
import { messages } from './i18n';
import './tailwind.css';
import type { Language } from './types';

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;
const authEnabled = Boolean(clerkPublishableKey);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 30,
      gcTime: 1000 * 60 * 5,
    },
  },
});

function resolveDefaultApiEndpoint(override?: string) {
  if (override?.trim()) return override.trim();
  const configuredApiEndpoint = import.meta.env.VITE_API_ENDPOINT as string | undefined;
  return configuredApiEndpoint?.trim() || `${window.location.origin}/api`;
}

// Capture ?ref= / ?utm_* immediately on initial script load before any client-side redirects.
if (typeof window !== 'undefined') {
  captureAttributionFromLocation({
    search: window.location.search,
    pathname: window.location.pathname,
    host: window.location.host,
    referrer: document.referrer || '',
    storage: window.localStorage,
  });
}

function AttributionTracker({ apiEndpoint }: { apiEndpoint: string }) {
  const { isSignedIn, userId, getToken } = useAppAuth();

  useEffect(() => {
    void reportBrowserVisitOnce(apiEndpoint);
  }, [apiEndpoint]);

  useEffect(() => {
    if (!isSignedIn || !userId) return;
    void identifyAttributedUserOnce({ apiEndpoint, userId, getToken });
  }, [apiEndpoint, getToken, isSignedIn, userId]);

  return null;
}

function AuthenticatedRouter({ language, onLanguageChange }: {
  language: Language;
  onLanguageChange: (lang: Language) => void;
}) {
  const { isSignedIn } = useAuth();
  const apiEndpoint = resolveDefaultApiEndpoint();
  const t = messages[language];

  useEffect(() => {
    void router.invalidate();
  }, [language]);

  return (
    <>
      <AttributionTracker apiEndpoint={apiEndpoint} />
      <RouterProvider
        router={router}
        context={{
          authEnabled,
          apiEndpoint,
          language,
          t,
          isSignedIn,
          onLanguageChange,
        }}
      />
    </>
  );
}

function DevBridgeRouter({
  bridge,
  language,
  onLanguageChange,
}: {
  bridge: DevE2EAuthBridge;
  language: Language;
  onLanguageChange: (lang: Language) => void;
}) {
  const apiEndpoint = resolveDefaultApiEndpoint(bridge.apiEndpoint);
  const t = messages[language];
  const bridgeAuthEnabled = bridge.authEnabled ?? true;

  const authValue = useMemo<AppAuth>(
    () => ({
      getToken: async () => bridge.token ?? null,
      isSignedIn: bridge.isSignedIn,
      userId: bridge.userId,
      orgId: bridge.orgId ?? null,
      displayName: bridge.displayName ?? null,
      avatarUrl: bridge.avatarUrl ?? null,
    }),
    [bridge],
  );

  useEffect(() => {
    void router.invalidate();
  }, [language]);

  return (
    <StaticAppAuthProvider value={authValue}>
      <AttributionTracker apiEndpoint={apiEndpoint} />
      <RouterProvider
        router={router}
        context={{
          authEnabled: bridgeAuthEnabled,
          apiEndpoint,
          language,
          t,
          isSignedIn: bridge.isSignedIn,
          onLanguageChange,
        }}
      />
    </StaticAppAuthProvider>
  );
}

function UnauthenticatedRouter({ language, onLanguageChange }: {
  language: Language;
  onLanguageChange: (lang: Language) => void;
}) {
  const apiEndpoint = resolveDefaultApiEndpoint();
  const t = messages[language];

  useEffect(() => {
    void router.invalidate();
  }, [language]);

  return (
    <RouterProvider
      router={router}
      context={{
        authEnabled: false,
        apiEndpoint,
        language,
        t,
        isSignedIn: undefined,
        onLanguageChange,
      }}
    />
  );
}

function Root() {
  const [language, setLanguage] = useState<Language>(() => getInitialLanguage());
  const localization = language === 'zh' ? zhCN : enUS;

  useEffect(() => {
    applyThemeColor(getInitialThemeColor());
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    localStorage.setItem('whiteboard-language', language);
  }, [language]);

  if (!clerkPublishableKey) {
    const devBridge = readDevE2EAuthBridge();
    if (devBridge) {
      return <DevBridgeRouter bridge={devBridge} language={language} onLanguageChange={setLanguage} />;
    }
    return <UnauthenticatedRouter language={language} onLanguageChange={setLanguage} />;
  }

  return (
    <ClerkProvider
      publishableKey={clerkPublishableKey}
      localization={localization}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/app"
      signUpFallbackRedirectUrl="/app"
    >
      <ClerkAppAuthProvider>
        <AuthenticatedRouter language={language} onLanguageChange={setLanguage} />
      </ClerkAppAuthProvider>
    </ClerkProvider>
  );
}

createRoot(document.getElementById('root')!, {
  onUncaughtError: reactErrorHandler(),
  onCaughtError: reactErrorHandler(),
  onRecoverableError: reactErrorHandler(),
}).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <WorkspaceViewportProvider>
        <Root />
      </WorkspaceViewportProvider>
    </QueryClientProvider>
  </StrictMode>,
);
