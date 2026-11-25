import * as Sentry from '@sentry/react';
import { tanstackRouterBrowserTracingIntegration } from '@sentry/react';
import { router } from './routeTree';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,

  sendDefaultPii: true,

  integrations: [
    tanstackRouterBrowserTracingIntegration(router),
    Sentry.replayIntegration({
      maskAllText: true,
      blockAllMedia: true,
    }),
  ],

  // Tracing — lower in production
  tracesSampleRate: import.meta.env.PROD ? 0.1 : 1.0,
  tracePropagationTargets: [
    'localhost',
    /^\//,
    ...(typeof window !== 'undefined' ? [window.location.origin] : []),
    /^https:\/\/whiteboard\.cattenbox\.com/,
  ],

  // Session Replay
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
});
