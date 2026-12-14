const esc = (s) => String(s).replace(/[\\()]/g, "\\$&");

/**
 * Build a minimal PDF 1.4 in memory: Helvetica text, an optional outline and Info title, a correct xref.
 * `pages` holds the text lines of each page; `outline` items point to a 0-based page. Text is ASCII (Latin-1).
 * `noText` makes pages with only a drawn rectangle.
 * @param {{ title?: string, pages: string[][], outline?: { title: string, page: number }[], noText?: boolean }} o
 * @returns {Uint8Array}
 */
export function makePdf({ title, pages, outline = [], noText = false }) {
  const n = pages.length;
  const pageId = (i) => 5 + 2 * i;
  const outlineRoot = 5 + 2 * n;
  const itemId = (i) => outlineRoot + 1 + i;
  const objects = new Map();
  objects.set(1, `<< /Type /Catalog /Pages 2 0 R${outline.length ? ` /Outlines ${outlineRoot} 0 R` : ""} >>`);
  objects.set(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`);
  objects.set(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.set(4, `<< ${title === undefined ? "" : `/Title (${esc(title)})`} /Author (Test Author) >>`);
  pages.forEach((lines, i) => {
    const body = noText
      ? "0.5 g 50 50 400 600 re f"
      : `BT /F1 12 Tf 14 TL 50 740 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
    objects.set(pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`);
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
