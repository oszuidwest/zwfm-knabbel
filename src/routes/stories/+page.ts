import type { PageLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { requirePermission } from '#lib/auth/guard.js'
import { getAllPages } from '#lib/api/client.js'
import { getStories, getVoices } from '#lib/api/generated/sdk.gen.js'
import type { StoryFilters } from '#lib/api/stories.js'
import { settleLoad, unwrapLoadResult } from '#lib/utils/load-error.js'
import { toLocalDateString } from '#lib/utils/format.js'
import { getPaginationParams, getPaginationInfo } from '#lib/utils/pagination.js'
import { resolveInternalHref, withSearchParams } from '#lib/utils/routes.js'
import { storySchema } from '#lib/schemas/story.js'
import { WEEKDAY_BITS_BY_DAY } from '#lib/types/index.js'

function getDateAndWeekdayBit(dateFilter: string): { date: string; weekdayBit: number } | null {
  if (dateFilter !== 'today' && dateFilter !== 'tomorrow') return null

  const targetDate = new Date()
  if (dateFilter === 'tomorrow') {
    targetDate.setDate(targetDate.getDate() + 1)
  }

  const dateStr = toLocalDateString(targetDate)
  const weekdayBit = WEEKDAY_BITS_BY_DAY[targetDate.getDay()] ?? 0

  return { date: dateStr, weekdayBit }
}

export const load: PageLoad = async ({ fetch, url, parent }) => {
  const statusFilter = url.searchParams.get('status') ?? ''
  const dateFilter = url.searchParams.get('date') ?? ''
  const audioFilter = url.searchParams.get('audio') ?? ''
  const searchQuery = url.searchParams.get('q') ?? ''
  const trashed = url.searchParams.get('trashed') === 'only'

  const { page, limit, offset } = getPaginationParams(url.searchParams)

  const filter: NonNullable<StoryFilters['filter']> = {}
  const params: StoryFilters = {
    sort: trashed ? 'deleted_at:desc,id:desc' : 'start_date:desc,created_at:desc,id:desc',
    limit,
    offset,
    filter,
  }

  const status = storySchema.shape.status.safeParse(statusFilter)
  if (status.success) {
    filter.status = status.data
  }

  if (trashed) {
    params.trashed = 'only'
  }

  if (searchQuery) {
    params.search = searchQuery
  }

  const dateInfo = getDateAndWeekdayBit(dateFilter)
  if (dateInfo) {
    filter.start_date = { lte: dateInfo.date }
    filter.end_date = { gte: dateInfo.date }
    filter.weekdays = { band: dateInfo.weekdayBit }
  }

  if (audioFilter === 'with') {
    filter.has_audio = true
  } else if (audioFilter === 'without') {
    filter.has_audio = false
  } else if (/^without-\d+$/.test(audioFilter)) {
    filter.recorded_by = { ne: Number(audioFilter.slice('without-'.length)) }
  }

  const responseResult = settleLoad(
    Promise.all([
      getStories({ query: params, fetch }),
      getAllPages(query => getVoices({ query, fetch })),
    ])
  )

  const { user } = await parent()
  requirePermission(user, 'stories', 'read')

  const [response, voices] = unwrapLoadResult(await responseResult, {
    notFound: 'Berichten niet gevonden',
    failed: 'Berichten laden mislukt',
  })
  const pagination = getPaginationInfo(response.total, page, limit)

  // Deleting or restoring the last item can remove the current page.
  if (page > pagination.totalPages) {
    const target = withSearchParams(url, {
      page: pagination.totalPages === 1 ? '' : String(pagination.totalPages),
    })
    redirect(307, resolveInternalHref(`${target.pathname}${target.search}${target.hash}`))
  }

  return {
    stories: response.data,
    voices,
    pagination,
  }
}
