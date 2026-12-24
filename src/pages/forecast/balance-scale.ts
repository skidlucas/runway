/**
 * Three to five round amounts around the values, the axis running from the first to the last. The
 * axis need not start at zero, as its labels say where it does; it includes zero when overdrawn.
 */
export const balanceScale = (values: ReadonlyArray<number>) => {
  const low = Math.min(...values)
  const high = Math.max(...values, low < 0 ? 0 : low)
  // A balance that hardly moves would otherwise fill the chart with its cents.
  const range = Math.max(high - low, Math.abs(high) * 0.1, 10_00)
  const magnitude = 10 ** Math.floor(Math.log10(range / 3))
  // The room added to reach that height goes above and below, down to zero at most.
  const added = low - (range - (high - low)) / 2
  const from = low < 0 ? added : Math.max(0, added)
  const step = [1, 2, 2.5, 5, 10].map((n) => n * magnitude).find((n) => range / n <= 3.5) ?? magnitude * 10
  const first = Math.floor(from / step)
  const last = Math.max(Math.ceil(Math.max(high, from + range) / step), first + 2)
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step)
  return { min: first * step, max: last * step, ticks }
}

/** The slots kept so no two labels touch, `gap` apart, the first ones given served first. `wide` needs more room around it. */
export const spread = (slots: ReadonlyArray<number>, gap: number, wide?: { readonly slot: number; readonly gap: number }) => {
  const kept: Array<number> = []
  for (const slot of slots) {
    const needed = (other: number) => (wide && (slot === wide.slot || other === wide.slot) ? wide.gap : gap)
    if (kept.every((other) => Math.abs(other - slot) >= needed(other))) kept.push(slot)
  }
  return kept
}
