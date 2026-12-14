<script
  lang="ts"
  module
>
  export { fieldMessages }

  export function fieldA11y(id: string, error?: string, hint?: string) {
    return {
      'aria-invalid': error ? true : undefined,
      'aria-describedby':
        [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined,
    }
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    id: string
    label: string
    error?: string
    hint?: string
    children: Snippet
  }

  let { id, label, error, hint, children }: Props = $props()
</script>

<!-- The error and hint that fieldA11y points at. -->
{#snippet fieldMessages(id: string, error?: string, hint?: string)}
  {#if error}
    <p
      id="{id}-error"
      class="fieldset-label text-sm leading-relaxed text-error"
    >
      {error}
    </p>
  {/if}
  {#if hint}
    <p
      id="{id}-hint"
      class="fieldset-label text-sm leading-relaxed text-base-content/70"
    >
      {hint}
    </p>
  {/if}
{/snippet}

<fieldset class="fieldset">
  <label
    class="fieldset-legend text-base font-medium"
    for={id}
  >
    {label}
  </label>
  {@render children()}
  {@render fieldMessages(id, error, hint)}
</fieldset>
