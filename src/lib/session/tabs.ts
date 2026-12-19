const PREFIX = 'knabbel-session-tab-'

/** Identifies this tab for as long as it is open. */
export const TAB_ID =
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

type Locks = Pick<LockManager, 'request' | 'query'>

/**
 * Holds a lock named after this tab until the tab closes, so other tabs can
 * tell its takes are still being uploaded and leave them alone. The Web Locks
 * API releases it by itself when the tab goes away.
 */
export function holdTabLock(locks: Locks | undefined = globalThis.navigator?.locks): void {
  void locks?.request(`${PREFIX}${TAB_ID}`, () => new Promise<void>(() => {})).catch(() => {})
}

/** The tabs holding a session lock now; null where the browser cannot tell. */
export async function liveTabIds(
  locks: Locks | undefined = globalThis.navigator?.locks
): Promise<Set<string> | null> {
  if (!locks) return null
  try {
    const { held = [] } = await locks.query()
    return new Set(
      held
        .map(lock => lock.name ?? '')
        .filter(name => name.startsWith(PREFIX))
        .map(name => name.slice(PREFIX.length))
    )
  } catch {
    return null
  }
}
