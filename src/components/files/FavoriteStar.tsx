'use client';
// Purpose: Add to / Remove from Favorites for one file (any user who can see it; the server allows favorite-only edits).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { api, errorMessage } from '@/lib/api-client';
import { API } from '@/lib/api-routes';

type Annotation = { favorite: boolean };

export function FavoriteStar({ fileId }: { fileId: string }) {
  const qc = useQueryClient();
  const queryKey = ['annotations', fileId];
  const { data } = useQuery({ queryKey, queryFn: () => api.get<Annotation>(API.fileAnnotations(fileId)), staleTime: 60_000 });
  const [busy, setBusy] = useState(false);
  const isFav = data?.favorite ?? false;

  const toggle = async () => {
    if (busy || !data) return;
    setBusy(true);
    try {
      const saved = await api.patch<Annotation>(API.fileAnnotations(fileId), { favorite: !isFav });
      qc.setQueryData(queryKey, saved);
      void qc.invalidateQueries({ queryKey: ['favorites'] });
      toast.success(saved.favorite ? 'Added to Favorites' : 'Removed from Favorites');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const label = isFav ? 'Remove from Favorites' : 'Add to Favorites';
  return (
    <button type="button" className="od-toolbar-btn od-focus" aria-pressed={isFav} aria-label={label} title={label} disabled={busy || !data} onClick={() => void toggle()}>
      <Star className={cn('h-4 w-4', isFav ? 'fill-warning text-warning' : 'text-muted-foreground')} aria-hidden />
    </button>
  );
}
