import { AlertCircle, Loader2, Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { authRoutePageClassName } from '@/features/home/components/homeStyles';
import type { Messages } from '@/i18n';
import { useAppAuth } from '@/lib/appAuth';
import {
  CollaborationApiError,
  redeemShareLink,
  resolveShareLink,
} from './collaborationApi';

export type ShareLinkRedirectPageProps = {
  token: string;
  apiEndpoint?: string;
  authEnabled: boolean;
  t: Messages;
};

type ShareResolveState =
  | { kind: 'loading' }
  | { kind: 'login_required'; boardName: string; role: string }
  | { kind: 'error'; message: string; code?: string };

export function ShareLinkRedirectPage({
  token,
  apiEndpoint,
  authEnabled,
  t,
}: ShareLinkRedirectPageProps) {
  const navigate = useNavigate();
  const { getToken, isSignedIn } = useAppAuth();
  const [state, setState] = useState<ShareResolveState>({ kind: 'loading' });

  useEffect(() => {
    if (authEnabled && isSignedIn === undefined) {
      return;
    }

    let cancelled = false;
    setState({ kind: 'loading' });

    const run = async () => {
      try {
        const resolved = await resolveShareLink(
          { apiEndpoint, getToken: isSignedIn ? getToken : undefined },
          token,
        );
        if (cancelled) return;

        if (resolved.requiresAuth && !isSignedIn) {
          if (authEnabled) {
            const returnPath = `/share/${encodeURIComponent(token)}`;
            void navigate({
              to: '/sign-in',
              search: { redirect: returnPath },
              replace: true,
            });
            return;
          }
          setState({
            kind: 'login_required',
            boardName: resolved.boardName,
            role: resolved.role,
          });
          return;
        }

        const redeemed = await redeemShareLink(
          { apiEndpoint, getToken: isSignedIn ? getToken : undefined },
          token,
        );
        if (cancelled) return;

        void navigate({
          to: '/boards/$boardId',
          params: { boardId: redeemed.boardId },
          search: {
            owner: redeemed.boardOwnerId,
            share: token,
          },
          replace: true,
        });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof CollaborationApiError) {
          if (error.status === 401 || error.code === 'login_required') {
            if (authEnabled) {
              const returnPath = `/share/${encodeURIComponent(token)}`;
              void navigate({
                to: '/sign-in',
                search: { redirect: returnPath },
                replace: true,
              });
              return;
            }
            setState({
              kind: 'login_required',
              boardName: t.appTitle,
              role: error.payload?.role ?? 'editor',
            });
            return;
          }

          setState({
            kind: 'error',
            code: error.code,
            message:
              error.code === 'share_link_revoked' ||
              error.code === 'share_link_expired' ||
              error.code === 'share_link_invalid'
                ? t.publicBoardNotFound
                : error.message || t.publicBoardLoadFailed,
          });
          return;
        }

        setState({
          kind: 'error',
          message: t.publicBoardLoadFailed,
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [apiEndpoint, authEnabled, getToken, isSignedIn, navigate, t.appTitle, t.publicBoardLoadFailed, t.publicBoardNotFound, token]);

  return (
    <main className={authRoutePageClassName} data-slot="share-link-resolver">
      <section className="glass-strong mx-auto grid w-[min(440px,calc(100vw-32px))] gap-4 rounded-xl p-6 text-center">
        {state.kind === 'loading' ? (
          <div className="grid justify-items-center gap-3 py-4">
            <Loader2 size={24} className="animate-spin text-[color:var(--theme)]" />
            <p className="m-0 text-sm font-semibold text-slate-700 dark:text-slate-200">
              {t.loading}
            </p>
          </div>
        ) : state.kind === 'login_required' ? (
          <div className="grid justify-items-center gap-3 py-2" data-slot="share-link-login-required">
            <span className="grid size-11 place-items-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-300">
              <Lock size={20} />
            </span>
            <h1 className="m-0 text-lg font-extrabold text-slate-950 dark:text-slate-50">
              {state.boardName || t.appTitle}
            </h1>
            <p className="m-0 text-sm text-slate-600 dark:text-slate-300">
              {t.authSetupRequired}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="button"
                onClick={() =>
                  void navigate({
                    to: '/sign-in',
                    search: { redirect: `/share/${encodeURIComponent(token)}` },
                  })
                }
              >
                {t.signIn}
              </Button>
              <Button type="button" variant="outline" onClick={() => void navigate({ to: '/' })}>
                {t.backToBoards}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid justify-items-center gap-3 py-2" data-slot="share-link-error">
            <span className="grid size-11 place-items-center rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-300">
              <AlertCircle size={20} />
            </span>
            <p className="m-0 text-sm font-bold text-slate-900 dark:text-slate-100">
              {state.message}
            </p>
            <Button type="button" variant="outline" onClick={() => void navigate({ to: '/' })}>
              {t.backToBoards}
            </Button>
          </div>
        )}
      </section>
    </main>
  );
}
