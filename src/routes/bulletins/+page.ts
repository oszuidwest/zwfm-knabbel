import type { PageLoad } from './$types'
import { getAllPages } from '#lib/api/client.js'
import { requirePermission } from '#lib/auth/guard.js'
import type { BulletinFilters } from '#lib/api/bulletins.js'
import { getBulletins, getStations } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'
import { getPaginationParams, getPaginationInfo } from '#lib/utils/pagination.js'

export const load: PageLoad = async ({ fetch, url, parent }) => {
  const stationParam = url.searchParams.get('station')
  const stationId = stationParam ? Number(stationParam) : undefined

  const { page, limit, offset } = getPaginationParams(url.searchParams)

  const params: BulletinFilters = { limit, offset }
  if (stationId) {
    params.filter = { station_id: stationId }
  }

  const responseResult = settleLoad(
    Promise.all([
      getBulletins({ query: params, fetch }),
      getAllPages(query => getStations({ query, fetch })),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'bulletins', 'read')

  const [bulletinsRes, stations] = unwrapLoadResult(await responseResult, {
    notFound: 'Bulletins niet gevonden',
    failed: 'Bulletins laden mislukt',
  })

  return {
    bulletins: bulletinsRes.data,
    stations,
    pagination: getPaginationInfo(bulletinsRes.total, page, limit),
  }
}
