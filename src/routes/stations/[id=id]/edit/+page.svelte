<script lang="ts">
  import AssetManager from '#lib/components/AssetManager.svelte'
  import { createAssetList } from '#lib/assets/asset-list.svelte.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import StationForm from '../../StationForm.svelte'
  import FormatEditor from './FormatEditor.svelte'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  const auth = getAuthContext()
  const canWrite = $derived(auth.can('stations', 'write'))

  const assets = $derived(
    createAssetList('station', data.station.id, data.assets, data.station.name)
  )
</script>

{#key data.station.id}
  <div class="space-y-6">
    <StationForm station={data.station} />

    <div class="card bg-base-100">
      <div class="card-body">
        <h2 class="card-title">Formaat</h2>
        <p class="page-subtitle mb-4">
          De volgorde van het bulletin. Eén nieuwslezer moet elk berichtblok kunnen vullen, anders
          komt er geen bulletin.
        </p>
        <FormatEditor
          stationId={data.station.id}
          initial={data.format}
          stationSlots={assets.assets.map(a => a.slot)}
          {canWrite}
        />
      </div>
    </div>

    <div class="card bg-base-100">
      <div class="card-body">
        <h2 class="card-title">Audio van de zender</h2>
        <p class="page-subtitle mb-4">
          Geluiden en spraak van de zender zelf, zoals een opener of tussenstuk. Audio van een
          nieuwslezer staat bij de stem.
        </p>
        <AssetManager
          list={assets}
          disabled={!canWrite}
        />
      </div>
    </div>
  </div>
{/key}
