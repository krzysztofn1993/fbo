/** Basis points as a Polish percentage with two decimals, e.g. 8571 → "85,71%", −250 → "-2,50%". */
export function formatBps(bps: number): string {
  const sign = bps < 0 ? "-" : "";
  const size = Math.abs(bps);
  return `${sign}${Math.floor(size / 100)},${String(size % 100).padStart(2, "0")}%`;
}
