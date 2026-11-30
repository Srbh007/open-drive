'use client';
// Purpose: Home screen body — Drives at a glance and recently modified files (Windows "Home": quick access + recent).
// page.tsx prefetches ['dashboard'] on the server, so the Recent list is in the first HTML.

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { API } from '@/lib/api-routes';
import type { DashboardData } from '@/lib/types';
import { DiskTile } from '@/components/explorer/ThisPcView';
import { FileCollection } from '@/components/explorer/FileCollection';
import { useDrives } from '@/components/explorer/use-explorer-data';
import { SyncButton } from '@/components/sync/SyncButton';

export function HomeClient() {
  const { data, isLoading, isError, refetch } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: () => api.get<DashboardData>(API.dashboard),
  });
  const drives = useDrives();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <section className="shrink-0 border-b border-border p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Drives</h2>
          {/* OD-138: sync at the top of Home too, the first page people land on. */}
          <SyncButton />
        </div>
        <div className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2 overflow-y-auto">
          {/* One placeholder per known Drive (from the saved Drive list), the same height as a Drive tile, so the
              Recent list below does not jump when the tiles arrive. */}
          {isLoading && Array.from({ length: Math.max(1, drives.data?.length ?? 1) }, (_, i) => <div key={i} className="h-20 animate-pulse rounded-md bg-muted" aria-busy="true" />)}
          {data?.drives.map((d) => <DiskTile key={d.id} drive={d} />)}
        </div>
      </section>
      <h2 className="px-4 pt-3 text-sm font-semibold text-muted-foreground">Recent</h2>
      <FileCollection
        items={data?.recentFiles ?? []}
        view="details"
        label="Recent files"
        isLoading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        empty="No recent files."
      />
    </div>
  );
}
