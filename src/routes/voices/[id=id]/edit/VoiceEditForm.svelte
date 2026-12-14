<script lang="ts">
  import { untrack } from 'svelte'
  import { beforeNavigate, goto } from '$app/navigation'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { voiceSchema, type VoiceFormData } from '#lib/schemas/voice.js'
  import { putVoicesId } from '#lib/api/generated/sdk.gen.js'
  import { toVoiceApiFormat } from '#lib/api/voices.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { MaybeTooltip, TextInput, PageHeader } from '#lib/components/ui/index.js'
  import StationConfigDashboard from './StationConfigDashboard.svelte'
  import { X, Check } from '#lib/components/icons.js'
  import { shouldConfirmLeave } from './station-config'
  import { createStationCard } from './station-config-controller.svelte'
  import type { PageData } from './$types'

  interface Props {
    data: PageData
  }

  let { data }: Props = $props()
  const auth = getAuthContext()

  const initial = untrack(() => data)
  const stationVoices = new Map(initial.stationVoices.map(sv => [sv.station_id, sv]))
  const cards = initial.stations.map(station =>
    createStationCard(station, initial.voice.id, stationVoices.get(station.id))
  )
  let form = $state<VoiceFormData>({
    name: initial.voice.name ?? '',
    elevenlabs_voice_id: initial.voice.elevenlabs_voice_id ?? '',
  })
  let errors = $state<Record<string, string>>({})
  let submitting = $state(false)
  const canWrite = $derived(auth.can('voices', 'write'))

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault()
    e.stopPropagation()

    if (!canWrite) return
    if (submitting) return
    if (cards.some(c => c.saving)) return

    const result = validateForm(voiceSchema, form)
    if (!result.success) {
      errors = result.errors
      return
    }
    errors = {}

    submitting = true

    try {
      await putVoicesId({ path: { id: data.voice.id }, body: toVoiceApiFormat(result.data) })
      toast.success('Stem bijgewerkt')
      await goto(resolveInternalHref('/voices'))
    } catch (err) {
      errors = getFieldErrors(err)
      notifyMutationError(err, 'Bijwerken mislukt')
    } finally {
      submitting = false
    }
  }

  beforeNavigate(({ cancel, to }) => {
    if (
      shouldConfirmLeave(cards, to?.url.pathname) &&
      !confirm('Je hebt een gekozen bestand nog niet geüpload. Pagina verlaten?')
    ) {
      cancel()
    }
  })

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!shouldConfirmLeave(cards)) return
    event.preventDefault()
    event.returnValue = ''
  }
</script>

<svelte:window onbeforeunload={handleBeforeUnload} />

<div class="space-y-6">
  <PageHeader
    title={canWrite ? 'Stem bewerken' : 'Stem bekijken'}
    subtitle={data.voice.name ?? ''}
  />

  <div class="card bg-base-100">
    <div class="card-body">
      <h2 class="card-title">Algemeen</h2>
      <form
        onsubmit={handleSubmit}
        class="space-y-6"
      >
        <TextInput
          id="name"
          label="Naam"
          bind:value={form.name}
          error={errors.name}
          placeholder="Bijv. Dutch Male"
          disabled={!canWrite}
        />

        <TextInput
          id="elevenlabs_voice_id"
          label="ElevenLabs voice-ID"
          bind:value={form.elevenlabs_voice_id}
          error={errors.elevenlabs_voice_id}
          placeholder="Bijv. JBFqnCBsd6RMkjVDRZzb"
          hint="Laat leeg om de AI-stem te ontkoppelen."
          disabled={!canWrite}
        />

        <div class="flex justify-end gap-2">
          <MaybeTooltip
            when={!canWrite}
            tip="Geen rechten"
            placement="tooltip-left"
          >
            <button
              type="submit"
              class="btn btn-primary"
              disabled={submitting || !canWrite}
            >
              {#if submitting}
                <span class="loading loading-sm loading-spinner"></span>
              {:else}
                <Check class="h-5 w-5" />
              {/if}
              Gegevens opslaan
            </button>
          </MaybeTooltip>
        </div>
      </form>
    </div>
  </div>

  <div class="card bg-base-100">
    <div class="card-body">
      <h2 class="card-title">Zenderconfiguratie</h2>
      <p class="page-subtitle mb-4">
        Koppel deze stem aan zenders en configureer de jingle, intro en outro.
      </p>

      <StationConfigDashboard
        {cards}
        disabled={submitting || !canWrite}
      />
    </div>
  </div>

  <div class="flex gap-2">
    <a
      href={resolveInternalHref('/voices')}
      class="btn btn-ghost"
    >
      <X class="h-5 w-5" />
      Terug naar overzicht
    </a>
  </div>
</div>
