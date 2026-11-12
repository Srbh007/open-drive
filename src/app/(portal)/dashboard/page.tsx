'use client';
// Purpose: Dashboard — total storage across Drives and each Drive as a disk with its storage bar.

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { API } from '@/lib/api-routes';
import { driveColor } from '@/lib/drive-color';
import type { DashboardData } from '@/lib/types';
import { formatBytes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { DiskTile } from '@/components/explorer/ThisPcView';

export default function DashboardPage() {
  const { data, isLoading, isError, refetch } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: () => api.get<DashboardData>(API.dashboard),
  });

  if (isError) {
    return (
      <div role="alert" className="m-4 flex items-center gap-3 rounded-md border border-danger/40 bg-danger/10 p-3">
        <span className="flex-1">Couldn&apos;t load the dashboard. Check your connection and try again.</span>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="od-scroll flex-1 overflow-y-auto p-4 sm:p-6">
      <h1 className="mb-4 text-xl font-semibold">Dashboard</h1>
      {isLoading || !data ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => <div key={i} className="h-20 animate-pulse rounded-md bg-muted" />)}
        </div>
      ) : (
        <>
          <section className="mb-6 max-w-3xl">
            <div className="mb-2 flex items-end justify-between text-sm">
              <span className="font-medium">Total storage</span>
              <span className="text-muted-foreground">
                {formatBytes(data.totalStorage.used)} / {data.totalStorage.total > 0 ? formatBytes(data.totalStorage.total) : 'Unlimited'}
              </span>
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {data.drives.map((drive) => (
                <div
                  key={drive.id}
                  className="h-full"
                  style={{ width: `${data.totalStorage.total > 0 ? (Number(drive.quotaUsed) / data.totalStorage.total) * 100 : 0}%`, backgroundColor: driveColor(drive.color) }}
                  title={`${drive.label} (${formatBytes(Number(drive.quotaUsed))})`}
                />
              ))}
            </div>
          </section>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">Drives ({data.drives.length})</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2">
            {data.drives.map((drive) => <DiskTile key={drive.id} drive={drive} />)}
          </div>
        </>
      )}
    </div>
  );
}
