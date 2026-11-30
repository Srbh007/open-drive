// Purpose: TanStack Query key for the storage pool (OD-137), shared by the /upload server prefetch and the client screen.
// A plain module: a constant exported from a "use client" file would reach the server as a client reference, not a value.

export const STORAGE_POOL_KEY = ["storage-pool"] as const
