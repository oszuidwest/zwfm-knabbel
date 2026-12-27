/**
 * Keeps the screen on while a reading view is open, asking again when the tab
 * comes back. Returns the cleanup, so it can be an $effect of its own.
 */
export function keepScreenOn(): () => void {
  let disposed = false
  let wakeLock: WakeLockSentinel | null = null

  async function request(): Promise<void> {
    if (!('wakeLock' in navigator)) return
    try {
      const sentinel = await navigator.wakeLock.request('screen')
      // The view may have closed while the request was pending.
      if (disposed) return void sentinel.release()
      void wakeLock?.release()
      wakeLock = sentinel
    } catch {
      // Some browsers deny wake lock while hidden, low on power, or unsupported.
    }
  }

  function handleVisibilityChange(): void {
    if (document.visibilityState === 'visible') void request()
  }

  void request()
  document.addEventListener('visibilitychange', handleVisibilityChange)
  return () => {
    disposed = true
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    void wakeLock?.release()
    wakeLock = null
  }
}
