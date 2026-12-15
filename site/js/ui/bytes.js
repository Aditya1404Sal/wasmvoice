// Sizes as the page shows them: decimal, the unit of a download (1 MB = 1,000,000 bytes).

/** @param {number} bytes @returns {string} "313 MB" under 1000 MB, else "1.35 GB" */
export function decimalSize(bytes) {
  const whole = Math.round(bytes / 1e6);
  return whole < 1000 ? `${whole} MB` : `${(bytes / 1e9).toFixed(2)} GB`;
}
