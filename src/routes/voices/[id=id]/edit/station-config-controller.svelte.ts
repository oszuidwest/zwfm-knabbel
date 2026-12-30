import { createAssetList, type AssetList } from '#lib/assets/asset-list.svelte.js'
import type { Asset } from '#lib/assets/assets.js'
import type { Station } from '#lib/types/index.js'
import { notifyMutationError } from '#lib/api/client.js'
import { toast } from '#lib/stores/toast.js'
import { deleteStationVoicesId, postStationVoices } from '#lib/api/generated/sdk.gen.js'
import { formatList } from '#lib/utils/format.js'

export type StationCard = ReturnType<typeof createStationCard>

export function createStationCard(
  station: Station,
  voiceId: number,
  stationVoiceId?: number,
  assets: Asset[] = []
) {
  const linkedTo = (id: number, assets: Asset[] = []) =>
    createAssetList('station_voice', id, assets, station.name)

  const config = $state({
    station,
    /** The assets of the station-voice; null while the station is not linked. */
    assets: (stationVoiceId ? linkedTo(stationVoiceId, assets) : null) as AssetList | null,
    saving: false,
    toggle,
  })

  async function toggle(): Promise<void> {
    const linked = config.assets
    if (config.saving || linked?.saving) return
    const slots = linked?.assets.map(a => a.slot) ?? []
    const pending = linked?.draft?.file
    const lost = pending ? [...slots, `het gekozen bestand ${pending.name}`] : slots
    const question = `${station.name} ontkoppelen? De audio van deze zender gaat verloren: ${formatList(lost)}.`
    if (lost.length && !confirm(question)) return

    config.saving = true
    try {
      if (linked) {
        // Name the slots the question showed: Babbel deletes them with the link in one
        // transaction, or nothing (409) when a slot was added since.
        await deleteStationVoicesId({
          path: { id: linked.ownerId },
          query: { assets: slots.join(',') || undefined },
        })
        config.assets = null
      } else {
        const { id } = await postStationVoices({
          body: { station_id: station.id, voice_id: voiceId },
        })
        config.assets = linkedTo(id)
      }
      toast.success(`${station.name} ${linked ? 'ontkoppeld' : 'gekoppeld'}`)
    } catch (err) {
      const action = linked ? 'ontkoppelen' : 'koppelen'
      notifyMutationError(err, `${station.name}: ${action} mislukt`, station.name)
    } finally {
      config.saving = false
    }
  }

  return config
}
