import type { PageLoad } from './$types'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { getSessionsCurrent, getStations, getVoices } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

export const load: PageLoad = async ({ fetch, parent }) => {
  const responseResult = settleLoad(getAllPages(query => getVoices({ query, fetch })))
  const stationsResult = settleLoad(getAllPages(query => getStations({ query, fetch })))
  // An admin may have linked the account to a voice since the app loaded.
  const accountResult = settleLoad(getSessionsCurrent({ fetch }))

  const { user } = await parent()
  requirePermission(user, 'stories', 'write')

  const voices = unwrapLoadResult(await responseResult, {
    notFound: 'Stemmen niet gevonden',
    failed: 'Stemmen laden mislukt',
  })
  const stations = await stationsResult
  const account = await accountResult

  return {
    account: account.ok ? account.value : user,
    voices,
    // Only a station that reads a bulletin in one voice plays other voices'
    // recordings. Stories are not tied to stations, so this holds for the
    // whole newsroom; without the stations, those stories are queued anyway.
    otherVoices: !stations.ok || stations.value.some(station => station.mix_voices === false),
  }
}
