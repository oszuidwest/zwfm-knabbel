import { assetApi, type Asset } from '#lib/assets/assets.js'
import type { Station } from '#lib/types/index.js'
import { notifyMutationError } from '#lib/api/client.js'
import { toast } from '#lib/stores/toast.js'
import { deleteStationVoicesId, postStationVoices } from '#lib/api/generated/sdk.gen.js'
import { configFor, unlinkQuestion } from './station-config'

export type StationCard = ReturnType<typeof createStationCard>

export function createStationCard(
  station: Station,
  voiceId: number,
  stationVoiceId: number | null = null,
  assets: Asset[] = []
) {
  const config = $state({ ...configFor(station, stationVoiceId, assets), toggle })

  async function toggle(): Promise<void> {
    const { stationVoiceId } = config
    const linked = stationVoiceId !== null
    if (config.saving || config.assets?.saving) return
    const question = linked && unlinkQuestion(config)
    if (question && !confirm(question)) return

    config.saving = true
    try {
      let next = configFor(station)
      if (linked) {
        // Babbel refuses to unlink while audio is left, so audio added since
        // the question stays.
        const list = config.assets
        for (const { slot } of list?.assets ?? []) {
          await assetApi.station_voice.remove({ path: { id: stationVoiceId, slot } })
          if (list) list.assets = list.assets.filter(a => a.slot !== slot)
        }
        await deleteStationVoicesId({ path: { id: stationVoiceId } })
      } else {
        const { id } = await postStationVoices({
          body: { station_id: station.id, voice_id: voiceId },
        })
        next = configFor(station, id)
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
