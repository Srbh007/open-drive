'use client';
// Purpose: Gallery — every photo and video across the user's Drives, newest first (GET /api/v1/gallery, paged).

import * as React from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { API } from '@/lib/api-routes';
import type { FileItem } from '@/lib/types';
import { FileCollection } from '@/components/explorer/FileCollection';
import { Button } from '@/components/ui/button';

const PAGE_SIZE = 100;

export default function GalleryPage() {
  const query = useInfiniteQuery({
    queryKey: ['gallery'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.page<FileItem>(API.gallery, { page: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (last) => (last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined),
  });
  const media = React.useMemo(() => query.data?.pages.flatMap((p) => p.data) ?? [], [query.data]);
  const total = query.data?.pages[0]?.meta.total ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FileCollection
        items={media}
        view="gallery"
        label="Gallery"
        isLoading={query.isLoading}
        isError={query.isError}
        onRetry={() => void query.refetch()}
        empty="No photos or videos yet."
      />
      {query.hasNextPage && (
        <div className="flex items-center justify-center gap-3 border-t border-border p-2 text-xs text-muted-foreground">
          Showing {media.length} of {total}
          <Button size="sm" variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
}
