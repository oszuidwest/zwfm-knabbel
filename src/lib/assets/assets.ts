import {
  deleteStationVoicesIdAssetsSlot,
  deleteStationsIdAssetsSlot,
  postStationVoicesIdAssetsSlot,
  postStationsIdAssetsSlot,
} from '#lib/api/generated/sdk.gen.js'
import type { Asset, AssetKind, FormatBed } from '#lib/api/generated/types.gen.js'

export type { Asset, AssetKind }
export type AssetScope = FormatBed['scope']

export const SLOT_PATTERN = /^[a-z][a-z0-9_]{0,63}$/

export const KIND_LABELS: Record<AssetKind, string> = { speech: 'Spraak', sound: 'Geluid' }

/** The cues an upload of kind sound may carry, in form order. */
export const CUES = ['mix_point', 'loop_start', 'loop_end', 'fade_seconds'] as const
export type Cue = (typeof CUES)[number]

/** The asset routes of a scope; both take the owner's ID as path id. */
export const assetApi = {
  station: {
    upload: postStationsIdAssetsSlot,
    remove: deleteStationsIdAssetsSlot,
  },
  station_voice: {
    upload: postStationVoicesIdAssetsSlot,
    remove: deleteStationVoicesIdAssetsSlot,
  },
} as const

/** Seconds with one decimal, the way cues and lengths are shown. */
export function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)}s`
}
