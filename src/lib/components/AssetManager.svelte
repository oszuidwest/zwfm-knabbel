<script lang="ts">
  import { getMediaUrl } from '#lib/api/client.js'
  import { fieldLabels } from '#lib/api/problems.js'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import { CUES, KIND_LABELS, formatSeconds, type Asset } from '#lib/assets/assets.js'
  import type { AssetList } from '#lib/assets/asset-list.svelte.js'
  import { Plus, Trash2, Upload, X } from '#lib/components/icons.js'
  import { AudioPlayer, fieldA11y, fieldMessages } from '#lib/components/ui/index.js'
  import { confirmLeave } from '#lib/utils/routes.js'

  interface Props {
    list: AssetList
    disabled: boolean
  }

  let { list, disabled }: Props = $props()

  const locked = $derived(disabled || list.saving)
  const prefix = $derived(`${list.scope}-${list.ownerId}`)

  function cueSummary(asset: Asset): string {
    const parts: string[] = []
    if (asset.mix_point != null) parts.push(`mixpunt ${formatSeconds(asset.mix_point)}`)
    if (asset.loop_start != null && asset.loop_end != null) {
      parts.push(`lus ${formatSeconds(asset.loop_start)}–${formatSeconds(asset.loop_end)}`)
    }
    if (asset.fade_seconds != null) parts.push(`uitfaden ${formatSeconds(asset.fade_seconds)}`)
    return parts.join(' · ')
  }

  confirmLeave('Je hebt een gekozen bestand nog niet geüpload.', () => !!list.draft?.file)
</script>

<div class="space-y-3">
  {#each list.assets as asset (asset.slot)}
    {@const label = `${asset.slot} voor ${list.subject}`}
    <div class="space-y-2 rounded-xl border border-base-300 p-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{asset.slot}</span>
        <span class="badge badge-ghost badge-sm">{KIND_LABELS[asset.kind]}</span>
        <span class="text-sm text-base-content/70 tabular-nums">
          {formatSeconds(asset.duration_seconds)}
        </span>
        {#if cueSummary(asset)}
          <span class="text-xs text-base-content/70">{cueSummary(asset)}</span>
        {/if}
      </div>
      <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <div class="min-w-0 basis-full sm:flex-1 sm:basis-0">
          <AudioPlayer
            src={getMediaUrl(`${asset.audio_url}?v=${encodeURIComponent(asset.updated_at)}`)}
            duration={asset.duration_seconds}
            {label}
            size="sm"
            disabled={list.saving}
          />
        </div>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          aria-label="{label} vervangen"
          onclick={() => list.edit(asset)}
          disabled={locked}
        >
          Vervang
        </button>
        <button
          type="button"
          class="btn btn-ghost text-error btn-sm"
          aria-label="{label} verwijderen"
          onclick={() => list.remove(asset.slot)}
          disabled={locked}
        >
          <Trash2
            class="h-4 w-4"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  {:else}
    <p class="text-sm text-base-content/70">Nog geen audio</p>
  {/each}

  <!-- Remounted per draft, because a file input keeps showing the file picked before. -->
  {#key list.draft}{#if list.draft}
      {@const draft = list.draft}
      <div
        role="group"
        aria-label={draft.replacing
          ? `${draft.slot} voor ${list.subject} vervangen`
          : `Audio toevoegen voor ${list.subject}`}
        class="space-y-3 rounded-xl border-2 border-warning bg-warning/10 p-3"
      >
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label class="space-y-1">
            <span class="text-sm font-medium">Slot</span>
            <input
              id="{prefix}-slot"
              class={['input w-full input-sm', list.errors.slot && 'input-error']}
              bind:value={draft.slot}
              placeholder="Bijv. opener"
              {...fieldA11y(`${prefix}-slot`, list.errors.slot)}
              disabled={locked || draft.replacing}
            />
            {@render fieldMessages(`${prefix}-slot`, list.errors.slot)}
          </label>
          <label class="space-y-1">
            <span class="text-sm font-medium">Soort</span>
            <select
              class="select w-full select-sm"
              bind:value={draft.kind}
              {...fieldA11y(`${prefix}-kind`, list.errors.kind)}
              disabled={locked}
            >
              <option value="sound">Geluid (stereo, eigen niveau)</option>
              <option value="speech">Spraak (mono, genormaliseerd)</option>
            </select>
            {@render fieldMessages(`${prefix}-kind`, list.errors.kind)}
          </label>
        </div>

        <label class="block space-y-1">
          <span class="text-sm font-medium">Audiobestand</span>
          <input
            id="{prefix}-audio"
            type="file"
            accept={AUDIO_ACCEPT}
            class={['file-input w-full file-input-sm', list.errors.audio && 'file-input-error']}
            {...fieldA11y(`${prefix}-audio`, list.errors.audio)}
            onchange={e => {
              list.selectFile(e.currentTarget.files?.[0] ?? null)
              // A rejected file must not stay visible in the picker.
              if (!list.draft?.file) e.currentTarget.value = ''
            }}
            disabled={locked}
          />
          {@render fieldMessages(`${prefix}-audio`, list.errors.audio)}
        </label>

        {#if draft.kind === 'sound'}
          <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
            {#each CUES as cue (cue)}
              <label class="space-y-1">
                <span class="text-sm font-medium">{fieldLabels[cue]} (s)</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  class={['input w-full input-sm', list.errors[cue] && 'input-error']}
                  bind:value={draft[cue]}
                  {...fieldA11y(`${prefix}-${cue}`, list.errors[cue])}
                  disabled={locked}
                />
                {@render fieldMessages(`${prefix}-${cue}`, list.errors[cue])}
              </label>
            {/each}
          </div>
          <p class="text-xs text-base-content/70">
            Een lus heeft een begin en een einde; uitfaden is de standaardduur als het formaat er
            geen noemt.
            {#if draft.replacing}Cues veranderen kan alleen samen met een nieuw bestand.{/if}
          </p>
        {/if}

        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (list.draft = null)}
            disabled={list.saving}
          >
            <X
              class="h-4 w-4"
              aria-hidden="true"
            />
            Annuleren
          </button>
          <button
            type="button"
            class="btn btn-sm btn-warning"
            onclick={() => list.upload()}
            disabled={locked}
          >
            {#if list.saving}
              <span class="loading loading-xs loading-spinner"></span>
            {:else}
              <Upload
                class="h-4 w-4"
                aria-hidden="true"
              />
            {/if}
            Upload
          </button>
        </div>
      </div>
    {:else}
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        aria-label="Audio toevoegen voor {list.subject}"
        onclick={() => list.edit()}
        disabled={locked}
      >
        <Plus
          class="h-4 w-4"
          aria-hidden="true"
        />
        Audio toevoegen
      </button>
    {/if}{/key}
</div>
