/**
 * Offline entry queue for the Cahier.
 *
 * A sale typed without network is kept on the device and replayed as soon as
 * the connection returns, so a shop never loses a transaction.
 */

const STORAGE_KEY = 'horizon.cahier.queue.v1'

export type QueuedEntry = {
  id: string
  queuedAt: number
  label: string
  payload: {
    type: 'sale' | 'expense' | 'debt'
    label: string
    idempotencyKey: string
    amount: number
    note?: string
    category?: string
    occurredAt?: number
    quantity?: number
    shopId?: string
    contactId?: string
    productId?: string
    debtDirection?: 'receivable' | 'payable'
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `horizon-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`
}

function read(): QueuedEntry[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as Array<{
      id: string
      queuedAt: number
      label: string
      payload: QueuedEntry['payload'] & { idempotencyKey?: string }
    }>
    if (!Array.isArray(parsed)) return []

    // Upgrade existing queue records in place. Each legacy transaction gets
    // one key that is persisted before any replay, so retries remain stable.
    let migrated = false
    const normalized = parsed.map((item) => {
      if (typeof item.payload?.idempotencyKey === 'string' && item.payload.idempotencyKey.length >= 8) {
        return item as QueuedEntry
      }
      migrated = true
      return {
        ...item,
        payload: { ...item.payload, idempotencyKey: createIdempotencyKey() },
      } as QueuedEntry
    })
    if (migrated) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized))
    return normalized
  } catch {
    return []
  }
}

function write(items: QueuedEntry[]): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  window.dispatchEvent(new Event('horizon:cahier-queue'))
}

export function listQueued(): QueuedEntry[] {
  return read()
}

export function enqueueEntry(entry: Omit<QueuedEntry, 'id' | 'queuedAt'>): QueuedEntry {
  const queued: QueuedEntry = {
    ...entry,
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: Date.now(),
  }
  write([...read(), queued])
  return queued
}

export function removeQueued(id: string): void {
  write(read().filter((item) => item.id !== id))
}

/** Replays every queued entry through the given sender. Returns synced count. */
export async function flushQueue(
  send: (payload: QueuedEntry['payload']) => Promise<{ ok: boolean }>,
): Promise<{ synced: number; failed: number }> {
  const items = read()
  if (items.length === 0) return { synced: 0, failed: 0 }
  let synced = 0
  let failed = 0
  for (const item of items) {
    try {
      const result = await send(item.payload)
      if (result.ok) {
        removeQueued(item.id)
        synced += 1
      } else {
        // Keep rejected entries recoverable. A server-side validation or
        // authorization failure must never silently erase an offline sale or
        // expense; the caller can report the failure and the user can retry
        // after correcting the underlying issue.
        failed += 1
      }
    } catch {
      failed += 1
    }
  }
  return { synced, failed }
}

export function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine
}
