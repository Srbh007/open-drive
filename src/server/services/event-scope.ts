// Purpose: what an event means to one subscribed folder — a move out of it is a delete, a move into it is a create.
import 'server-only'

export type EventType = 'created' | 'updated' | 'deleted'
export type ScopedEvent = { type: EventType; scopeIds: string[]; prevScopeIds: string[] | null }

/** Returns the event type as seen from `folderId`, or null when the event is outside that folder tree. */
export function typeForFolder(event: ScopedEvent, folderId: string): EventType | null {
  const inNow = event.scopeIds.includes(folderId)
  if (event.prevScopeIds === null) return inNow ? event.type : null
  const inBefore = event.prevScopeIds.includes(folderId)
  if (inNow && inBefore) return event.type
  if (inNow) return 'created'
  if (inBefore) return 'deleted'
  return null
}
