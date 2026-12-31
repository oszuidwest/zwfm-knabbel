<script lang="ts">
  interface Props {
    label: string
    value: number | null | undefined
    placeholder?: string
    onchange: (value: number | undefined) => void
  }

  let { label, value, placeholder, onchange }: Props = $props()
</script>

<label class="input w-24 shrink-0 input-sm">
  <input
    type="number"
    min="0"
    max="3600"
    step="any"
    aria-label={label}
    {placeholder}
    {value}
    oninput={({ currentTarget: { validity, valueAsNumber } }) => {
      // Safari reports a half-typed "0." as no value; writing that back would drop it.
      if (!validity.badInput) onchange(Number.isNaN(valueAsNumber) ? undefined : valueAsNumber)
    }}
  />
  <span class="text-base-content/70">s</span>
</label>
