<script lang="ts">
  import SecondsInput from './SecondsInput.svelte'
  import Segments from './Segments.svelte'

  interface Props {
    /** Seconds after the preceding block; negative overlaps it. */
    value: number | undefined
    /** The first block has nothing to overlap. */
    first: boolean
    onchange: (value: number | undefined) => void
  }

  let { value = 0, first, onchange }: Props = $props()

  type Mode = 'overlap' | 'direct' | 'pause'
  // Keeps the field open while someone types a value that starts with 0.
  let picked = $state<Mode>()
  const mode = $derived(
    picked ?? (value > 0 ? 'pause' : value < 0 && !first ? 'overlap' : 'direct')
  )

  function pick(next: Mode): void {
    picked = next
    onchange({ overlap: -0.5, direct: undefined, pause: 1 }[next])
  }
</script>

<Segments
  legend={first ? 'Begin van het bulletin' : 'Na het vorige blok'}
  options={first
    ? { direct: 'Direct', pause: 'Eerst stil' }
    : { overlap: 'Overlap', direct: 'Direct', pause: 'Pauze' }}
  value={mode}
  onpick={pick}
>
  {#if mode !== 'direct'}
    <SecondsInput
      label={mode === 'pause' ? 'Seconden pauze' : 'Seconden overlap'}
      value={Math.abs(value) || undefined}
      onchange={(v = 0) => {
        picked = mode
        onchange((mode === 'pause' ? Math.abs(v) : -Math.abs(v)) || undefined)
      }}
    />
  {/if}
</Segments>
