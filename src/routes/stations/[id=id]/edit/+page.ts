import type { PageLoad } from './$types'
import { getStationsId, getStationsIdFormat } from '#lib/api/generated/sdk.gen.js'
import { listAssets } from '#lib/assets/assets.js'
import { requirePermission } from '#lib/auth/guard.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ params, fetch, parent }) => {
  const stationId = Number(params.id)

  const stationResult = settleLoad(
    Promise.all([
      getStationsId({ path: { id: stationId }, fetch }),
      getStationsIdFormat({ path: { id: stationId }, fetch }),
      listAssets('station', stationId, fetch),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'stations', 'read')

  const [station, format, assets] = unwrapLoadResult(await stationResult, {
    notFound: 'Zender niet gevonden',
    failed: 'Zender laden mislukt',
  })

  return { station, format, assets }
}
