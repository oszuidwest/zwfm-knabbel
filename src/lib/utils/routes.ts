import { beforeNavigate } from '$app/navigation'
import { resolve } from '$app/paths'
import { onMount } from 'svelte'

/**
 * Resolve at the DOM/goto boundary, exactly once, to support base-path deploys.
 * Shared link components resolve their own href props.
 */
export function resolveInternalHref(href: string): string {
  if (!href.startsWith('/')) return href

  // @ts-expect-error SvelteKit types only accept generated pathnames; this helper also handles dynamic internal paths.
  return resolve(href.slice(1))
}

/** Returns a copy of the URL; an empty value deletes that search param. */
export function withSearchParams(url: string | URL, params: Record<string, string>): URL {
  const next = new URL(url)
  for (const [key, value] of Object.entries(params)) {
    if (value) next.searchParams.set(key, value)
    else next.searchParams.delete(key)
  }
  return next
}

const logoutChecks = new Set<() => boolean>()

/**
 * Asks every mounted confirmLeave with unsaved work, since logout clears the
 * session (and with it the page) before it navigates. False when one says stay.
 */
export function confirmLogout(): boolean {
  return [...logoutChecks].every(check => check())
}

/**
 * Asks before leaving while isDirty holds for the destination. Cancelling an
 * unload ('leave') makes the browser ask instead. Logging out asks the same
 * question, without a destination. Call it while a component initializes.
 */
export function confirmLeave(question: string, isDirty: (to?: URL) => boolean): void {
  const check = (): boolean => !isDirty() || confirm(question)
  onMount(() => {
    logoutChecks.add(check)
    return () => logoutChecks.delete(check)
  })

  beforeNavigate(navigation => {
    if (!isDirty(navigation.to?.url)) return
    if (navigation.type === 'leave' || !confirm(question)) navigation.cancel()
  })
}
