import { Skeleton } from '@/components/ui/skeleton';
import type { BoardHomeProps, HomeViewMode } from '../types';
import {
  appShellClassName,
  brandMarkClassName,
  cardActionsClassName,
  cardAsTileClassName,
  cardClassName,
  cardContentClassName,
  contentClassName,
  generationPageClassName,
  homeHeaderClassName,
  mainClassName,
  quickActionCardClassName,
  quickActionCopyClassName,
  quickActionGridClassName,
  quickActionsSectionClassName,
  railBrandClassName,
  railNavClassName,
  railSpacerClassName,
  sectionClassName,
  sidebarClassName,
} from './homeStyles';

export function BoardCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  const isCards = viewMode === 'cards';

  return (
    <>
      {Array.from({ length: isCards ? 3 : 4 }).map((_, index) => (
        <article key={index} className={`${isCards ? cardAsTileClassName : cardClassName} pointer-events-none`} aria-hidden="true">
          {isCards ? <Skeleton className="aspect-[1.68/1] w-full max-w-[360px] rounded-lg border border-slate-200" /> : null}
          <div className={isCards ? 'grid w-full min-w-0 gap-2' : 'grid min-w-0 flex-1 gap-2'}>
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <div className={isCards ? cardActionsClassName : 'flex items-center gap-2'}>
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="size-9 rounded-lg" />
          </div>
        </article>
      ))}
    </>
  );
}

export function AgentCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  const isCards = viewMode === 'cards';

  return (
    <>
      {Array.from({ length: isCards ? 3 : 4 }).map((_, index) => (
        <article key={index} className={`${isCards ? cardAsTileClassName : cardClassName} pointer-events-none`} aria-hidden="true">
          {isCards ? <Skeleton className="aspect-[1.68/1] w-full max-w-[360px] rounded-lg border border-slate-200" /> : null}
          <div className={`${cardContentClassName} w-full`}>
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-3/4" />
          </div>
          {isCards ? (
            <div className={cardActionsClassName}>
              <Skeleton className="h-8 w-28 rounded-lg" />
              <Skeleton className="size-9 rounded-lg" />
            </div>
          ) : (
            <Skeleton className="size-9 shrink-0 rounded-lg" />
          )}
        </article>
      ))}
    </>
  );
}

export function HomeLoadingShell({ t }: Pick<BoardHomeProps, 't'>) {
  return (
    <div className={`${appShellClassName} pointer-events-none`} role="status" aria-live="polite" aria-busy="true">
      <aside className={sidebarClassName} aria-hidden="true">
        <div className={railBrandClassName}>
          <div className={brandMarkClassName} />
        </div>
        <div className={`${railNavClassName} mt-4`}>
          <Skeleton className="size-10 rounded-lg bg-[rgba(var(--theme-rgb),0.14)]" />
          <Skeleton className="size-10 rounded-lg" />
          <Skeleton className="size-10 rounded-lg" />
          <Skeleton className="size-10 rounded-lg" />
        </div>
        <div className={railSpacerClassName} />
        <Skeleton className="size-10 rounded-lg" />
      </aside>

      <div className={mainClassName}>
        <header className={homeHeaderClassName}>
          <div className="grid gap-2">
            <Skeleton className="h-3 w-28 rounded-lg" />
            <Skeleton className="h-4 w-52 rounded-lg" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="size-9 rounded-full" />
          </div>
        </header>
        <div className={contentClassName}>
          <div className={generationPageClassName}>
            <section className={`${sectionClassName} min-h-[248px]`}>
              <div className="flex items-start gap-3">
                <Skeleton className="size-9 rounded-lg bg-[rgba(var(--theme-rgb),0.12)]" />
                <div>
                  <Skeleton className="h-4 w-44 rounded-lg" />
                  <Skeleton className="mt-2 h-3 w-64 rounded-lg" />
                </div>
              </div>
              <Skeleton className="mt-4 h-16 w-full rounded-lg" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-9 w-24 rounded-lg" />
                <Skeleton className="h-9 w-44 rounded-lg" />
                <Skeleton className="h-9 w-24 rounded-lg" />
              </div>
            </section>
            <section className={quickActionsSectionClassName} aria-hidden="true">
              <Skeleton className="h-4 w-24 rounded-lg" />
              <div className={quickActionGridClassName}>
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className={`${quickActionCardClassName} min-h-[190px] p-3`}>
                    <Skeleton className="h-24 w-full rounded-lg" />
                    <div className={quickActionCopyClassName}>
                      <Skeleton className="h-4 w-28 rounded-lg" />
                      <Skeleton className="h-3 w-36 rounded-lg" />
                      <Skeleton className="h-8 w-28 rounded-lg" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
        <span className="fixed bottom-5 left-1/2 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-500 shadow-sm">{t.loading}</span>
      </div>
    </div>
  );
}
