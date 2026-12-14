import type { Station, StationVoice } from '#lib/types/index.js'
import { notifyMutationError } from '#lib/api/client.js'
import { toast } from '#lib/stores/toast.js'
import {
  deleteStationVoicesId,
  deleteStationVoicesIdIntro,
  deleteStationVoicesIdOutro,
  getStationVoicesId,
  postStationVoices,
  postStationVoicesIdAudio,
  postStationVoicesIdIntro,
  postStationVoicesIdOutro,
  putStationVoicesId,
} from '#lib/api/generated/sdk.gen.js'
import { deleteWithConfirm } from '#lib/utils/crud.js'
import { audioFileProblem } from '#lib/audio/upload.js'
import {
  configFor,
  slotFromStationVoice,
  slotUrl,
  subjectOf,
  unlinkQuestion,
  type Settings,
  type Slot,
  type SlotState,
  type SpokenSlot,
} from './station-config'

export type StationCard = ReturnType<typeof createStationCard>

export function createStationCard(station: Station, voiceId: number, stationVoice?: StationVoice) {
  const config = $state({
    ...configFor(station, stationVoice),
    selectFile,
    save,
    upload,
    remove,
    toggle,
  })

  /** Runs change with the card locked; a failure names the station, then rolls back. */
  async function run(
    field: keyof Settings | Slot,
    failed: string,
    change: (id: number, subject: string) => Promise<void>,
    rollback = () => {}
  ): Promise<void> {
    if (!config.stationVoiceId || config.saving) return

    const subject = subjectOf(config, field)
    config.saving = true
    try {
      await change(config.stationVoiceId, subject)
    } catch (err) {
      notifyMutationError(err, `${subject}: ${failed}`, config.station.name)
      rollback()
    } finally {
      config.saving = false
    }
  }

  /** Saves a setting the page changed, unless Babbel already has it. */
  async function save<K extends keyof Settings>(key: K): Promise<void> {
    const value = config[key]
    if (value === config.saved[key]) return
    await run(
      key,
      'opslaan mislukt',
      async id => {
        await putStationVoicesId({ path: { id }, body: { [key]: value } })
        config.saved[key] = value
      },
      () => Object.assign(config, { [key]: config.saved[key] })
    )
  }

  function selectFile(slot: Slot, file: File | null): void {
    const problem = file && audioFileProblem(file)
    if (problem) toast.warning(problem)
    else config[slot].file = file
  }

  function upload(slot: Slot): Promise<void> {
    return run(slot, 'upload mislukt', async (id, subject) => {
      const file = config[slot].file
      if (!file) return
      const path = { id }
      if (slot === 'jingle') await postStationVoicesIdAudio({ path, body: { jingle: file } })
      else if (slot === 'intro') await postStationVoicesIdIntro({ path, body: { intro: file } })
      else await postStationVoicesIdOutro({ path, body: { outro: file } })

      let state: SlotState
      try {
        state = slotFromStationVoice(await getStationVoicesId({ path }), slot)
        toast.success(`${subject} geüpload`)
      } catch (err) {
        console.warn(`[voices] ${slot} refresh failed after upload`, err)
        // The upload succeeded, so the file is at its known URL; only an
        // intro or outro's length is unknown until the next load.
        state = { audio: { url: slotUrl(id, slot), durationSeconds: null }, file: null }
        toast.warning(`${subject} geüpload, maar de status kon niet worden ververst`)
      }
      // The URL stays the same; a version makes the player load the new file.
      if (state.audio?.url) state.audio.url += `?v=${Date.now()}`
      config[slot] = state
    })
  }

  /**
   * Asks for confirmation, then removes the slot's audio. A chosen
   * replacement that was not uploaded goes with it, so the question says so.
   */
  function remove(slot: SpokenSlot): Promise<void> {
    return run(slot, 'verwijderen mislukt', async (id, subject) => {
      const pending = config[slot].file
      const deleteAudio = slot === 'intro' ? deleteStationVoicesIdIntro : deleteStationVoicesIdOutro
      await deleteWithConfirm({
        name: subject,
        warning: pending
          ? `Het gekozen bestand ${pending.name} is nog niet geüpload en vervalt ook.`
          : undefined,
        deleteFn: () => deleteAudio({ path: { id } }),
        onSuccess: () => {
          config[slot] = { audio: null, file: null }
        },
        successMessage: `${subject} verwijderd`,
        errorMessage: `${subject}: verwijderen mislukt`,
      })
    })
  }

  async function toggle(): Promise<void> {
    const { stationVoiceId } = config
    const linked = stationVoiceId !== null
    if (config.saving) return
    const question = linked && unlinkQuestion(config)
    if (question && !confirm(question)) return

    config.saving = true
    try {
      const next = configFor(station)
      if (linked) {
        await deleteStationVoicesId({ path: { id: stationVoiceId } })
      } else {
        const { id } = await postStationVoices({
          body: { station_id: station.id, voice_id: voiceId, mix_point: 0 },
        })
        next.stationVoiceId = id
      }
      Object.assign(config, next)
      toast.success(`${station.name} ${linked ? 'ontkoppeld' : 'gekoppeld'}`)
    } catch (err) {
      config.saving = false
      const action = linked ? 'ontkoppelen' : 'koppelen'
      notifyMutationError(err, `${station.name}: ${action} mislukt`, station.name)
    }
  }

  return config
}
