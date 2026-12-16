import { ApiError, expireSession, getFieldErrors, notifyMutationError } from '#lib/api/client.js'
import { audioFileProblem } from '#lib/audio/upload.js'
import { toast } from '#lib/stores/toast.js'
import { deleteWithConfirm } from '#lib/utils/crud.js'
import {
  CUES,
  SLOT_PATTERN,
  assetApi,
  listAssets,
  type Asset,
  type AssetKind,
  type AssetScope,
} from './assets'

/** An upload being prepared: a new slot, or a replacement for an existing one. */
export interface AssetDraft {
  slot: string
  kind: AssetKind
  /** The updated_at of the audio this replaces, which fixes the slot name; null for a new slot. */
  replaces: string | null
  file: File | null
  mix_point: number | null
  loop_start: number | null
  loop_end: number | null
  fade_seconds: number | null
}

export type AssetList = ReturnType<typeof createAssetList>

/**
 * The assets of one owner (a station or a station-voice), with the upload
 * form. subject names the owner in toasts and accessible names.
 */
export function createAssetList(
  scope: AssetScope,
  ownerId: number,
  assets: Asset[],
  subject: string
) {
  const list = $state({
    scope,
    ownerId,
    subject,
    assets,
    draft: null as AssetDraft | null,
    errors: {} as Record<string, string>,
    saving: false,
    edit,
    selectFile,
    upload,
    remove,
    refresh,
  })

  /**
   * Reloads the assets, so a write acts on what Babbel holds rather than on a
   * stale page. Returns false when the reload fails or slot no longer has the
   * audio shown, by default the audio the list shows.
   */
  async function refresh(
    slot?: string,
    shown = list.assets.find(a => a.slot === slot)?.updated_at ?? null
  ): Promise<boolean> {
    try {
      list.assets = await listAssets(scope, ownerId)
    } catch (err) {
      // A GET does not end the session on 401 by itself; this one acts for a write.
      if (err instanceof ApiError && err.status === 401) expireSession()
      else notifyMutationError(err, `${subject}: audio laden mislukt`, subject)
      return false
    }
    if ((list.assets.find(a => a.slot === slot)?.updated_at ?? null) === shown) return true
    toast.warning(
      `${slot} voor ${subject} is intussen gewijzigd. Bekijk de nieuwe stand en begin opnieuw.`
    )
    return false
  }

  /** Opens the form for a new slot, or for replacing asset's audio. */
  function edit(asset?: Asset): void {
    list.errors = {}
    list.draft = asset
      ? {
          slot: asset.slot,
          kind: asset.kind,
          replaces: asset.updated_at,
          file: null,
          mix_point: asset.mix_point,
          loop_start: asset.loop_start,
          loop_end: asset.loop_end,
          fade_seconds: asset.fade_seconds,
        }
      : {
          slot: '',
          kind: 'sound',
          replaces: null,
          file: null,
          mix_point: null,
          loop_start: null,
          loop_end: null,
          fade_seconds: null,
        }
  }

  function selectFile(file: File | null): void {
    if (!list.draft) return
    const problem = file && audioFileProblem(file)
    if (problem) toast.warning(problem)
    list.draft.file = problem ? null : file
  }

  async function upload(): Promise<void> {
    const draft = list.draft
    if (!draft || list.saving) return
    const errors: Record<string, string> = {}
    if (!SLOT_PATTERN.test(draft.slot)) {
      errors.slot = 'Kleine letters, cijfers en _, beginnend met een letter'
    } else if (!draft.replaces && list.assets.some(a => a.slot === draft.slot)) {
      errors.slot = 'Dit slot bestaat al, gebruik Vervang'
    }
    if (!draft.file) errors.audio = 'Kies een audiobestand'
    list.errors = errors
    if (!draft.file || Object.keys(errors).length > 0) return

    const body: Parameters<(typeof assetApi)[AssetScope]['upload']>[0]['body'] = {
      audio: draft.file,
      kind: draft.kind,
    }
    // Babbel only takes cues on sound.
    if (draft.kind === 'sound') {
      for (const cue of CUES) {
        const value = draft[cue]
        if (value != null && Number.isFinite(value)) body[cue] = value
      }
    }

    list.saving = true
    try {
      if (!(await refresh(draft.slot, draft.replaces))) return
      const stored = await assetApi[scope].upload({
        path: { id: ownerId, slot: draft.slot },
        body,
      })
      list.assets = [...list.assets.filter(a => a.slot !== stored.slot), stored].toSorted((a, b) =>
        a.slot.localeCompare(b.slot)
      )
      list.draft = null
      toast.success(`${draft.slot} voor ${subject} geüpload`)
    } catch (err) {
      list.errors = getFieldErrors(err)
      notifyMutationError(err, `${draft.slot}: upload mislukt`, subject)
    } finally {
      list.saving = false
    }
  }

  async function remove(slot: string): Promise<void> {
    if (list.saving) return
    list.saving = true
    try {
      if (!(await refresh(slot))) return
      await deleteWithConfirm({
        name: `${slot} voor ${subject}`,
        deleteFn: () => assetApi[scope].remove({ path: { id: ownerId, slot } }),
        onSuccess: () => {
          list.assets = list.assets.filter(a => a.slot !== slot)
          if (list.draft?.slot === slot) list.draft = null
        },
        successMessage: `${slot} voor ${subject} verwijderd`,
        errorMessage: `${slot} voor ${subject}: verwijderen mislukt`,
      })
    } finally {
      list.saving = false
    }
  }

  return list
}
