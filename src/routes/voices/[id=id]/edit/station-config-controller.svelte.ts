import type { Asset } from '#lib/assets/assets.js'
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
        // Babbel removes the audio shown with the link in one transaction, or
        // nothing while audio added since the question is left.
        const assets = config.assets?.assets.map(a => a.slot).join(',')
        await deleteStationVoicesId({
          path: { id: stationVoiceId },
          query: assets ? { assets } : undefined,
        })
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
