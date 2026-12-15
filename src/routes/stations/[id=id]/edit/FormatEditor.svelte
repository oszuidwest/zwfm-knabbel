<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { putStationsIdFormat } from '#lib/api/generated/sdk.gen.js'
  import type { StationFormat } from '#lib/api/generated/types.gen.js'
  import { ChevronLeft, ChevronRight, Check, Plus, Trash2 } from '#lib/components/icons.js'
  import { MaybeTooltip } from '#lib/components/ui/index.js'
  import { toast } from '#lib/stores/toast.js'
  import { confirmLeave, resolveInternalHref } from '#lib/utils/routes.js'
  import {
    MAX_ELEMENTS,
    MAX_STORIES,
    TYPE_LABELS,
    defaultBed,
    groupFormatErrors,
    moveElement,
    newElement,
    toFormat,
    type ElementType,
    type FormatBed,
    type FormatElement,
  } from './format'

  interface Props {
    stationId: number
    initial: StationFormat
    /** Slots of the station's own assets, offered while typing a slot. */
    stationSlots: string[]
    canWrite: boolean
  }

  let { stationId, initial, stationSlots, canWrite }: Props = $props()

  const start = untrack(() => initial)
  let elements = $state<FormatElement[]>(structuredClone(start.format?.elements ?? []))
  let bed = $state<FormatBed | null>(structuredClone(start.format?.bed ?? null))
  let hasFormat = $state(start.format !== null)
  let saved = $state(snapshot(start))

  /** The stored format as the editor would send it, to tell whether there are changes. */
  function snapshot({ format }: StationFormat): string {
    return JSON.stringify(toFormat(format?.elements ?? [], format?.bed ?? null))
  }
  let errors = $state<Record<string, string>>({})
  let saving = $state(false)

  const disabled = $derived(!canWrite || saving)
  const grouped = $derived(groupFormatErrors(errors))
  const dirty = $derived(JSON.stringify(toFormat(elements, bed)) !== saved)
  const storyCount = $derived(elements.filter(e => e.type === 'story').length)

  function label(element: FormatElement, index: number): string {
    const slot = element.slot ? ` (${element.slot})` : ''
    return `${index + 1}. ${TYPE_LABELS[element.type]}${slot}`
  }

  // Error paths use indices, so they no longer fit once blocks change place.
  function setElements(next: FormatElement[]): void {
    elements = next
    errors = {}
  }

  async function move(index: number, delta: -1 | 1): Promise<void> {
    const { id } = elements[index]
    setElements(moveElement(elements, index, delta))
    await tick()
    // Keeps focus on the moved block, on the other button once at an edge.
    const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-move="${id}"]`)
    const preferred = delta === -1 ? buttons[0] : buttons[1]
    ;(preferred?.disabled ? [...buttons].find(b => !b.disabled) : preferred)?.focus()
  }

  async function save(e: Event): Promise<void> {
    e.preventDefault()
    if (disabled) return
    const body = toFormat(elements, bed)
    saving = true
    try {
      const result = await putStationsIdFormat({ path: { id: stationId }, body })
      // Babbel fills in defaults, so the editor continues from what it stored.
      elements = structuredClone(result.format?.elements ?? [])
      bed = structuredClone(result.format?.bed ?? null)
      saved = snapshot(result)
      hasFormat = result.format !== null
      errors = {}
      toast.success('Formaat opgeslagen')
    } catch (err) {
      errors = getFieldErrors(err)
      notifyMutationError(err, 'Formaat opslaan mislukt')
    } finally {
      saving = false
    }
  }

  // An expired session moves to the login page and must not be held up.
  confirmLeave(
    'Het formaat heeft wijzigingen die niet zijn opgeslagen. Pagina verlaten?',
    to => dirty && to?.pathname !== resolveInternalHref('/login')
  )
</script>

{#snippet errorList(id: string, entries: [string, string][] | undefined)}
  {#if entries?.length}
    <ul
      {id}
      class="space-y-1 text-sm text-error"
    >
      {#each entries as [field, message], i (i)}
        <li>{field ? `${field}: ` : ''}{message}</li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet numberField(
  labelText: string,
  value: number | null | undefined,
  set: (v: number | undefined) => void,
  attrs: { min?: number; max?: number; step?: number | 'any'; placeholder?: string }
)}
  <label class="space-y-1">
    <span class="text-sm font-medium">{labelText}</span>
    <input
      type="number"
      class="input w-full input-sm"
      {...attrs}
      value={value ?? ''}
      oninput={e => {
        const raw = e.currentTarget.value
        set(raw === '' ? undefined : Number(raw))
      }}
      {disabled}
    />
  </label>
{/snippet}

{#snippet slotFields(target: FormatElement | FormatBed, prefix: string)}
  <label class="space-y-1">
    <span class="text-sm font-medium">Eigenaar</span>
    <select
      class="select w-full select-sm"
      bind:value={target.scope}
      {disabled}
    >
      <option value="station">Zender</option>
      <option value="station_voice">Stem van de nieuwslezer</option>
    </select>
  </label>
  <label class="space-y-1">
    <span class="text-sm font-medium">Slot</span>
    <input
      class={['input w-full input-sm', errors[`${prefix}.slot`] && 'input-error']}
      list="slots-{target.scope}"
      bind:value={target.slot}
      aria-invalid={errors[`${prefix}.slot`] ? true : undefined}
      {disabled}
    />
  </label>
  <label class="flex items-center gap-2 self-end pb-1">
    <input
      type="checkbox"
      class="checkbox checkbox-sm"
      bind:checked={() => target.required ?? true, v => (target.required = v)}
      {disabled}
    />
    <span class="text-sm">Verplicht</span>
  </label>
{/snippet}

<datalist id="slots-station">
  {#each stationSlots as slot (slot)}
    <option value={slot}></option>
  {/each}
</datalist>
<datalist id="slots-station_voice">
  <option value="jingle"></option>
  <option value="intro"></option>
  <option value="outro"></option>
</datalist>

<form
  onsubmit={save}
  class="space-y-4"
>
  {#if !hasFormat}
    <div
      role="status"
      class="alert alert-warning"
    >
      Nog geen formaat: deze zender maakt geen journaals
    </div>
  {/if}
  {@render errorList('format-errors', grouped.other)}

  <ol class="space-y-3">
    {#each elements as element, index (element.id)}
      {@const prefix = `elements[${index}]`}
      {@const blockErrors = grouped.blocks.get(index)}
      <li
        class={[
          'space-y-3 rounded-xl border p-3',
          blockErrors ? 'border-error' : 'border-base-300',
        ]}
        aria-label={label(element, index)}
        aria-describedby={blockErrors ? `block-${element.id}-errors` : undefined}
      >
        <div class="flex items-center gap-2">
          <span class="font-medium">{label(element, index)}</span>
          <span class="flex-1"></span>
          <button
            type="button"
            class="btn btn-square btn-ghost btn-sm"
            data-move={element.id}
            aria-label="{label(element, index)} omhoog"
            onclick={() => move(index, -1)}
            disabled={disabled || index === 0}
          >
            <ChevronLeft
              class="h-4 w-4 rotate-90"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="btn btn-square btn-ghost btn-sm"
            data-move={element.id}
            aria-label="{label(element, index)} omlaag"
            onclick={() => move(index, 1)}
            disabled={disabled || index === elements.length - 1}
          >
            <ChevronRight
              class="h-4 w-4 rotate-90"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="btn btn-square btn-ghost text-error btn-sm"
            aria-label="{label(element, index)} verwijderen"
            onclick={() => setElements(elements.filter((_, i) => i !== index))}
            {disabled}
          >
            <Trash2
              class="h-4 w-4"
              aria-hidden="true"
            />
          </button>
        </div>

        <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
          {#if element.type === 'voice' || element.type === 'sound'}
            {@render slotFields(element, prefix)}
          {:else if element.type === 'gap'}
            {@render numberField('Duur (s)', element.duration, v => (element.duration = v), {
              min: 0,
              step: 'any',
            })}
          {/if}
          {@render numberField('Verschuiving (s)', element.offset, v => (element.offset = v), {
            step: 'any',
            placeholder: 'standaard',
          })}
        </div>
        {@render errorList(`block-${element.id}-errors`, blockErrors)}
      </li>
    {:else}
      <li class="text-sm text-base-content/70">Nog geen blokken</li>
    {/each}
  </ol>
  <p class="text-xs text-base-content/70">
    Verschuiving: seconden ten opzichte van het einde van het vorige blok; negatief laat blokken
    overlappen. Leeg betekent de pauze van de zender tussen twee gesproken blokken en anders nul.
  </p>

  <div class="flex flex-wrap gap-2">
    {#each ['story', 'voice', 'sound', 'gap'] as const as type (type)}
      <button
        type="button"
        class="btn btn-outline btn-sm"
        onclick={() => setElements([...elements, newElement(type as ElementType, elements)])}
        disabled={disabled ||
          elements.length >= MAX_ELEMENTS ||
          (type === 'story' && storyCount >= MAX_STORIES)}
      >
        <Plus
          class="h-4 w-4"
          aria-hidden="true"
        />
        {TYPE_LABELS[type]}
      </button>
    {/each}
  </div>

  <div class="space-y-3 rounded-xl border border-base-300 p-3">
    <label class="flex items-center justify-between gap-3">
      <span class="font-medium">Bed onder de blokken</span>
      <input
        type="checkbox"
        class="toggle toggle-primary toggle-sm"
        checked={bed !== null}
        onchange={e => (bed = e.currentTarget.checked ? defaultBed(elements) : null)}
        {disabled}
      />
    </label>
    {#if bed}
      {@const anchors = elements.map((element, index) => ({
        value: element.id,
        label: label(element, index),
      }))}
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
        {@render slotFields(bed, 'bed')}
        <span></span>
        {#each [['first', 'Eerste blok'], ['last', 'Laatste blok']] as const as [key, text] (key)}
          <label class="space-y-1">
            <span class="text-sm font-medium">{text}</span>
            <select
              class="select w-full select-sm"
              bind:value={bed[key]}
              {disabled}
            >
              {#each anchors as anchor (anchor.value)}
                <option value={anchor.value}>{anchor.label}</option>
              {/each}
            </select>
          </label>
        {/each}
        <label class="space-y-1">
          <span class="text-sm font-medium">Aanloop</span>
          <select
            class="select w-full select-sm"
            value={bed.lead_in.cue ? 'cue' : 'seconds'}
            onchange={e => {
              if (bed) {
                bed.lead_in =
                  e.currentTarget.value === 'cue' ? { cue: 'mix_point' } : { seconds: 0 }
              }
            }}
            {disabled}
          >
            <option value="cue">Mixpunt van het bed</option>
            <option value="seconds">Vast aantal seconden</option>
          </select>
        </label>
        {#if !bed.lead_in.cue}
          {@render numberField(
            'Aanloop (s)',
            bed.lead_in.seconds,
            v => bed && (bed.lead_in = { seconds: v }),
            { min: 0, step: 'any' }
          )}
        {/if}
        {@render numberField('Volume (dB)', bed.gain, v => bed && (bed.gain = v), {
          min: -60,
          max: 12,
          step: 'any',
        })}
        <label class="flex items-center gap-2 self-end pb-1">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            bind:checked={() => bed?.loop ?? false, v => bed && (bed.loop = v)}
            {disabled}
          />
          <span class="text-sm">Lus herhalen</span>
        </label>
        <label class="space-y-1">
          <span class="text-sm font-medium">Einde</span>
          <select
            class="select w-full select-sm"
            bind:value={bed.end}
            {disabled}
          >
            <option value="cut">Afkappen</option>
            <option value="fade">Uitfaden</option>
            <option value="backtime">Backtimen (opgenomen einde)</option>
          </select>
        </label>
        {#if bed.end === 'fade'}
          {@render numberField(
            'Uitfaden (s)',
            bed.fade_seconds,
            v => bed && (bed.fade_seconds = v ?? null),
            { min: 0, step: 'any', placeholder: 'standaard van de audio' }
          )}
        {/if}
      </div>
      <p class="text-xs text-base-content/70">
        Het bed loopt van het eerste tot en met het laatste blok. De aanloop is de tijd tussen het
        begin van het bed en het eerste blok.
      </p>
      {@render errorList('bed-errors', grouped.bed)}
    {/if}
  </div>

  <div class="flex justify-end">
    <MaybeTooltip
      when={!canWrite}
      tip="Geen rechten"
      placement="tooltip-left"
    >
      <button
        type="submit"
        class="btn btn-primary"
        disabled={disabled || !dirty}
      >
        {#if saving}
          <span class="loading loading-sm loading-spinner"></span>
        {:else}
          <Check class="h-5 w-5" />
        {/if}
        Formaat opslaan
      </button>
    </MaybeTooltip>
  </div>
</form>
