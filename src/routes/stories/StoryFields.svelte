<script lang="ts">
  import type { StoryFormData } from '#lib/schemas/story.js'
  import { statusOptions } from '#lib/utils/labels.js'
  import {
    BreakingToggle,
    TextInput,
    TextareaInput,
    FormField,
    fieldA11y,
    WeekdayCheckboxGroup,
  } from '#lib/components/ui/index.js'

  interface Props {
    form: StoryFormData
    errors: Record<string, string>
    disabled: boolean
  }

  let { form = $bindable(), errors, disabled }: Props = $props()
</script>

<TextInput
  id="title"
  label="Titel"
  bind:value={form.title}
  error={errors.title}
  placeholder="Titel van het bericht"
  {disabled}
/>

<TextareaInput
  id="text"
  label="Tekst"
  bind:value={form.text}
  error={errors.text}
  placeholder="De tekst die wordt voorgelezen"
  rows={8}
  {disabled}
/>

<div class="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1fr]">
  <div class="md:col-span-2 xl:col-span-1">
    <FormField
      id="status"
      label="Status"
      error={errors.status}
    >
      <div class="join w-full">
        <select
          id="status"
          {...fieldA11y('status', errors.status)}
          class={['select join-item flex-1', errors.status && 'select-error']}
          bind:value={form.status}
          {disabled}
        >
          {#each statusOptions as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
        <BreakingToggle
          bind:checked={form.is_breaking}
          {disabled}
        />
      </div>
    </FormField>
  </div>

  <TextInput
    id="start_date"
    label="Startdatum"
    type="date"
    bind:value={form.start_date}
    error={errors.start_date}
    {disabled}
  />

  <TextInput
    id="end_date"
    label="Einddatum"
    type="date"
    bind:value={form.end_date}
    error={errors.end_date}
    {disabled}
  />
</div>

<WeekdayCheckboxGroup
  bind:value={form.weekdays}
  {disabled}
/>
