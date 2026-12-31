<script lang="ts">
  import { untrack } from 'svelte'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { putStationsIdFormat } from '#lib/api/generated/sdk.gen.js'
  import type { Asset, StationFormat } from '#lib/api/generated/types.gen.js'
  import { Check, ChevronLeft, ChevronRight, Trash2 } from '#lib/components/icons.js'
  import { MaybeTooltip } from '#lib/components/ui/index.js'
  import { toast } from '#lib/stores/toast.js'
  import { formatDuration } from '#lib/utils/format.js'
  import { confirmLeave } from '#lib/utils/routes.js'
  import {
    BED,
    EXAMPLES,
    audioOptions,
    defaultBed,
    elementLabel,
    formatErrors,
    idsUnderBed,
    moveElement,
    newElement,
    schedule,
    stretchBed,
    toFormat,
    type ElementType,
    type FormatBed,
    type FormatElement,
  } from './format'
  import AudioField from './AudioField.svelte'
  import FormatTimeline from './FormatTimeline.svelte'
  import OffsetField from './OffsetField.svelte'
  import SecondsInput from './SecondsInput.svelte'
  import Segments from './Segments.svelte'

  interface Props {
    stationId: number
    initial: StationFormat
    /** The station's own audio. */
    assets: Asset[]
    canWrite: boolean
  }

  let { stationId, initial, assets, canWrite }: Props = $props()

  let stored = $state.raw(untrack(() => initial.format))
  let elements = $state<FormatElement[]>(untrack(() => stored?.elements ?? []))
  let bed = $state<FormatBed | null>(untrack(() => stored?.bed ?? null))
  let selected = $state<string | null>(null)
  let errors = $state.raw<ReturnType<typeof formatErrors>>([])
  let saving = $state(false)

  const disabled = $derived(!canWrite || saving)
  const times = $derived(schedule(elements, bed, assets))
  const at = $derived(elements.findIndex(e => e.id === selected))
  const element = $derived<FormatElement | undefined>(elements[at])
  const dirty = $derived(
    JSON.stringify(toFormat(elements, bed)) !==
      JSON.stringify(toFormat(stored?.elements ?? [], stored?.bed ?? null))
  )

  /** Puts the blocks in this order; the bed stays under the blocks it was under. */
  function arrange(next: FormatElement[], under = idsUnderBed(elements, bed)): void {
    bed = stretchBed(bed, next, under)
    elements = next
    // The first block has nothing to overlap.
    if ((elements[0]?.offset ?? 0) < 0) elements[0].offset = undefined
  }

  function add(type: ElementType, index: number): void {
    const block = newElement(type, elements, index, assets)
    const under = idsUnderBed(elements, bed)
    // A story next to a story with music gets the music too.
    const joins = [elements[index - 1], elements[index]].some(e => under.includes(e?.id))
    if (type === 'story' && joins) under.push(block.id)
    arrange(elements.toSpliced(index, 0, block), under)
    selected = block.id
  }

  function remove(): void {
    if (selected === BED) bed = null
    else arrange(elements.filter(e => e.id !== selected))
    selected = null
  }

  function stretch(ids: string[]): void {
    if (!bed) selected = BED
    bed = stretchBed(bed ?? defaultBed(elements), elements, ids)
  }

  async function save(e: Event): Promise<void> {
    e.preventDefault()
    if (disabled) return
    const body = toFormat(elements, bed)
    saving = true
    try {
      // Babbel fills in defaults, so the editor continues from what it stored.
      stored = (await putStationsIdFormat({ path: { id: stationId }, body })).format
      elements = stored?.elements ?? []
      bed = stored?.bed ?? null
      errors = []
      toast.success('Formaat opgeslagen')
    } catch (err) {
      errors = formatErrors(getFieldErrors(err), body.elements)
      notifyMutationError(err, 'Formaat opslaan mislukt')
    } finally {
      saving = false
    }
  }

  confirmLeave('Het formaat heeft wijzigingen die niet zijn opgeslagen.', () => dirty)
</script>

