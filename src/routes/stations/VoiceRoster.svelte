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

  interface Props {
    stationId: number
    /** The form's setting; the roster only counts when voices are not mixed. */
    mixVoices: boolean
    canWrite: boolean
  }

  let { stationId, mixVoices, canWrite }: Props = $props()

  let voices = $state.raw<{ id: number; name: string }[]>([])
  let selection = $state<Record<number, string>>({})
  let loading = $state(true)
  let loadFailed = $state(false)
  let saving = $state(false)

  onMount(async () => {
    try {
      const [roster, links] = await Promise.all([
        getStationsIdVoiceRoster({ path: { id: stationId } }),
        getAllPages(query =>
          getStationVoices({ query: { ...query, filter: { station_id: stationId } } })
        ),
      ])
      // Only voices linked to the station can read its bulletins.
      voices = links.map(link => ({ id: link.voice_id, name: link.voice_name ?? '' }))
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
      {#if mixVoices}
        Deze zender mengt stemmen, dus het rooster telt niet mee. Zet "Stemmen mengen" uit en sla de
        zender op om het te gebruiken.
      {:else}
        Per dag leest één stem het hele bulletin. Heeft die stem te weinig berichten ingesproken, of
        staat er voor die dag geen stem, dan leest de gekoppelde stem met de meeste opnames.
      {/if}
    </p>

    {#if loading}
      <span class="loading loading-spinner"></span>
    {:else if loadFailed}
      <p class="text-sm text-error">Rooster laden mislukt.</p>
    {:else if voices.length === 0}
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
              {#each voices as voice (voice.id)}
                <option value={String(voice.id)}>{voice.name}</option>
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
