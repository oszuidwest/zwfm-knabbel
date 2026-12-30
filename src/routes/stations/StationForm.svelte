<script lang="ts">
  import { goto } from '$app/navigation'
  import { untrack } from 'svelte'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { stationSchema, type StationFormData } from '#lib/schemas/station.js'
  import { postStations, putStationsId } from '#lib/api/generated/sdk.gen.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { TextInput, FormActions, PageHeader } from '#lib/components/ui/index.js'
  import type { Station } from '#lib/types/index.js'

  interface Props {
    /** The station to edit; without it the form creates a new one. */
    station?: Station
  }

  let { station }: Props = $props()
  const auth = getAuthContext()

  let form = $state<StationFormData>({ name: untrack(() => station?.name ?? '') })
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

    submitting = true
    try {
      if (station) {
        await putStationsId({ path: { id: station.id }, body: form })
        toast.success('Zender bijgewerkt')
        await goto(resolveInternalHref('/stations'), { refreshAll: true })
      } else {
        const { id } = await postStations({ body: form })
        toast.success('Zender aangemaakt')
        // It makes no bulletins until it has a format, which is set there.
        await goto(resolveInternalHref(`/stations/${id}/edit`))
      }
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

        <FormActions
          cancelHref="/stations"
          {submitting}
          canSubmit={canWrite}
        />
      </form>
    </div>
  </div>
</div>
