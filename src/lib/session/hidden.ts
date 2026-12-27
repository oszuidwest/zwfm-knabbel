/**
 * Calls release once the tab has been out of sight for ms, counting from now
 * when it already is. Returns the cleanup, so it can be an $effect of its own.
 */
export function afterHidden(ms: number, release: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const onVisibility = () => {
    clearTimeout(timer)
    if (document.visibilityState === 'hidden') timer = setTimeout(release, ms)
  }
  onVisibility()
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
