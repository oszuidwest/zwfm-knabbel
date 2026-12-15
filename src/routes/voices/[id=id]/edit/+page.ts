import type { PageLoad } from './$types'
import { getStationVoices, getStations, getVoicesId } from '#lib/api/generated/sdk.gen.js'
import { listAssets, type Asset } from '#lib/assets/assets.js'
import { requirePermission } from '#lib/auth/guard.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ params, fetch, parent }) => {
  const voiceId = Number(params.id)

  const responseResult = settleLoad(
    Promise.all([
      getVoicesId({ path: { id: voiceId }, fetch }),
      getStations({ fetch }),
      getStationVoices({ query: { filter: { voice_id: voiceId } }, fetch }).then(
        async ({ data }) => {
          const assets = await Promise.all(
            data.map(sv => listAssets('station_voice', sv.id, fetch))
          )
          return data.map((stationVoice, i) => ({ stationVoice, assets: assets[i] as Asset[] }))
        }
      ),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'voices', 'read')

  const [voice, stationsRes, stationVoices] = unwrapLoadResult(await responseResult, {
    notFound: 'Stem niet gevonden',
    failed: 'Stem laden mislukt',
  })

  return {
    voice,
    stations: stationsRes.data,
    stationVoices,
  }
}
