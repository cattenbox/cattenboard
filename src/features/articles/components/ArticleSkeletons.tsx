import { Skeleton } from '@/components/ui/skeleton';
import {
  cardActionsClassName,
  cardAsTileClassName,
  cardClassName,
  cardContentClassName,
} from '@/features/home/components/homeStyles';
import type { HomeViewMode } from '@/features/home/types';

export function ArticleCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  const isCards = viewMode === 'cards';

  return (
    <>
      {Array.from({ length: isCards ? 3 : 4 }).map((_, index) => (
        <article key={index} className={`${isCards ? cardAsTileClassName : cardClassName} pointer-events-none`} aria-hidden="true">
          {isCards ? <Skeleton className="aspect-[1.68/1] w-full max-w-[360px] rounded-lg border border-slate-200" /> : null}
          <div className={`${cardContentClassName} w-full`}>
            <Skeleton className="h-4 w-2/3 rounded-lg" />
            <Skeleton className="h-3 w-full rounded-lg" />
          </div>
          {isCards ? (
            <div className={cardActionsClassName}>
              <Skeleton className="h-8 w-32 rounded-lg" />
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

export function ArticleEditorSkeleton() {
  return (
    <div className="grid gap-6" aria-hidden="true">
      <Skeleton className="h-9 w-1/2 rounded-lg" />
      <div className="grid gap-3">
        <Skeleton className="h-4 w-full rounded-lg" />
        <Skeleton className="h-4 w-5/6 rounded-lg" />
        <Skeleton className="h-4 w-1/3 rounded-lg" />
      </div>
      <div className="grid gap-3">
        <Skeleton className="h-4 w-1/2 rounded-lg" />
        <Skeleton className="h-4 w-full rounded-lg" />
        <Skeleton className="h-4 w-4/5 rounded-lg" />
      </div>
      <div className="grid gap-3">
        <Skeleton className="h-4 w-1/3 rounded-lg" />
        <Skeleton className="h-4 w-5/6 rounded-lg" />
      </div>
    </div>
  );
}
