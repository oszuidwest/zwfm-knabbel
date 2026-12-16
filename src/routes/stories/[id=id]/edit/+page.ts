import type { PageLoad } from './$types'
import { getStoriesId, getStoriesIdBulletins, getVoices } from '#lib/api/generated/sdk.gen.js'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

const BULLETINS_PAGE_SIZE = 20

export const load: PageLoad = async ({ params, fetch, parent }) => {
  const storyId = Number(params.id)

  const responseResult = settleLoad(
    Promise.all([
      getStoriesId({ path: { id: storyId }, fetch }),
      getAllPages(query => getVoices({ query, fetch })),
      getStoriesIdBulletins({
        path: { id: storyId },
        query: { limit: BULLETINS_PAGE_SIZE },
        fetch,
      }),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'stories', 'read')

  const [story, voices, bulletinsRes] = unwrapLoadResult(await responseResult, {
    notFound: 'Bericht niet gevonden',
    failed: 'Bericht laden mislukt',
  })

  return {
    story,
    voices,
    bulletins: bulletinsRes.data,
    bulletinsTotal: bulletinsRes.total,
    bulletinsPageSize: BULLETINS_PAGE_SIZE,
  }
}
