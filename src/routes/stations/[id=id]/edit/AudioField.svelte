<script lang="ts">
  import { SLOT_PATTERN } from '#lib/assets/assets.js'
  import { OWNER_LABELS, slotLabel, type AudioRef } from './format'

  interface Props {
    label: string
    value: Partial<AudioRef>
    options: AudioRef[]
    onchange: (value: Partial<AudioRef>) => void
  }

  let { label, value, options, onchange }: Props = $props()

  const key = (ref: Partial<AudioRef>): string => `${ref.scope}/${ref.slot}`
  // Stays set while someone types a name that starts with a listed one.
  let picked = $state(false)
  const typing = $derived(picked || !options.some(o => key(o) === key(value)))

  function pick(choice: string): void {
    const option = options.find(o => key(o) === choice)
    picked = !option
    onchange(option ?? { slot: '' })
  }
</script>

<div class="w-56 max-w-full space-y-2">
  <label class="block space-y-1">
    <span class="text-sm font-medium">{label}</span>
    <select
      class="select w-full select-sm"
      value={typing ? 'other' : key(value)}
      onchange={e => pick(e.currentTarget.value)}
    >
      {#each Object.entries(OWNER_LABELS) as [scope, owner] (scope)}
        <optgroup label="Van de {owner}">
          {#each options.filter(o => o.scope === scope) as option (option.slot)}
            <option value={key(option)}>{slotLabel(option.slot)}</option>
          {/each}
        </optgroup>
      {/each}
      <option value="other">Andere naam…</option>
    </select>
  </label>
  {#if typing}
    <div class="flex gap-2">
      <input
        class="input min-w-0 flex-1 input-sm"
        aria-label="Slot"
        placeholder="Slot"
        required
        pattern={SLOT_PATTERN.source}
        title="Kleine letters, cijfers en _, beginnend met een letter"
        value={value.slot}
        oninput={e => onchange({ slot: e.currentTarget.value })}
      />
      <select
        class="select w-28 shrink-0 select-sm"
        aria-label="Van wie"
        bind:value={() => value.scope, scope => onchange({ scope })}
      >
        {#each Object.entries(OWNER_LABELS) as [scope, owner] (scope)}
          <option value={scope}>{owner}</option>
        {/each}
      </select>
    </div>
  {/if}
</div>
