import type { PageLoad } from './$types'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { getStations } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ fetch, parent }) => {
  const stationsResult = settleLoad(getAllPages(query => getStations({ query, fetch })))

  const { user } = await parent()
  requirePermission(user, 'bulletins', 'generate')

  const stations = unwrapLoadResult(await stationsResult, {
    notFound: 'Zenders niet gevonden',
    failed: 'Zenders laden mislukt',
  })

  return {
    stations,
  }
}
