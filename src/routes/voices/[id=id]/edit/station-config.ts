import { resolveInternalHref } from '#lib/utils/routes.js'
import { createAssetList, type AssetList } from '#lib/assets/asset-list.svelte.js'
import type { Asset } from '#lib/assets/assets.js'
import type { Station } from '#lib/types/index.js'

export interface StationConfig {
  station: Station
  stationVoiceId: number | null
  /** The station-voice's assets; null while the station is not linked. */
  assets: AssetList | null
  saving: boolean
}

/** The configuration of a station, unlinked when it has no station-voice. */
export function configFor(
  station: Station,
  stationVoiceId: number | null = null,
  assets: Asset[] = []
): StationConfig {
  return {
    station,
    stationVoiceId,
    assets:
      stationVoiceId === null
        ? null
        : createAssetList('station_voice', stationVoiceId, assets, station.name),
    saving: false,
  }
}

/** The question before unlinking a station, or null when it has no audio, stored or chosen, to lose. */
export function unlinkQuestion(config: StationConfig): string | null {
  const slots = config.assets?.assets.map(a => a.slot) ?? []
  const pending = config.assets?.draft?.file
  if (slots.length === 0 && !pending) return null
  const parts = pending ? [...slots, `het gekozen bestand ${pending.name}`] : slots
  const list = new Intl.ListFormat('nl-NL').format(parts)
  return `${config.station.name} ontkoppelen? De audio van deze zender gaat verloren: ${list}.`
}

/**
 * Reports whether leaving for toPathname should ask about a chosen file that
 * was not uploaded. The login page is left out: an expired session moves there
 * and must not be held up.
 */
export function shouldConfirmLeave(configs: StationConfig[], toPathname?: string): boolean {
  if (toPathname === resolveInternalHref('/login')) return false
  return configs.some(c => c.assets?.draft?.file)
}
