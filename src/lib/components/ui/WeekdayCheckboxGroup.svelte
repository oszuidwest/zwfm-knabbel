<script lang="ts">
  import { weekdayLabels } from '#lib/utils/labels.js'
  import type { Weekdays } from '#lib/types/index.js'

  interface Props {
    value: Weekdays
    label?: string
    disabled?: boolean
  }

  let { value = $bindable(), label = 'Dagen', disabled = false }: Props = $props()
</script>

<fieldset class="fieldset">
  <legend class="fieldset-legend">{label}</legend>
  <div class="flex flex-wrap gap-x-5 gap-y-2">
    {#each Object.entries(weekdayLabels) as [key, dayLabel] (key)}
      <label class="fieldset-label cursor-pointer gap-1.5 text-base-content">
        <input
          type="checkbox"
          bind:checked={value[key as keyof Weekdays]}
          class="checkbox checkbox-sm checkbox-primary"
          {disabled}
        />
        <span>{dayLabel}</span>
      </label>
    {/each}
  </div>
</fieldset>
