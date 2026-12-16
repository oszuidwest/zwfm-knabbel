import type { PageLoad } from './$types'
import { getStationVoices, getStations, getVoicesId } from '#lib/api/generated/sdk.gen.js'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ params, fetch, parent }) => {
  const voiceId = Number(params.id)

  const responseResult = settleLoad(
    Promise.all([
      getVoicesId({ path: { id: voiceId }, fetch }),
      getAllPages(query => getStations({ query, fetch })),
      getAllPages(query =>
        getStationVoices({ query: { ...query, filter: { voice_id: voiceId } }, fetch })
      ),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'voices', 'read')

  const [voice, stations, stationVoices] = unwrapLoadResult(await responseResult, {
    notFound: 'Stem niet gevonden',
    failed: 'Stem laden mislukt',
  })

  return {
    voice,
    stations,
    stationVoices,
  }
}
