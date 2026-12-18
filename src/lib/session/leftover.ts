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
  if (!story || story.deleted_at) {
    return { take, kind: 'gone', reason: 'Het bericht bestaat niet meer.', activate: false }
  }
  const statusChanged = !!take.storyStatus && story.status !== take.storyStatus
  const activate = take.activate && !statusChanged
  if (story.audio_file) {
    return {
      take,
      kind: 'changed',
      reason: 'Het bericht heeft inmiddels al audio. Uploaden vervangt die.',
      activate,
    }
  }
  if (story.voice_id !== take.voiceId) {
    return {
      take,
      kind: 'changed',
      reason:
        'Het bericht heeft intussen een andere stem. Uploaden zet de stem terug naar die van de opname.',
      activate,
    }
  }
  if (take.permanent) {
    return { take, kind: 'failed', reason: take.error ?? 'De upload is geweigerd.', activate }
  }
  if (take.activate && statusChanged) {
    return {
      take,
      kind: 'changed',
      reason: 'De status van het bericht is intussen gewijzigd; het wordt niet geactiveerd.',
      activate: false,
    }
  }
  return { take, kind: 'safe', reason: '', activate }
}

/** Takes of a previous session, without those of tabs that are still recording. */
export function leftoverTakes(
  takes: readonly PendingTake[],
  ownTabId: string,
  liveTabs: ReadonlySet<string> | null
): PendingTake[] {
  return takes.filter(take => take.tabId !== ownTabId && !(take.tabId && liveTabs?.has(take.tabId)))
}
