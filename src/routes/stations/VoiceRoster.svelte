<script lang="ts">
  import { onMount } from 'svelte'
  import {
    getStationVoices,
    getStationsIdVoiceRoster,
    putStationsIdVoiceRoster,
  } from '#lib/api/generated/sdk.gen.js'
  import { getAllPages, notifyMutationError } from '#lib/api/client.js'
  import { toast } from '#lib/stores/toast.js'
  import { CalendarDays } from '#lib/components/icons.js'
  import { ROSTER_WEEKDAYS, rosterSelection, rosterUpdate } from '#lib/utils/roster.js'
  import type { StationVoice } from '#lib/types/index.js'

  interface Props {
    stationId: number
    canWrite: boolean
  }

  let { stationId, canWrite }: Props = $props()

  // Only voices linked to the station can read its bulletins.
  let links = $state.raw<StationVoice[]>([])
  let selection = $state<Record<number, string>>({})
  let loading = $state(true)
  let loadFailed = $state(false)
  let saving = $state(false)

  onMount(async () => {
    try {
      const [roster, linked] = await Promise.all([
        getStationsIdVoiceRoster({ path: { id: stationId } }),
        getAllPages(query =>
          getStationVoices({ query: { ...query, filter: { station_id: stationId } } })
        ),
      ])
      links = linked
      selection = rosterSelection(roster)
    } catch {
      loadFailed = true
    } finally {
      loading = false
    }
  })

  async function save(): Promise<void> {
    saving = true
    try {
      const roster = await putStationsIdVoiceRoster({
        path: { id: stationId },
        body: rosterUpdate(selection),
      })
      selection = rosterSelection(roster)
      toast.success('Rooster opgeslagen')
    } catch (err) {
      notifyMutationError(err, 'Rooster opslaan mislukt')
    } finally {
      saving = false
    }
  }
</script>

<div class="card bg-base-100">
  <div class="card-body gap-4">
    <h2 class="card-title">
      <CalendarDays
        aria-hidden="true"
        class="h-5 w-5"
      />
      Stemrooster
    </h2>
    <p class="text-sm text-base-content/60">
      Het rooster geldt alleen als "Stemmen mengen" bij de zender uit staat en opgeslagen is. Per
      dag leest dan één stem het hele bulletin. Heeft die stem te weinig berichten ingesproken, of
      staat er voor die dag geen stem, dan leest de gekoppelde stem met de meeste opnames.
    </p>

    {#if loading}
      <span class="loading loading-spinner"></span>
    {:else if loadFailed}
      <p class="text-sm text-error">Rooster laden mislukt.</p>
    {:else if links.length === 0}
      <p class="text-sm text-base-content/60">
        Er zijn nog geen stemmen aan deze zender gekoppeld.
      </p>
    {:else}
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {#each ROSTER_WEEKDAYS as day (day.weekday)}
          <label class="flex items-center justify-between gap-3">
            <span class="w-24">{day.label}</span>
            <select
              class="select flex-1 select-sm"
              bind:value={selection[day.weekday]}
              disabled={!canWrite || saving}
            >
              <option value="">Geen vaste stem</option>
              {#each links as link (link.voice_id)}
                <option value={String(link.voice_id)}>{link.voice_name}</option>
              {/each}
            </select>
          </label>
        {/each}
      </div>
      {#if canWrite}
        <button
          type="button"
          class="btn w-fit btn-primary"
          onclick={save}
          disabled={saving}
        >
          {#if saving}<span class="loading loading-sm loading-spinner"></span>{/if}
          Rooster opslaan
        </button>
      {/if}
    {/if}
  </div>
</div>
