import { clearPersistedQueryCache } from '@/lib/query-persist'

/** On sign-out: empties the service-worker cache and the saved folder lists (prd F27). */
export function clearPwaCache() {
  clearPersistedQueryCache();
  if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
  }
}
