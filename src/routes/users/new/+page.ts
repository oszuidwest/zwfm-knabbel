import type { PageLoad } from './$types'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { getVoices } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ fetch, parent }) => {
  const voicesResult = settleLoad(getAllPages(query => getVoices({ query, fetch })))

  const { user } = await parent()
  requirePermission(user, 'users', 'write')

  const voices = unwrapLoadResult(await voicesResult, {
    notFound: 'Stemmen niet gevonden',
    failed: 'Stemmen laden mislukt',
  })

  return { voices }
}
