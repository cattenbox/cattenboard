import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';

type PageQuery = {
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
};

export function LoadMore({ query, t }: { query: PageQuery; t: Messages }) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="my-2 self-center justify-self-center"
      disabled={query.isFetching}
      onClick={() => void query.fetchNextPage()}
    >
      {query.isFetching ? t.loading : query.isFetchNextPageError ? t.retryLoadMore : t.loadMore}
    </Button>
  );
}
