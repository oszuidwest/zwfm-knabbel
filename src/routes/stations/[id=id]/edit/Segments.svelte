<script
  lang="ts"
  generics="T extends string"
>
  import type { Snippet } from 'svelte'

  interface Props {
    legend: string
    options: Partial<Record<T, string>>
    value: T
    onpick: (value: T) => void
    /** A field that belongs to the picked option. */
    children?: Snippet
  }

  let { legend, options, value, onpick, children }: Props = $props()
  const name = $props.id()
</script>

<fieldset>
  <legend class="mb-1 text-sm font-medium">{legend}</legend>
  <div class="flex flex-wrap items-center gap-2">
    <div class="tabs-box tabs shrink-0 tabs-sm">
      {#each Object.entries(options) as [key, text] (key)}
        <input
          type="radio"
          {name}
          class="tab"
          aria-label={text as string}
          checked={key === value}
          onchange={() => onpick(key as T)}
        />
      {/each}
    </div>
    {@render children?.()}
  </div>
</fieldset>
