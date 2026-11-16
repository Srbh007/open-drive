// Purpose: query keys for the data every portal page needs (me, drives), shared by the server layout that
// prefetches them and the client hooks that read them, so the two can never drift apart.
export const SHELL_QUERY_KEYS = {
  me: ["me"] as const,
  drives: ["drives"] as const,
}