{#snippet audioFields(target: FormatElement | FormatBed, label: string)}
  <AudioField
    {label}
    value={target}
    options={audioOptions(element?.type === 'voice' ? 'speech' : 'sound', assets)}
    onchange={v => Object.assign(target, v)}
  />
  <Segments
    legend="Als de audio ontbreekt"
    options={{ skip: 'Overslaan', fail: 'Geen bulletin' }}
    value={target.required === false ? 'skip' : 'fail'}
    onpick={v => (target.required = v === 'fail')}
  />
{/snippet}

<form
  onsubmit={save}
  class="space-y-4"
>
  <div class="flex flex-wrap items-baseline justify-between gap-x-4">
    <h2 class="card-title">Formaat</h2>
    {#if elements.length > 0}
      <span class="text-sm text-base-content/70 tabular-nums">
        Duurt ongeveer {formatDuration(times.total)}
      </span>
    {/if}
  </div>

  {#if elements.length === 0}
    <p>
      {stored ? '' : 'Deze zender maakt nog geen bulletins.'} Kies een begin, daarna pas je het aan.
    </p>
    <div class="grid gap-3 sm:grid-cols-3">
      {#each EXAMPLES as example (example.name)}
        <button
          type="button"
          class="cursor-pointer space-y-3 rounded-xl border border-base-300 p-4 text-left hover:border-primary"
          {disabled}
          onclick={() => {
            elements = structuredClone(example.elements)
            bed = structuredClone(example.bed)
          }}
        >
          <span class="block font-medium">{example.name}</span>
          <span class="flex h-6 gap-1">
            {#each example.elements as { id, type } (id)}
              <span
                class={[
                  'rounded-sm',
                  type === 'story' ? 'flex-1 bg-primary' : 'w-3 bg-neutral dark:bg-base-content',
                ]}
              ></span>
            {/each}
          </span>
          <span class={['block h-3 rounded-sm', example.bed && 'bg-secondary/40']}></span>
        </button>
      {/each}
    </div>
  {:else}
    <FormatTimeline
      bind:elements
      {bed}
      {times}
      bind:selected
      invalid={errors.map(e => e.id)}
      {disabled}
      onadd={add}
      onmove={(id, to) => arrange(moveElement(elements, id, to))}
      onstretch={stretch}
    />

    {#if errors.length > 0}
      <ul
        role="alert"
        class="space-y-1 text-sm text-error"
      >
        {#each errors as { id, text }, i (i)}
          {@const block = elements.find(e => e.id === id)}
          <li>
            {block ? `${elementLabel(block, elements)}, ` : id === BED ? 'Muziek, ' : ''}{text}
          </li>
        {/each}
      </ul>
    {/if}

    {#if element || (selected === BED && bed)}
      <fieldset
        class="min-w-0 space-y-4 rounded-xl border border-base-300 p-4"
        {disabled}
      >
        <div class="flex items-center gap-1">
          <span class="flex-1 font-medium">
            {element ? elementLabel(element, elements) : 'Muziek onder het bulletin'}
          </span>
          {#if element}
            {#each [['Eerder', ChevronLeft, at - 1], ['Later', ChevronRight, at + 1]] as const as [label, Icon, to] (label)}
              <!-- Not disabled at an edge, which would drop the focus. -->
              <button
                type="button"
                class={['btn btn-square btn-ghost btn-sm', !elements[to] && 'btn-disabled']}
                aria-disabled={!elements[to]}
                aria-label={label}
                title={label}
                onclick={() => elements[to] && arrange(moveElement(elements, element.id, to))}
              >
                <Icon
                  class="h-4 w-4"
                  aria-hidden="true"
                />
              </button>
            {/each}
          {/if}
          <button
            type="button"
            class="btn btn-square btn-ghost text-error btn-sm"
            aria-label="Verwijderen"
            title="Verwijderen"
            onclick={remove}
          >
            <Trash2
              class="h-4 w-4"
              aria-hidden="true"
            />
          </button>
        </div>

        <div class="flex flex-wrap items-start gap-x-6 gap-y-4">
          {#key at}
            {#if element}
              {#if element.type === 'gap'}
                <div class="space-y-1">
                  <span class="block text-sm font-medium">Duur</span>
                  <SecondsInput
                    label="Duur"
                    value={element.duration}
                    onchange={v => (element.duration = v)}
                  />
                </div>
              {:else if element.type !== 'story'}
                {@render audioFields(element, 'Audio')}
              {/if}
              <OffsetField
                value={element.offset}
                first={at === 0}
                onchange={v => (element.offset = v)}
              />
            {:else if bed}
              {@render audioFields(bed, 'Muziek')}
              <fieldset>
                <legend class="mb-1 text-sm font-medium">Loopt van en tot en met</legend>
                <div class="flex gap-2">
                  {#each [['first', 'Eerste blok'], ['last', 'Laatste blok']] as const as [end, label] (end)}
                    <select
                      class="select w-32 min-w-0 shrink select-sm"
                      aria-label={label}
                      bind:value={
                        () => bed?.[end],
                        id => id && stretch([id, end === 'first' ? bed!.last : bed!.first])
                      }
                    >
                      {#each elements as option (option.id)}
                        <option value={option.id}>{elementLabel(option, elements)}</option>
                      {/each}
                    </select>
                  {/each}
                </div>
              </fieldset>
              <Segments
                legend="Muziek vooraf"
                options={{ cue: 'Tot het mixpunt', seconds: 'Vaste tijd' }}
                value={bed.lead_in.cue ? 'cue' : 'seconds'}
                onpick={v =>
                  (bed!.lead_in =
                    v === 'cue' ? { cue: 'mix_point' } : { seconds: times.bed?.lead })}
              >
                {#if !bed.lead_in.cue}
                  <SecondsInput
                    label="Seconden vooraf"
                    value={bed.lead_in.seconds}
                    onchange={seconds => (bed!.lead_in = { seconds })}
                  />
                {/if}
              </Segments>
              <label class="space-y-1">
                <span class="block text-sm font-medium">Volume</span>
                <span class="input w-24 input-sm">
                  <input
                    type="number"
                    min="-60"
                    max="12"
                    step="any"
                    bind:value={bed.gain}
                  />
                  <span class="text-base-content/70">dB</span>
                </span>
              </label>
              <Segments
                legend="Einde"
                options={{ cut: 'Afkappen', fade: 'Uitfaden', backtime: 'Eigen einde' }}
                value={bed.end}
                onpick={v => (bed!.end = v)}
              >
                {#if bed.end === 'fade'}
                  <SecondsInput
                    label="Seconden uitfaden"
                    placeholder="auto"
                    value={bed.fade_seconds}
                    onchange={v => (bed!.fade_seconds = v ?? null)}
                  />
                {/if}
              </Segments>
              <label class="flex h-8 items-center gap-2 self-end">
                <input
                  type="checkbox"
                  class="toggle toggle-primary toggle-sm"
                  bind:checked={bed.loop}
                />
                <span class="text-sm">Lus herhalen als de muziek te kort is</span>
              </label>
            {/if}
          {/key}
        </div>
      </fieldset>
    {:else}
      <p class="text-sm text-base-content/70">
        Klik op een blok, een pauze of de muziek om die aan te passen. Sleep om te verplaatsen.
      </p>
    {/if}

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
  {/if}
</form>
