// Sizes as the page shows them: whole binary megabytes (1 MB = 1048576 bytes).

/** @param {number} bytes @returns {number} */
export const mb = (bytes) => Math.round(bytes / 1048576);

/** @param {number} bytes @returns {string} "850 MB" */
export const megabytes = (bytes) => `${mb(bytes)} MB`;
