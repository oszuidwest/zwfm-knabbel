<script lang="ts">
  import { fieldLabels } from '#lib/api/problems.js'
  import { Radio } from '#lib/components/icons.js'
  import StationAudioSlot from './StationAudioSlot.svelte'
  import type { StationCard } from './station-config-controller.svelte'
  import { SLOTS, formatSeconds, subjectOf } from './station-config'

  interface Props {
    cards: StationCard[]
    disabled: boolean
  }

  let { cards, disabled }: Props = $props()
</script>

{#snippet slider(config: StationCard, key: 'mix_point' | 'bed_fade_out', max: number, hint: string)}
  {@const id = `${key === 'mix_point' ? 'mixPoint' : 'bedFadeOut'}-${config.station.id}`}
  <div class="space-y-3">
    <div class="flex items-center justify-between">
      <label
        class="text-sm font-medium"
        for={id}
      >
        {fieldLabels[key]}
      </label>
      <span class="rounded bg-base-200 px-2 py-0.5 text-sm font-semibold tabular-nums">
        {formatSeconds(config[key])}
      </span>
    </div>
    <input
      {id}
      type="range"
      aria-label={subjectOf(config, key)}
      class="range w-full range-primary range-sm"
      min="0"
      {max}
      step="0.5"
      bind:value={config[key]}
      onchange={() => config.save(key)}
      disabled={disabled || config.saving}
    />
    <p class="text-xs text-base-content/70">{hint}</p>
  </div>
{/snippet}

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
      {@const locked = disabled || config.saving}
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

          {#if linked}
            {@render slider(config, 'mix_point', 20, 'Wanneer de stem begint over de jingle')}

            {#each SLOTS as slot (slot)}
              <StationAudioSlot
                {config}
                {slot}
                {disabled}
              />

              <!-- The bed options shape the jingle, so they wait for one. -->
              {#if slot === 'jingle' && config.jingle.audio}
                <div class="space-y-3">
                  <label class="flex items-center justify-between gap-3">
                    <span class="text-sm font-medium">{fieldLabels.bed_loop}</span>
                    <input
                      type="checkbox"
                      class="toggle toggle-primary toggle-sm"
                      aria-label={subjectOf(config, 'bed_loop')}
                      checked={config.bed_loop}
                      onchange={e => {
                        config.bed_loop = e.currentTarget.checked
                        config.save('bed_loop')
                      }}
                      disabled={locked}
                    />
                  </label>
                  <p class="text-xs text-base-content/70">
                    Herhaal de jingle vanaf het mixpunt tot het einde van het bulletin
                  </p>
                </div>

                {@render slider(
                  config,
                  'bed_fade_out',
                  30,
                  'Hoe lang de jingle na de laatste woorden doorspeelt en uitfadet (0 = direct stoppen). Zonder herhalen stopt het uitfaden waar de jingle eindigt.'
                )}
              {/if}
            {/each}
          {/if}
        </div>
      </div>
    {/each}
  </div>
{/if}
