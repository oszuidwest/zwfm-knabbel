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

const leaveChecks = new Set<{ reason: string; isDirty: (to?: URL) => boolean }>()

/**
 * Whether the user may leave: the first mounted form with unsaved work for the
 * destination asks its reason plus the question, so nested forms ask once. Logout
 * passes no destination. An unload with unsaved work only gets false, since
 * cancelling it makes the browser ask.
 */
export function canLeave(question: string, to?: URL, unloading = false): boolean {
  const dirty = [...leaveChecks].find(check => check.isDirty(to))
  return !dirty || (!unloading && confirm(`${dirty.reason} ${question}`))
}

/** Registers a form's reason for canLeave while mounted. Call it while a component initializes. */
export function confirmLeave(reason: string, isDirty: (to?: URL) => boolean): void {
  const check = { reason, isDirty }
  onMount(() => {
    leaveChecks.add(check)
    return () => leaveChecks.delete(check)
  })
}
