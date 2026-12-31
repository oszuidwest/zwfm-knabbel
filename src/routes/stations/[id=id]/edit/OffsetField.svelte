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

  let { value, first, onchange }: Props = $props()

  type Mode = 'overlap' | 'direct' | 'pause'
  // Keeps the field open while someone empties it or types a value that starts with 0.
  let typing = $state<Mode>()
  const mode = $derived(
    !value ? (typing ?? 'direct') : value > 0 ? 'pause' : first ? 'direct' : 'overlap'
  )
</script>

<Segments
  legend={first ? 'Begin van het bulletin' : 'Na het vorige blok'}
  options={first
    ? { direct: 'Direct', pause: 'Eerst stil' }
    : { overlap: 'Overlap', direct: 'Direct', pause: 'Pauze' }}
  value={mode}
  onpick={next => onchange({ overlap: -0.5, direct: undefined, pause: 1 }[next])}
>
  {#if mode !== 'direct'}
    <SecondsInput
      label={mode === 'pause' ? 'Seconden pauze' : 'Seconden overlap'}
      value={value && Math.abs(value)}
      onblur={() => (typing = undefined)}
      onchange={v => {
        typing = mode
        onchange(v && (mode === 'pause' ? Math.abs(v) : -Math.abs(v)))
      }}
    />
  {/if}
</Segments>
