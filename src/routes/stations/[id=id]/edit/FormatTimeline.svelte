<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { ClassValue } from 'svelte/elements'
  import { FileText, GripVertical, Mic, Music, Plus, VolumeX } from '#lib/components/icons.js'
  import { formatDuration } from '#lib/utils/format.js'
  import {
    BED,
    MAX_ELEMENTS,
    MAX_STORIES,
    OWNER_LABELS,
    elementLabel,
    offsetLabel,
    schedule,
    slotLabel,
    type ElementType,
    type FormatBed,
    type FormatElement,
  } from './format'
  import OffsetField from './OffsetField.svelte'

  interface Props {
    elements: FormatElement[]
    bed: FormatBed | null
    times: ReturnType<typeof schedule>
    /** The ID of the block being edited, or BED. */
    selected: string | null
    /** IDs of blocks Babbel refused, or BED. */
    invalid: (string | null)[]
    disabled: boolean
    onadd: (type: ElementType, at: number) => void
    onmove: (from: number, to: number) => void
    /** Puts the bed under two blocks and everything between them. */
    onstretch: (ids: string[]) => void
  }

  let {
    elements = $bindable(),
    bed,
    times,
    selected = $bindable(),
    invalid,
    disabled,
    onadd,
    onmove,
    onstretch,
  }: Props = $props()

  const LOOKS = {
    story: { label: 'Bericht', icon: FileText, tone: 'bg-primary text-primary-content', width: 62 },
    voice: {
      label: 'Stem',
      icon: Mic,
      tone: 'bg-neutral text-neutral-content dark:bg-base-content dark:text-base-100',
      width: 96,
    },
    sound: { label: 'Geluid', icon: Music, tone: 'bg-secondary text-secondary-content', width: 96 },
    gap: {
      label: 'Stilte',
      icon: VolumeX,
      tone: 'border border-dashed border-base-content/30 text-base-content/70',
      width: 58,
    },
  }

  let grid: HTMLElement
  let menu: HTMLElement

  /** A column for the time before each block and one for the block, as wide as it lasts. */
  const columns = $derived(
    elements
      .map(({ type, offset = 0 }, i) => {
        const before = offset > 0 ? 48 : offset < 0 ? 0 : 16
        return `${before}px minmax(${LOOKS[type].width}px, ${times.blocks[i].seconds}fr)`
      })
      .join(' ') + ' 56px'
  )

  /** Where the add menu puts a block. */
  let addAt = $state(0)
  /** The dragged block: its index, the index it would get, and where the pointer was and is. */
  let drag = $state<{ from: number; to: number; startX: number; x: number }>()
  /** The dragged end of the bed: its side, the block at the other end, and how far off it was held. */
  let pull: { side: 'left' | 'right'; other: string; grip: number } | undefined

  /** Where every block is on screen. */
  const boxes = () =>
    [...grid.querySelectorAll('[data-block]')].map(el => el.getBoundingClientRect())

  // Touch scrolls the timeline; the buttons Eerder and Later move a block there.
  function grab(e: PointerEvent & { currentTarget: HTMLElement }, index: number): void {
    if (disabled || e.button || e.pointerType === 'touch') return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag = { from: index, to: index, startX: e.clientX, x: e.clientX }
  }

  function dragTo(x: number): void {
    if (!drag) return
    const { from } = drag
    drag.x = x
    drag.to = boxes().filter((b, i) => i !== from && (b.left + b.right) / 2 < x).length
  }

  function drop(): void {
    if (drag && drag.to !== drag.from) onmove(drag.from, drag.to)
    drag = undefined
  }

  function stretchTo(x: number): void {
    if (!pull) return
    const { side, other, grip } = pull
    // The block whose edge on that side is nearest to the dragged end.
    const gaps = boxes().map(b => Math.abs(b[side] - x - grip))
    onstretch([other, elements[gaps.indexOf(Math.min(...gaps))].id])
  }

  const canAdd = (type: ElementType): boolean =>
    elements.length < MAX_ELEMENTS &&
    (type !== 'story' || elements.filter(e => e.type === 'story').length < MAX_STORIES)

  const outline = (id: string) => [
    'outline-offset-2 focus-visible:outline-2',
    selected === id && 'outline-2',
    invalid.includes(id) ? 'outline-2 outline-error' : 'outline-base-content',
  ]
</script>

