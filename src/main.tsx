import { StrictMode, useEffect, useState } from 'react';
import { ClerkProvider } from '@clerk/clerk-react';
import { enUS, zhCN } from '@clerk/localizations';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { applyThemeColor, getInitialThemeColor } from './components/ThemeToggle';
import { getInitialLanguage } from './i18n';
import './tailwind.css';
import type { Language } from './types';

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 30, // 30 seconds
      gcTime: 1000 * 60 * 5, // 5 minutes
    },
  },
});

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

  const app = (
    <BrowserRouter>
      <App authEnabled={Boolean(clerkPublishableKey)} language={language} onLanguageChange={setLanguage} />
    </BrowserRouter>
  );

  if (!clerkPublishableKey) return app;

  return (
    <ClerkProvider
      publishableKey={clerkPublishableKey}
      localization={localization}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/app"
      signUpFallbackRedirectUrl="/app"
    >
      {app}
    </ClerkProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
