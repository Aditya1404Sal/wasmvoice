# The wasmvoice logo

- `wasmvoice-mark.svg`: the mark. A signal orange block (`#F26A2E`) with a bite out of the top edge, three sound rings from the bite, and one unbroken pulse line that draws `-w-v-`, all in ink (`#1C1917`). A fine signal orange line runs inside the W and the V and stops short of their tops (pulse 4, cut 0.45 in the 64-unit grid).
- `wasmvoice-icon.svg`: the same mark on a block with rounded corners, for app icons.
- `favicon.svg`: the mark with heavier lines and no cut, for 16 and 32 px, where the cut would not show.

With the name, the mark sits left of "wasmvoice" in the site's italic serif.

## Social card

- `social-card.html`: the GitHub social preview (1280 × 640), from the mark, the site's paper and ink colours and its italic serif.
- `social-card.png`: its export. In this folder, run headless Chrome with a throwaway profile: `--headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1280,640 --user-data-dir=<a temp folder> --screenshot=$PWD/social-card.png file://$PWD/social-card.html`.