{#snippet addButton(at: number, label: string, content: Snippet, style: ClassValue)}
  <button
    type="button"
    class={style}
    style:grid-column={2 * at + 1}
    aria-label={label}
    aria-haspopup="dialog"
    title={label}
    {disabled}
    onclick={e => {
      // Still open when the next one is opened by keyboard.
      menu.hidePopover()
      addAt = at
      menu.showPopover({ source: e.currentTarget })
    }}
  >
    {@render content()}
  </button>
{/snippet}

<div class="overflow-x-auto">
  <div
    bind:this={grid}
    class="grid w-full min-w-min grid-rows-[1.5rem_6rem_3.5rem] pt-1 pr-2 pb-2 pl-4 select-none"
    style:grid-template-columns={columns}
  >
    {#each elements as element, i (element.id)}
      {@const { type, offset = 0 } = element}
      {@const { icon: Icon, tone } = LOOKS[type]}
      {@const name = elementLabel(element, elements)}
      {@const note = !element.scope
        ? ''
        : element.required === false
          ? 'mag ontbreken'
          : OWNER_LABELS[element.scope]}
      <span
        class="row-start-1 text-xs text-base-content/70 tabular-nums"
        style:grid-column={2 * i + 2}
      >
        {formatDuration(Math.max(0, times.blocks[i].start))}
      </span>
      <button
        type="button"
        data-block={element.id}
        class={[
          '@container row-start-2 min-w-0 cursor-pointer rounded-lg text-left',
          tone,
          outline(element.id),
          offset < 0 && '-ml-4 shadow-[-3px_0_0_var(--color-base-100)]',
          drag?.from === i && 'relative z-20 cursor-grabbing opacity-80',
        ]}
        style:grid-column={2 * i + 2}
        style:translate={drag?.from === i ? `${drag.x - drag.startX}px` : undefined}
        aria-pressed={selected === element.id}
        aria-label={note ? `${name}, ${note}` : name}
        title={name}
        onclick={() => (selected = element.id)}
        onpointerdown={e => grab(e, i)}
        onpointermove={e => dragTo(e.clientX)}
        onpointerup={drop}
        onlostpointercapture={() => (drag = undefined)}
      >
        {#if type === 'gap'}
          <span class="flex h-full flex-col items-center justify-center gap-1 text-sm font-medium">
            <Icon
              class="h-3.5 w-3.5"
              aria-hidden="true"
            />
            {(element.duration ?? 0).toLocaleString('nl-NL')} s
          </span>
        {:else}
          <span class="flex h-full flex-col p-2">
            <span class="flex items-center gap-1.5 text-sm font-medium">
              <Icon
                class={['h-3.5 w-3.5 shrink-0', type !== 'story' && 'hidden @min-[7.5rem]:block']}
                aria-hidden="true"
              />
              {#if type === 'story'}
                <span>
                  <span class="hidden @min-[5.5rem]:inline">Bericht</span>
                  {name.slice(8)}
                </span>
              {:else}
                <span class="truncate">{name}</span>
              {/if}
            </span>
            <span class="truncate text-xs">{note}</span>
            <span class={['wave mt-auto', type === 'sound' && 'wave-music']}></span>
          </span>
        {/if}
      </button>

      {#snippet before()}
        {#if offset}
          <span
            class="rounded-full border border-base-300 bg-base-100 px-1.5 py-0.5 text-xs whitespace-nowrap tabular-nums group-hover:border-base-content"
          >
            {offset < 0 ? '−' : ''}{Math.abs(offset).toLocaleString('nl-NL')} s
          </span>
        {:else}
          <Plus
            class="h-5 w-5 rounded-full bg-base-content p-1 text-base-100 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
            aria-hidden="true"
          />
        {/if}
      {/snippet}
      {@render addButton(
        i,
        `${offsetLabel(offset)} voor ${name}, aanpassen of blok toevoegen`,
        before,
        [
          'group z-10 row-start-2 grid w-10 cursor-pointer place-items-center justify-self-center',
          offset < 0 && 'h-10 self-end',
        ]
      )}
    {/each}

    {#snippet plus()}
      <Plus
        class="h-4 w-4"
        aria-hidden="true"
      />
    {/snippet}
    {@render addButton(
      elements.length,
      'Blok toevoegen',
      plus,
      'row-start-2 ml-3 grid place-items-center rounded-lg border border-dashed border-base-content/30 enabled:cursor-pointer enabled:hover:border-base-content'
    )}
    {#if drag && drag.to !== drag.from}
      <!-- The columns still count the dragged block in its old place. -->
      <span
        class="z-30 row-start-2 w-0.5 justify-self-center bg-base-content"
        style:grid-column={2 * (drag.to < drag.from ? drag.to : drag.to + 1) + 1}
      ></span>
    {/if}

    {#if bed && times.bed}
      {@const { first, last, lead, fade } = times.bed}
      <button
        type="button"
        class={[
          'relative row-start-3 mt-2 min-w-0 cursor-pointer rounded-lg bg-secondary/20 text-left',
          outline(BED),
          lead > 0 && '-ml-7',
          fade > 0 &&
            '-mr-6 rounded-r-none [mask:linear-gradient(to_left,transparent,black_1.5rem)]',
        ]}
        style:grid-column="{2 * first + 2} / {2 * last + 3}"
        aria-pressed={selected === BED}
        onclick={() => (selected = BED)}
      >
        <span class="wave wave-music absolute inset-x-0 top-2 text-secondary opacity-40"></span>
        <span class={['relative flex text-sm font-medium', lead > 0 ? 'pl-12' : 'pl-5']}>
          <span class="flex min-w-0 items-center gap-1.5 rounded bg-base-100/85 px-1.5 py-0.5">
            <Music
              class="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span class="truncate">
              {slotLabel(bed.slot)}{bed.gain ? `, ${bed.gain.toLocaleString('nl-NL')} dB` : ''}
            </span>
          </span>
        </span>
      </button>
      {#each [['left', first, bed.last], ['right', last, bed.first]] as const as [side, at, other] (side)}
        <!-- The panel of the bed has the same choice as two lists. -->
        <span
          class={[
            'z-10 row-start-3 mt-2 grid w-3.5 cursor-ew-resize touch-none place-items-center rounded-md bg-secondary text-secondary-content',
            side === 'left' ? 'justify-self-start' : 'justify-self-end',
            disabled && 'hidden',
          ]}
          style:grid-column={2 * at + 2}
          role="presentation"
          onpointerdown={e => {
            if (e.button) return
            e.currentTarget.setPointerCapture(e.pointerId)
            pull = { side, other, grip: boxes()[at][side] - e.clientX }
          }}
          onpointermove={e => stretchTo(e.clientX)}
          onlostpointercapture={() => (pull = undefined)}
        >
          <GripVertical class="h-3.5 w-3.5" />
        </span>
      {/each}
    {:else}
      <button
        type="button"
        class="row-start-3 mt-2 flex items-center justify-center gap-2 rounded-lg border border-dashed border-base-content/30 text-sm enabled:cursor-pointer enabled:hover:border-base-content"
        style:grid-column="2 / -2"
        {disabled}
        onclick={() => onstretch(elements.map(e => e.id))}
      >
        {@render plus()}
        Muziek eronder
      </button>
    {/if}
  </div>
</div>

<!-- No fade: it would show the next block while closing. -->
<div
  bind:this={menu}
  popover="auto"
  inert={disabled}
  role="dialog"
  aria-label="Tussen de blokken"
  class="dropdown dropdown-center w-86 max-w-[calc(100vw-1rem)] space-y-4 rounded-xl border border-base-300 bg-base-100 p-4 shadow-xl transition-none"
  style:position-try-fallbacks="flip-block"
>
  {#if elements[addAt]}
    <OffsetField
      value={elements[addAt].offset}
      first={addAt === 0}
      onchange={v => (elements[addAt].offset = v)}
    />
  {/if}
  <fieldset>
    <legend class="mb-1 text-sm font-medium">Hier toevoegen</legend>
    <div class="grid grid-cols-2 gap-2">
      {#each Object.entries(LOOKS) as [type, { icon: Icon, label }] (type)}
        <button
          type="button"
          class="btn justify-start btn-sm"
          disabled={!canAdd(type as ElementType)}
          onclick={() => {
            menu.hidePopover()
            onadd(type as ElementType, addAt)
          }}
        >
          <Icon
            class="h-4 w-4"
            aria-hidden="true"
          />
          {label}
        </button>
      {/each}
    </div>
  </fieldset>
</div>

<style>
  /* Pictures of speech and music, not of the audio itself. */
  .wave {
    height: 32px;
    background: currentColor;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='32'%3E%3Cpath d='M2 12.7v6.6M6 12v8M10 6.8v18.3M14 10.4v11.3M18 5.2v21.6M22 6.6v18.8M26 9.9v12.2M30 6.5v19.1M34 11.6v8.9M38 10.3v11.4M42 13.8v4.4M46 14.5v3M50 14.5v3M54 14.5v3M58 14.5v3M62 14.5v3M66 14.5v3M70 14.5v3M74 14.5v3M78 14.3v3.4M82 9.9v12.2M86 12.6v6.7M90 5.2v21.5M94 8.4v15.2M98 9.1v13.9M102 9.1v13.8M106 7.4v17.1M110 3.7v24.6M114 10.5v11.1M118 9.4v13.2M122 11.4v9.3M126 14.4v3.3M130 14.5v3M134 14.5v3M138 14.5v3M142 14.5v3M146 14.5v3M150 14.5v3M154 14.5v3M158 13.8v4.4' stroke='%23000' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E")
      repeat-x;
  }
  .wave-music {
    mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='32'%3E%3Cpath d='M2 9.6v12.8M6 6.2v19.5M10 2.6v26.8M14 4.6v22.7M18 10.4v11.2M22 5.1v21.7M26 3.7v24.6M30 3.9v24.1M34 8.5v15M38 6.3v19.4M42 1.9v28.2M46 7v18.1M50 9.7v12.5M54 4.4v23.2M58 5.2v21.6M62 5.5v21M66 11.2v9.5M70 4.8v22.5M74 2.7v26.5M78 5.1v21.7M82 7.9v16.2M86 6.2v19.6M90 3v26M94 5.1v21.9' stroke='%23000' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E");
  }
</style>
