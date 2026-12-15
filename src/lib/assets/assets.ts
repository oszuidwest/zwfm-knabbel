import {
  deleteStationVoicesIdAssetsSlot,
  deleteStationsIdAssetsSlot,
  getStationVoicesIdAssets,
  getStationsIdAssets,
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
    list: getStationsIdAssets,
    upload: postStationsIdAssetsSlot,
    remove: deleteStationsIdAssetsSlot,
  },
  station_voice: {
    list: getStationVoicesIdAssets,
    upload: postStationVoicesIdAssetsSlot,
    remove: deleteStationVoicesIdAssetsSlot,
  },
} as const

/** Lists the assets of an owner, sorted by slot. */
export async function listAssets(
  scope: AssetScope,
  ownerId: number,
  fetch?: typeof globalThis.fetch
): Promise<Asset[]> {
  const { data } = await assetApi[scope].list({ path: { id: ownerId }, fetch })
  return data.toSorted((a, b) => a.slot.localeCompare(b.slot))
}

/** Seconds with one decimal, the way cues and lengths are shown. */
export function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)}s`
}
