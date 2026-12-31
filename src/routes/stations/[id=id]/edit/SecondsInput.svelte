<script lang="ts">
  interface Props {
    label: string
    value: number | null | undefined
    placeholder?: string
    onblur?: () => void
    onchange: (value: number | undefined) => void
  }

  let { label, value, placeholder, onblur, onchange }: Props = $props()
</script>

<label class="input w-24 shrink-0 input-sm">
  <input
    type="number"
    min="0"
    max="3600"
    step="any"
    aria-label={label}
    {placeholder}
    {onblur}
    bind:value={() => value ?? null, v => onchange(v ?? undefined)}
  />
  <span class="text-base-content/70">s</span>
</label>
