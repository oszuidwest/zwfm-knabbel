import type { PageLoad } from './$types'
import { getAllPages } from '#lib/api/client.js'
import { requirePermission } from '#lib/auth/guard.js'
import { getBulletinsId, getBulletinsIdStories, getStoriesId } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'
import type { Story } from '#lib/types/index.js'

const loadErrors = { notFound: 'Bulletin niet gevonden', failed: 'Bulletin laden mislukt' }

export const load: PageLoad = async ({ params, fetch, parent }) => {
  const bulletinId = Number(params.id)

  const responseResult = settleLoad(
    Promise.all([
      getBulletinsId({ path: { id: bulletinId }, fetch }),
      getAllPages(query => getBulletinsIdStories({ path: { id: bulletinId }, query, fetch })),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'bulletins', 'read')

  const [bulletin, bulletinStories] = unwrapLoadResult(await responseResult, loadErrors)

  const storiesResult = await settleLoad(
    Promise.all(
      bulletinStories
        .sort((a, b) => a.story_order - b.story_order)
        .map(bs => getStoriesId({ path: { id: bs.story_id }, fetch }))
    )
  )

  const stories: Story[] = unwrapLoadResult(storiesResult, loadErrors)

  return { bulletin, stories }
}
