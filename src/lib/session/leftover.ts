import type { Story } from '#lib/types/index.js'
import type { PendingTake } from './take-store'

export type LeftoverKind = 'safe' | 'changed' | 'gone' | 'failed'

export interface LeftoverAssessment {
  take: PendingTake
  kind: LeftoverKind
  /** Why it needs a look, in Dutch; empty when it is safe to upload. */
  reason: string
  /** Whether to activate on upload: only when the story's status did not change. */
  activate: boolean
}

/**
 * Decides what to do with a take a previous session did not get uploaded,
 * against the story as it is now. A story that got audio or changed status
 * since needs the user's word; a story that is gone can only be thrown away.
 */
export function assessLeftover(take: PendingTake, story: Story | null): LeftoverAssessment {
  const statusChanged = !!story && !!take.storyStatus && story.status !== take.storyStatus
  const result = (kind: LeftoverKind, reason = '', activate = take.activate && !statusChanged) => ({
    take,
    kind,
    reason,
    activate,
  })
  if (!story || story.deleted_at) return result('gone', 'Het bericht bestaat niet meer.', false)
  // Its audio is in already; only the activation was left, unless the status changed since.
  if (take.uploaded) {
    if (take.activate && !statusChanged && take.permanent) {
      return result('failed', take.error ?? 'Activeren is geweigerd.')
    }
    return result(
      'safe',
      statusChanged
        ? 'De audio staat er al en de status is gewijzigd; het wordt niet geactiveerd.'
        : 'De audio staat er al; alleen activeren is nog nodig.'
    )
  }
  if (story.audio_file) {
    return result('changed', 'Het bericht heeft inmiddels al audio. Uploaden vervangt die.')
  }
  if (story.voice_id !== take.voiceId) {
    return result(
      'changed',
      'Het bericht heeft intussen een andere stem. Uploaden zet de stem terug naar die van de opname.'
    )
  }
  if (take.permanent) return result('failed', take.error ?? 'De upload is geweigerd.')
  if (take.activate && statusChanged) {
    return result(
      'changed',
      'De status van het bericht is intussen gewijzigd; het wordt niet geactiveerd.'
    )
  }
  return result('safe')
}

/**
 * Takes of a previous session: not those an upload queue in this tab works on,
 * nor those of another tab that is still open.
 */
export function leftoverTakes(
  takes: readonly PendingTake[],
  ownTabId: string,
  liveTabs: ReadonlySet<string> | null,
  isQueued: (id: string) => boolean
): PendingTake[] {
  return takes.filter(
    take =>
      !isQueued(take.id) && (take.tabId === ownTabId || !(take.tabId && liveTabs?.has(take.tabId)))
  )
}
