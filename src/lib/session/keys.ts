export type SessionAction = 'record' | 'retake' | 'next' | 'previous' | 'stop' | 'play'

/**
 * Maps a key to a session action. Presenter clickers send PageDown and PageUp,
 * so those step through the stories like the arrow keys. Space is left alone:
 * it still scrolls a text that did not fit. Typing in a field or working in a
 * dialog never counts. Enter records even with a button focused: the caller
 * prevents the default, so the button is not pressed as well.
 */
export function sessionAction(event: {
  key: string
  target?: EventTarget | null
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
}): SessionAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null
  if (isTextEntry(event.target) || inDialog(event.target)) return null

  switch (event.key) {
    case 'Enter':
      return 'record'
    case 'r':
    case 'R':
      return 'retake'
    case 'ArrowRight':
    case 'PageDown':
      return 'next'
    case 'ArrowLeft':
    case 'PageUp':
      return 'previous'
    case 'Escape':
      return 'stop'
    case 'p':
    case 'P':
      return 'play'
    default:
      return null
  }
}

function isTag(target: EventTarget | null | undefined, ...tags: string[]): boolean {
  const tag = (target as { tagName?: string } | null | undefined)?.tagName
  return !!tag && tags.includes(tag)
}

function inDialog(target: EventTarget | null | undefined): boolean {
  return !!(target as { closest?: (selector: string) => unknown } | null | undefined)?.closest?.(
    'dialog'
  )
}

function isTextEntry(target: EventTarget | null | undefined): boolean {
  if (isTag(target, 'TEXTAREA', 'SELECT')) return true
  if (isTag(target, 'INPUT')) {
    const type = (target as { type?: string }).type ?? 'text'
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes(type)
  }
  return !!(target as { isContentEditable?: boolean } | null | undefined)?.isContentEditable
}
