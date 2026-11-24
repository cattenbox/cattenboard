import './instrument'; // Sentry must init before any other code
import { StrictMode, useEffect, useState } from 'react';
import { reactErrorHandler } from '@sentry/react';
import { ClerkProvider, useAuth } from '@clerk/clerk-react';
import { enUS, zhCN } from '@clerk/localizations';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { router } from './routeTree';
import { ClerkAppAuthProvider } from './lib/appAuth';
import { applyThemeColor, getInitialThemeColor } from './components/ThemeToggle';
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

function AuthenticatedRouter({ language, onLanguageChange }: {
  language: Language;
  onLanguageChange: (lang: Language) => void;
}) {
  const { isSignedIn } = useAuth();
  const configuredApiEndpoint = import.meta.env.VITE_API_ENDPOINT as string | undefined;
  const apiEndpoint = configuredApiEndpoint?.trim() || window.location.origin;
  const t = messages[language];

  return (
    <RouterProvider
      key={language}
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
  );
}

function UnauthenticatedRouter({ language, onLanguageChange }: {
  language: Language;
  onLanguageChange: (lang: Language) => void;
}) {
  const configuredApiEndpoint = import.meta.env.VITE_API_ENDPOINT as string | undefined;
  const apiEndpoint = configuredApiEndpoint?.trim() || window.location.origin;
  const t = messages[language];

  return (
    <RouterProvider
      key={language}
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
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
