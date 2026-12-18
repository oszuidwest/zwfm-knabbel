<script lang="ts">
  import { toDbfs } from '#lib/audio/recorder.js'
  import { MeterBallistics, meterPercent } from '#lib/audio/meter.js'

  interface Props {
    /** Peak level of the latest batch, 0..1. */
    level: number
    /** Whether the input reached full scale a moment ago; set by the meter. */
    clipping?: boolean
    compact?: boolean
  }

  let { level, clipping = $bindable(false), compact = false }: Props = $props()

  // The same ballistics as the meter on the story form, so a level reads the same.
  const ballistics = new MeterBallistics()
  let bar = $state(-60)
  let peak = $state(-60)

  $effect(() => {
    const now = performance.now()
    ballistics.update(toDbfs(level), now)
    bar = ballistics.bar
    peak = ballistics.peak
    clipping = ballistics.clipping(now)
  })
</script>

<div
  class={['relative w-full overflow-hidden rounded-full bg-white/10', compact ? 'h-1.5' : 'h-2.5']}
  role="meter"
  aria-label="Opnameniveau in dBFS"
  aria-valuemin={-60}
  aria-valuemax={0}
  aria-valuenow={Math.round(bar)}
>
  <div
    class="absolute inset-0 bg-[linear-gradient(to_right,var(--color-success)_80%,var(--color-warning)_80%_90%,var(--color-error)_90%)]"
    style="clip-path: inset(0 {100 - meterPercent(bar)}% 0 0)"
  ></div>
  {#if peak > -59}
    <div
      class={['absolute inset-y-0 w-0.5 -translate-x-full', clipping ? 'bg-error' : 'bg-white/80']}
      style="left: {meterPercent(peak)}%"
    ></div>
  {/if}
</div>
