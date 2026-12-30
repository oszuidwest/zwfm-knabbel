import type { PageLoad } from './$types'
import { getAllPages } from '#lib/api/client.js'
import { requirePermission } from '#lib/auth/guard.js'
import { getBulletinsId, getBulletinsIdStories, getStories } from '#lib/api/generated/sdk.gen.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'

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

  // In bulletin order, as Babbel returns them. A story can be in the trash by now.
  const ids = bulletinStories.map(bs => bs.story_id)
  const filter = { id: { in: ids.join(',') } }
  const storiesResult = await settleLoad(
    getAllPages(query => getStories({ query: { ...query, trashed: 'with', filter }, fetch }))
  )
  const stories = unwrapLoadResult(storiesResult, loadErrors)

  return { bulletin, stories: ids.flatMap(id => stories.find(story => story.id === id) ?? []) }
}
