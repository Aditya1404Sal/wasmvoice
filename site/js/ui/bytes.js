// Sizes as the page shows them: whole binary megabytes (1 MB = 1048576 bytes). The voice pane alone shows decimal
// sizes, the unit of a download (1 MB = 1,000,000 bytes).

/** @param {number} bytes @returns {number} */
export const mb = (bytes) => Math.round(bytes / 1048576);

/** @param {number} bytes @returns {string} "850 MB" */
export const megabytes = (bytes) => `${mb(bytes)} MB`;

/** @param {number} bytes @returns {string} decimal: "313 MB" under 1000 MB, else "1.35 GB" */
export function decimalSize(bytes) {
  const whole = Math.round(bytes / 1e6);
  return whole < 1000 ? `${whole} MB` : `${(bytes / 1e9).toFixed(2)} GB`;
}
