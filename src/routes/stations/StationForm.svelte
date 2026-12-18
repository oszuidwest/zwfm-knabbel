<script lang="ts">
  import { goto } from '$app/navigation'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { stationSchema, type StationFormData } from '#lib/schemas/station.js'
  import { postStations, putStationsId } from '#lib/api/generated/sdk.gen.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { TextInput, NumberInput, FormActions, PageHeader } from '#lib/components/ui/index.js'
  import type { Station } from '#lib/types/index.js'
  import VoiceRoster from './VoiceRoster.svelte'

  interface Props {
    /** The station to edit; without it the form creates a new one. */
    station?: Station
  }

  let { station }: Props = $props()
  const auth = getAuthContext()

  function initialForm(): StationFormData {
    return {
      name: station?.name ?? '',
      max_stories_per_block: station?.max_stories_per_block ?? 4,
      pause_seconds: station?.pause_seconds ?? 1,
      mix_voices: station?.mix_voices ?? true,
    }
  }

  let form = $state<StationFormData>(initialForm())
  // A Babbel without several voices per station has no mix_voices; the setting is left out then.
  const multiVoice = $derived(!station || 'mix_voices' in station)
  let errors = $state<Record<string, string>>({})
  let submitting = $state(false)
  const canWrite = $derived(auth.can('stations', 'write'))

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault()
    if (!canWrite) return

    const result = validateForm(stationSchema, form)
    if (!result.success) {
      errors = result.errors
      return
    }
    errors = {}

    // Sent only when changed, which a Babbel without mix_voices accepts too; left out, an
    // update keeps the stored value and a new station mixes.
    const { mix_voices, ...unchanged } = form
    const body = mix_voices === (station?.mix_voices ?? true) ? unchanged : form
    submitting = true
    try {
      if (station) {
        await putStationsId({ path: { id: station.id }, body })
        toast.success('Zender bijgewerkt')
      } else {
        await postStations({ body })
        toast.success('Zender aangemaakt')
      }
      await goto(resolveInternalHref('/stations'))
    } catch (err) {
      errors = getFieldErrors(err)
      notifyMutationError(err, station ? 'Bijwerken mislukt' : 'Aanmaken mislukt')
    } finally {
      submitting = false
    }
  }
</script>

<div class="space-y-6">
  <PageHeader
    title={station ? (canWrite ? 'Zender bewerken' : 'Zender bekijken') : 'Nieuwe zender'}
    subtitle={station ? (station.name ?? '') : 'Voeg een nieuwe zender toe aan het systeem'}
  />

  <div class="card bg-base-100">
    <div class="card-body">
      <form
        onsubmit={handleSubmit}
        class="space-y-6"
      >
        <TextInput
          id="name"
          label="Naam"
          bind:value={form.name}
          error={errors.name}
          placeholder={station ? 'Bijv. Radio ZuidWest FM' : 'Bijvoorbeeld: ZuidWest FM'}
          disabled={!canWrite}
        />

        <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
          <NumberInput
            id="max_stories_per_block"
            label="Max berichten per blok"
            bind:value={form.max_stories_per_block}
            error={errors.max_stories_per_block}
            min={1}
            max={20}
            hint="Hoeveel berichten maximaal in een bulletin"
            disabled={!canWrite}
          />

          <NumberInput
            id="pause_seconds"
            label="Pauze tussen berichten (sec)"
            bind:value={form.pause_seconds}
            error={errors.pause_seconds}
            min={0}
            max={10}
            step={0.5}
            hint="Stilte tussen de berichten in het bulletin"
            disabled={!canWrite}
          />
        </div>

        {#if multiVoice}
          <label class="flex items-start gap-3">
            <input
              type="checkbox"
              class="toggle mt-0.5"
              bind:checked={form.mix_voices}
              disabled={!canWrite}
            />
            <span>
              <span class="font-medium">Stemmen mengen in één bulletin</span>
              <span class="block text-sm text-base-content/60">
                Aan: elk bericht klinkt in de stem waarin het is ingesproken. Uit: één stem per dag
                leest het hele bulletin, met alleen de berichten die die stem heeft ingesproken.
                {station
                  ? 'Welke stem dat is, staat in het stemrooster hieronder.'
                  : 'Het stemrooster stel je in nadat de zender is aangemaakt.'}
              </span>
            </span>
          </label>
        {/if}

        <FormActions
          cancelHref="/stations"
          {submitting}
          canSubmit={canWrite}
        />
      </form>
    </div>
  </div>

  {#if station && multiVoice}
    <VoiceRoster
      stationId={station.id}
      mixVoices={form.mix_voices}
      {canWrite}
    />
  {/if}
</div>
