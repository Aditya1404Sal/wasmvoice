// Roman numerals for the chapter numbers of the Contents and the player.

const NUMERALS = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

/** @param {number} n @returns {string} "XIV" for 14; a number outside 1 to 3999 or not whole stays as digits */
export function roman(n) {
  if (!Number.isInteger(n) || n < 1 || n >= 4000) return String(n);
  let out = "";
  let rest = n;
  for (const [value, letters] of NUMERALS) {
    for (; rest >= value; rest -= value) out += letters;
  }
  return out;
}
