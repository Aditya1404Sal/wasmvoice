/**
 * AAC bit rate for mono speech: 64 kbit/s for 44.1 kHz voices, 48 kbit/s for 24 kHz voices.
 * @param {number} sampleRate
 * @returns {64000 | 48000}
 */
export const aacBitrate = (sampleRate) => (sampleRate >= 32000 ? 64000 : 48000);
