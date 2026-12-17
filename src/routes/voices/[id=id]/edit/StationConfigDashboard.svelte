<script lang="ts">
  import { Radio } from '#lib/components/icons.js'
  import AssetManager from '#lib/components/AssetManager.svelte'
  import type { StationCard } from './station-config-controller.svelte'

  interface Props {
    cards: StationCard[]
    disabled: boolean
  }

  let { cards, disabled }: Props = $props()
</script>

{#if cards.length === 0}
  <div class="flex flex-col items-center justify-center gap-3 py-12 text-base-content/70">
    <Radio
      class="h-8 w-8"
      aria-hidden="true"
    />
    <p>Geen zenders beschikbaar</p>
  </div>
{:else}
  <div class="space-y-4">
    {#each cards as config (config.station.id)}
      {@const linked = config.stationVoiceId !== null}
      {@const locked = disabled || config.saving || !!config.assets?.saving}
      <div
        class={[
          'card border bg-base-100 shadow-sm',
          linked ? 'border-primary/20' : 'border-base-300 opacity-60',
          config.saving && 'pointer-events-none',
        ]}
      >
        <div class="card-body space-y-5 p-5">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div
                class="flex h-10 w-10 items-center justify-center rounded-xl {linked
                  ? 'bg-primary/10'
                  : 'bg-base-content/5'}"
              >
                <Radio
                  class="h-5 w-5 {linked ? 'text-primary' : 'text-base-content/30'}"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h3 class="font-semibold">{config.station.name}</h3>
                {#if linked}
                  <span class="flex items-center gap-1 text-xs text-base-content/70">
                    <span
                      class="h-1.5 w-1.5 rounded-full bg-success"
                      aria-hidden="true"
                    ></span>
                    Gekoppeld
                  </span>
                {:else}
                  <span class="text-xs text-base-content/70">Niet gekoppeld</span>
                {/if}
              </div>
            </div>
            <div class="flex items-center gap-2">
              {#if config.saving}
                <span class="loading loading-sm loading-spinner"></span>
              {/if}
              <input
                type="checkbox"
                class="toggle toggle-primary"
                aria-label="{config.station.name} koppelen"
                checked={linked}
                onchange={async ({ currentTarget }) => {
                  await config.toggle()
                  // The browser flipped the toggle already, and Svelte only writes it
                  // when the state changes, so a cancel or failure must put it back.
                  currentTarget.checked = linked
                }}
                disabled={locked}
              />
            </div>
          </div>

          {#if config.assets}
            <AssetManager
              list={config.assets}
              disabled={locked}
            />
          {/if}
        </div>
      </div>
    {/each}
  </div>
{/if}
