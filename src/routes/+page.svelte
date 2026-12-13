<script lang="ts">
  import { getMediaUrl } from '#lib/api/client.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { statusColors, statusLabels } from '#lib/utils/labels.js'
  import { formatDuration, formatRelativeTime } from '#lib/utils/format.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { ArchiveX, Zap } from '#lib/components/icons.js'
  import { AudioPlayer, PageHeader } from '#lib/components/ui/index.js'

  let { data } = $props()
  const auth = getAuthContext()

  const canCreateStory = $derived(auth.can('stories', 'write'))
  const canGenerate = $derived(auth.can('bulletins', 'generate'))

  const GREETINGS: Record<
    'night' | 'morning' | 'afternoon' | 'early_evening' | 'late_evening',
    string[]
  > = {
    night: [
      'Hey {name}, nog wakker?',
      'Hallo {name}, de nacht is voor de diehards',
      'Dag {name}, zelfs Babbel gaapt',
      'Hey {name}, met Babbel de nacht door',
      'Hi {name}, iemand moet het doen',
      'Hallo {name}, heel West-Brabant slaapt, maar jij niet',
      'Dag {name}, de zender draait door en jij ook',
      'Ha {name}, ZuidWest slaapt nooit',
      'Hallo {name}, nachtuil van dienst?',
      'Hey {name}, nieuws bij maanlicht?',
      'Laat op, {name}? Babbel ook',
    ],
    morning: [
      'Morgen {name}, alweer een dag vol nieuws',
      'Hey {name}, eerst koffie en dan nieuws',
      'Hallo {name}, de regio rekent op je',
      'Dag {name}, Babbel is wakker. Jij ook?',
      'Ha {name}, tijd om te babbelen',
      'Hey {name}, West-Brabant ontwaakt met ons nieuws',
      'Dag {name}, ZuidWest draait al, nu het nieuws nog',
      'Hey {name}, de ochtendspits wacht op ons nieuws',
      'Hallo {name}, verse bulletins bij het ontbijt',
      'Hi {name}, de studio ruikt nog naar koffie',
      'Hé {name}, vroege vogel',
      'Hey {name}, koffie-en-Babbel-tijd?',
      'Dag {name}, wat staat er op het programma?',
      'Hallo {name}, een schone lei voor vandaag',
    ],
    afternoon: [
      'Hallo {name}, lunch gehad? De bulletins niet',
      'Dag {name}, het nieuws neemt geen pauze',
      'Ha {name}, even bijbabbelen?',
      'Hey {name}, middagdienst? Iemand moet het doen',
      'Hallo {name}, West-Brabant wil weten wat er speelt',
      'Dag {name}, de ether wacht op vers nieuws',
      'Hey {name}, ZuidWest draait door. Jij ook?',
      'Hi {name}, Babbel staat te trappelen',
      'Hallo {name}, Babbel heeft er zin in vanmiddag',
      'Dag {name}, West-Brabant is klaar voor een update',
      'Ha {name}, de middag klinkt beter met nieuws',
      'Weer aan de slag, {name}?',
    ],
    early_evening: [
      'Hallo {name}, nog even de avond door',
      'Dag {name}, avonddienst? Respect',
      'Ha {name}, de studio is van jou vanavond',
      'Hallo {name}, de avondploeg is compleet',
      'Hey {name}, de avond is nog jong',
      'Hi {name}, prime-time voor het radionieuws',
      'Hi {name}, Babbel staat klaar wanneer jij wilt',
    ],
    late_evening: [
      'Hey {name}, het nieuws slaapt nooit',
      'Ha {name}, nog even Babbel voor het slapen?',
      'Hey {name}, de late uurtjes tellen dubbel',
      'Ha {name}, late sessie in de studio?',
      'Ha {name}, Babbel blijft op tot jij klaar bent',
      'Dag {name}, de laatste loodjes van vandaag',
      'Hallo {name}, bijna bedtijd?',
    ],
  }

  /** Extra daytime lines per weekday, indexed by Date.getDay() (0 is Sunday). */
  const WEEKDAY_GREETINGS: string[][] = [
    ['Fijne zondag, {name}', 'Hallo {name}, hallo West-Brabant'],
    ['Fijne maandag, {name}', 'Hey {name}, nieuwe week, nieuw nieuws'],
    ['Fijne dinsdag, {name}'],
    ['Fijne woensdag, {name}'],
    ['Fijne donderdag, {name}'],
    ['Fijne vrijdag, {name}, het weekend lonkt'],
    ['Fijne zaterdag, {name}', 'Hallo {name}, hallo West-Brabant'],
  ]

  const now = new Date()
  const hour = now.getHours()
  const daypart =
    hour < 5
      ? 'night'
      : hour < 12
        ? 'morning'
        : hour < 18
          ? 'afternoon'
          : hour < 21
            ? 'early_evening'
            : 'late_evening'
  const pool = [
    ...GREETINGS[daypart],
    ...(daypart === 'morning' || daypart === 'afternoon' ? WEEKDAY_GREETINGS[now.getDay()] : []),
  ]
  const greetingSeed = Math.random()
  const firstName = $derived(
    (auth.user?.full_name || auth.user?.username || '').trim().split(' ')[0] || 'collega'
  )
  /** Years since the account was created, but only in the week after its anniversary. */
  function anniversaryYears(createdAt: string | undefined): number {
    if (!createdAt) return 0
    const created = new Date(createdAt)
    const anniversary = new Date(created)
    anniversary.setFullYear(now.getFullYear())
    if (anniversary > now) anniversary.setFullYear(now.getFullYear() - 1)
    const years = anniversary.getFullYear() - created.getFullYear()
    return years > 0 && now.getTime() - anniversary.getTime() < 7 * 24 * 60 * 60 * 1000 ? years : 0
  }
  const greeting = $derived.by(() => {
    const years = anniversaryYears(auth.user?.created_at)
    const line =
      years > 0
        ? `Hey {name}, ${years === 1 ? 'één' : years} jaar met Babbel!`
        : pool[Math.floor(greetingSeed * pool.length)]
    return line.replace('{name}', firstName)
  })
  const todayLabel = now.toLocaleDateString('nl-NL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  const todayTitle = todayLabel.charAt(0).toUpperCase() + todayLabel.slice(1)

  interface StatTile {
    label: string
    value: number
    href: string
    /** Marks the one figure that needs attention. */
    emphasis?: boolean
    show: boolean
  }

  const statTiles: StatTile[] = $derived([
    {
      label: 'Actieve berichten',
      value: data.stats.active,
      href: '/stories?status=active',
      show: data.canStories,
    },
    {
      label: 'Breaking actief',
      value: data.stats.breaking,
      href: '/stories?status=active',
      emphasis: data.stats.breaking > 0,
      show: data.canStories,
    },
    {
      label: 'Concepten',
      value: data.stats.drafts,
      href: '/stories?status=draft',
      show: data.canStories,
    },
    {
      label: 'Bulletins vandaag',
      value: data.stats.today,
      href: '/bulletins',
      show: data.canBulletins,
    },
  ])

  function isFresh(createdAt: string): boolean {
    return Date.now() - new Date(createdAt).getTime() < 24 * 60 * 60 * 1000
  }
</script>

<div class="space-y-6">
  <PageHeader
    title={todayTitle}
    documentTitle="Overzicht"
    subtitle={greeting}
    actionHref="/stories/new"
    actionLabel="Nieuw bericht"
    canAction={canCreateStory}
  />

  {#if statTiles.some(tile => tile.show)}
    <div
      class="stats w-full bg-base-100 max-sm:grid-flow-row max-sm:grid-cols-2 max-sm:gap-3 max-sm:bg-transparent"
    >
      {#each statTiles.filter(tile => tile.show) as tile (tile.label)}
        <a
          href={resolveInternalHref(tile.href)}
          class="stat transition-colors hover:bg-base-200/60 max-sm:rounded-box max-sm:border-0 max-sm:bg-base-100 max-sm:p-4"
        >
          <div class="stat-title max-sm:whitespace-normal">{tile.label}</div>
          <div
            class={[
              'stat-value text-3xl font-medium tabular-nums',
              tile.emphasis && 'text-primary',
            ]}
          >
            {tile.value}
          </div>
        </a>
      {/each}
    </div>
  {/if}

  {#if data.stationBulletins.length > 0}
    <section class="space-y-3">
      <h2 class="section-title">Laatste bulletin per zender</h2>
      <div class="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(20rem,1fr))]">
        {#each data.stationBulletins as { station, bulletin } (station.id)}
          <div class="card bg-base-100 card-sm">
            <div class="card-body">
              <div class="flex items-center justify-between gap-2">
                <h3 class="card-title min-w-0 text-base">
                  <span class="truncate">{station.name}</span>
                </h3>
                {#if bulletin}
                  <span class="flex shrink-0 items-center gap-1.5 text-xs text-base-content/60">
                    <span
                      class={[
                        'status',
                        isFresh(bulletin.created_at) ? 'status-success' : 'status-warning',
                      ]}
                      aria-hidden="true"
                    ></span>
                    {formatRelativeTime(bulletin.created_at)}
                  </span>
                {/if}
              </div>

              {#if bulletin}
                <div class="flex flex-wrap items-center gap-3 text-sm text-base-content/60">
                  <span class="tabular-nums">{formatDuration(bulletin.duration_seconds)}</span>
                  <span>{bulletin.story_count ?? 0} berichten</span>
                </div>

                {#if bulletin.file_purged_at}
                  <div class="alert">
                    <ArchiveX
                      aria-hidden="true"
                      class="h-4 w-4 shrink-0"
                    />
                    <span>Audio is opgeruimd</span>
                  </div>
                {:else if bulletin.audio_url}
                  <AudioPlayer
                    src={getMediaUrl(bulletin.audio_url)}
                    duration={bulletin.duration_seconds}
                    label="Bulletin {station.name}"
                    size="sm"
                  />
                {/if}

                <div class="card-actions justify-end">
                  <a
                    href={resolveInternalHref(`/bulletins/${bulletin.id}`)}
                    class="btn btn-ghost btn-sm"
                  >
                    Details
                  </a>
                </div>
              {:else}
                <p class="text-sm text-base-content/60">Nog geen bulletin gegenereerd</p>
                {#if canGenerate}
                  <div class="card-actions justify-end">
                    <a
                      href={resolveInternalHref('/bulletins/new')}
                      class="btn btn-ghost btn-sm"
                    >
                      Genereren
                    </a>
                  </div>
                {/if}
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <div class="grid gap-4 lg:grid-cols-2">
    {#if data.canStories}
      <ul class="list rounded-box bg-base-100">
        {@render listHeader('Recente berichten', '/stories', 'Alle berichten')}
        {#if data.recentStories.length === 0}
          <li class="p-4 pt-2 text-sm text-base-content/60">Nog geen berichten</li>
        {:else}
          {#each data.recentStories as story (story.id)}
            <li class="list-row items-center">
              <div class="list-col-grow min-w-0">
                <a
                  href={resolveInternalHref(`/stories/${story.id}/edit`)}
                  class="flex items-center gap-1.5 font-medium hover:text-primary hover:underline"
                >
                  <span class="truncate">{story.title}</span>
                  {#if story.is_breaking}
                    <span
                      class="shrink-0 text-primary"
                      title="Breaking nieuws"
                    >
                      <Zap
                        aria-hidden="true"
                        class="h-3.5 w-3.5 fill-current"
                      />
                      <span class="sr-only">Breaking nieuws</span>
                    </span>
                  {/if}
                </a>
                <div class="text-xs text-base-content/60">
                  {formatRelativeTime(story.created_at)}
                </div>
              </div>
              <span class="badge badge-sm {statusColors[story.status] ?? ''}">
                {statusLabels[story.status] ?? story.status}
              </span>
            </li>
          {/each}
        {/if}
      </ul>
    {/if}

    {#if data.canBulletins}
      <ul class="list rounded-box bg-base-100">
        {@render listHeader('Recente bulletins', '/bulletins', 'Alle bulletins')}
        {#if data.recentBulletins.length === 0}
          <li class="p-4 pt-2 text-sm text-base-content/60">Nog geen bulletins</li>
        {:else}
          {#each data.recentBulletins as bulletin (bulletin.id)}
            <li class="list-row items-center">
              <div class="list-col-grow min-w-0">
                <a
                  href={resolveInternalHref(`/bulletins/${bulletin.id}`)}
                  class="flex items-center gap-1.5 font-medium hover:text-primary hover:underline"
                >
                  <span class="truncate">{bulletin.station_name ?? 'Onbekende zender'}</span>
                </a>
                <div class="text-xs text-base-content/60">
                  {formatRelativeTime(bulletin.created_at)}
                </div>
              </div>
              <span class="text-sm text-base-content/60 tabular-nums">
                {formatDuration(bulletin.duration_seconds)}
              </span>
            </li>
          {/each}
        {/if}
      </ul>
    {/if}
  </div>
</div>

{#snippet listHeader(title: string, href: string, linkLabel: string)}
  <li class="flex items-center justify-between p-4 pb-2">
    <h2 class="font-medium">{title}</h2>
    <a
      href={resolveInternalHref(href)}
      class="link text-sm text-base-content/60 link-hover"
    >
      {linkLabel}
    </a>
  </li>
{/snippet}
