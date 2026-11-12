'use client';
// Purpose: Favorites — starred files across Drives, paged 100 at a time, in the user's chosen view.

import * as React from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { API } from '@/lib/api-routes';
import type { FileItem } from '@/lib/types';
import { FileCollection } from '@/components/explorer/FileCollection';
import { PAGE_SIZE } from '@/components/explorer/use-explorer-data';

export default function FavoritesPage() {
  const q = useInfiniteQuery({
    queryKey: ['favorites'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.page<FileItem>(API.favorites, { page: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (last) => (last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined),
  });
  const items = React.useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FileCollection
        items={items}
        total={q.data?.pages[0]?.meta.total}
        label="Favorites"
        isLoading={q.isLoading}
        isError={q.isError}
        onRetry={() => void q.refetch()}
        empty="No favorite files yet."
        hasNextPage={q.hasNextPage}
        isFetchingNextPage={q.isFetchingNextPage}
        fetchNextPage={() => void q.fetchNextPage()}
      />
    </div>
  );
}
