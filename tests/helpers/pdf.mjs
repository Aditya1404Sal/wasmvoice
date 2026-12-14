const esc = (s) => String(s).replace(/[\\()]/g, "\\$&");

/**
 * A page's text content shaped like pdf.js `getTextContent()`: one item per run, in a sans or a mono font.
 * `rotate` turns a run by 90 degrees, `angle` by any angle; `dir` and `eol` set the item's `dir` and `hasEOL`.
 * @param {{ str: string, x: number, y: number, size?: number, mono?: boolean, width?: number, rotate?: boolean,
 *   angle?: number, dir?: string, eol?: boolean }[]} runs
 * @returns {{ items: object[], styles: Record<string, { fontFamily: string }> }}
 */
export function textContent(runs) {
  const items = runs.map(({ str, x, y, size = 12, mono = false, width, rotate = false, angle = rotate ? 90 : 0, dir = "ltr", eol = false }) => {
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)].map((n) => Math.round(n * 1e6) / 1e6);
    return {
      str,
      dir,
      transform: [size * cos, size * sin, -size * sin, size * cos, x, y],
      width: width ?? str.length * size * (mono ? 0.6 : 0.5),
      height: size,
      fontName: mono ? "f_mono" : "f_sans",
      hasEOL: eol,
    };
  });
  return { items, styles: { f_sans: { fontFamily: "sans-serif" }, f_mono: { fontFamily: "monospace" } } };
}

/** A page's content stream: lines of Helvetica 12 from the top, or runs at their own place (Courier when `mono`). */
function pageStream(page) {
  if (page.every((l) => typeof l === "string")) return `BT /F1 12 Tf 14 TL 50 740 Td ${page.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
  return page.map(({ text, x, y, size = 12, mono = false }) => `BT /${mono ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${esc(text)}) Tj ET`).join("\n");
}

/**
 * Build a minimal PDF 1.4 in memory: Helvetica and Courier text, an optional outline and Info title, a correct xref.
 * A page is its text lines, or its runs `{ text, x, y, size?, mono? }`; `outline` items point to a 0-based page.
 * Text is ASCII (Latin-1). `noText` makes pages with only a drawn rectangle.
 * @param {{ title?: string, pages: (string[] | { text: string, x: number, y: number, size?: number, mono?: boolean }[])[],
 *   outline?: { title: string, page: number }[], noText?: boolean }} o
 * @returns {Uint8Array}
 */
export function makePdf({ title, pages, outline = [], noText = false }) {
  const n = pages.length;
  const pageId = (i) => 6 + 2 * i;
  const outlineRoot = 6 + 2 * n;
  const itemId = (i) => outlineRoot + 1 + i;
  const objects = new Map();
  objects.set(1, `<< /Type /Catalog /Pages 2 0 R${outline.length ? ` /Outlines ${outlineRoot} 0 R` : ""} >>`);
  objects.set(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`);
  objects.set(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.set(4, `<< ${title === undefined ? "" : `/Title (${esc(title)})`} /Author (Test Author) >>`);
  objects.set(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>");
  pages.forEach((page, i) => {
    const body = noText ? "0.5 g 50 50 400 600 re f" : pageStream(page);
    objects.set(pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 5 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`);
    objects.set(pageId(i) + 1, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  if (outline.length) {
    objects.set(outlineRoot, `<< /Type /Outlines /First ${itemId(0)} 0 R /Last ${itemId(outline.length - 1)} 0 R /Count ${outline.length} >>`);
    outline.forEach((o, i) => {
      const links = `${i > 0 ? ` /Prev ${itemId(i - 1)} 0 R` : ""}${i < outline.length - 1 ? ` /Next ${itemId(i + 1)} 0 R` : ""}`;
      objects.set(itemId(i), `<< /Title (${esc(o.title)}) /Parent ${outlineRoot} 0 R${links} /Dest [${pageId(o.page)} 0 R /Fit] >>`);
    });
  }
  const count = Math.max(...objects.keys()) + 1;
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let id = 1; id < count; id++) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}
