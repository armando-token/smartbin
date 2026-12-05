/**
 * Deterministic pure-TS %PDF-1.4 generator for VeriWaste OS synthetic invoice & contract fixtures.
 * Produces valid PDFs across 4 invoice formats + multi-page contract PDFs parsed cleanly by @veriwaste/adapters `extractPdfSegments`:
 *  - format_a: Standard single-column native PDF (`Td` + `Tj`, Helvetica)
 *  - format_b: Alternate-typography native PDF (`Tm` + `TJ` kerning arrays, Courier)
 *  - format_c_scanned: Simulated image-only / scanned PDF (XObject Image + `Do`, empty text layer for OCR fallback)
 *  - format_d: Ledger-statement native PDF (`Td` + `TL` + `'` line-advance operators, Times-Roman)
 */

export type SyntheticPdfFormat = 'format_a' | 'format_b' | 'format_c_scanned' | 'format_d';

function escapePdfString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdfFromStreams(params: {
  readonly contentStreams: readonly string[];
  readonly includeImageXObject?: boolean;
  readonly fontName?: string;
}): Buffer {
  const objects: string[] = [];
  const offsets: number[] = [];

  // 1: Catalog, 2: Pages, 3: Page, 4: Font (or Image), ...
  const pageCount = 1;
  const fontObjId = 4;
  const imgObjId = params.includeImageXObject ? 5 : null;
  const firstContentObjId = params.includeImageXObject ? 6 : 5;

  const contentIds = params.contentStreams.map((_, idx) => firstContentObjId + idx);
  const contentsEntry =
    contentIds.length === 1
      ? `/Contents ${contentIds[0]} 0 R`
      : `/Contents [${contentIds.map((id) => `${id} 0 R`).join(' ')}]`;

  const resourcesParts = [`/Font << /F1 ${fontObjId} 0 R >>`];
  if (imgObjId !== null) {
    resourcesParts.push(`/XObject << /Im1 ${imgObjId} 0 R >>`);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count ${pageCount} >>\nendobj\n`);
  objects.push(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resourcesParts.join(' ')} >> ${contentsEntry} >>\nendobj\n`
  );
  objects.push(
    `${fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /${params.fontName ?? 'Helvetica'} >>\nendobj\n`
  );

  if (imgObjId !== null) {
    // Minimal 1x1 grayscale raster image stream
    const rawPixel = Buffer.from([0x80]);
    objects.push(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${rawPixel.length} >>\nstream\n${rawPixel.toString('latin1')}\nendstream\nendobj\n`
    );
  }

  params.contentStreams.forEach((streamText, idx) => {
    const objId = firstContentObjId + idx;
    const len = Buffer.byteLength(streamText, 'latin1');
    objects.push(
      `${objId} 0 obj\n<< /Length ${len} >>\nstream\n${streamText}\nendstream\nendobj\n`
    );
  });

  let pdf = '%PDF-1.4\n';
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

export function generateSyntheticInvoicePdf(params: {
  readonly format: SyntheticPdfFormat;
  readonly lines: readonly string[];
}): Buffer {
  if (params.format === 'format_c_scanned') {
    // Scanned image-only PDF: draws /Im1 XObject with NO text operators, triggering OCR fallback
    const stream = 'q 612 0 0 792 0 0 cm /Im1 Do Q';
    return buildPdfFromStreams({
      contentStreams: [stream],
      includeImageXObject: true,
      fontName: 'Courier',
    });
  }

  if (params.format === 'format_b') {
    // Alternate typography: Courier font, Tm matrix positioning, TJ kerning arrays
    const ops = params.lines.map((line, idx) => {
      const y = 740 - idx * 16;
      const words = line.split(' ');
      if (words.length >= 3) {
        const mid = Math.floor(words.length / 2);
        const left = escapePdfString(words.slice(0, mid).join(' '));
        const right = escapePdfString(words.slice(mid).join(' '));
        return `BT /F1 10 Tf 1 0 0 1 54 ${y} Tm [(${left}) -150 (${right})] TJ ET`;
      }
      return `BT /F1 10 Tf 1 0 0 1 54 ${y} Tm (${escapePdfString(line)}) Tj ET`;
    });
    return buildPdfFromStreams({
      contentStreams: [ops.join('\n')],
      fontName: 'Courier',
    });
  }

  if (params.format === 'format_d') {
    // 4th distinct native layout: Times-Roman ledger statement using TL + `'` line-advance operator
    const ops: string[] = ['BT', '/F1 10.5 Tf', '48 756 Td', '15 TL'];
    params.lines.forEach((line, idx) => {
      if (idx === 0) {
        ops.push(`(${escapePdfString(line)}) Tj`);
      } else {
        ops.push(`(${escapePdfString(line)}) '`);
      }
    });
    ops.push('ET');
    return buildPdfFromStreams({
      contentStreams: [ops.join('\n')],
      fontName: 'Times-Roman',
    });
  }

  // format_a: Standard Helvetica single-column native PDF
  const ops = params.lines.map((line, idx) => {
    const y = 740 - idx * 16;
    return `BT /F1 11 Tf 72 ${y} Td (${escapePdfString(line)}) Tj ET`;
  });
  return buildPdfFromStreams({
    contentStreams: [ops.join('\n')],
    fontName: 'Helvetica',
  });
}

export function generateSyntheticMultiPagePdf(params: {
  readonly pages: readonly (readonly string[])[];
  readonly fontName?: 'Helvetica' | 'Courier' | 'Times-Roman';
}): Buffer {
  if (params.pages.length === 0) {
    throw new Error('generateSyntheticMultiPagePdf requires at least 1 page');
  }
  const pageCount = params.pages.length;
  const firstPageObjId = 3;
  const fontObjId = firstPageObjId + pageCount;
  const firstContentObjId = fontObjId + 1;

  const kidsRef = Array.from({ length: pageCount }, (_, i) => `${firstPageObjId + i} 0 R`).join(' ');
  const objects: string[] = [];
  const offsets: number[] = [];

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kidsRef}] /Count ${pageCount} >>\nendobj\n`);

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjId = firstPageObjId + i;
    const contentObjId = firstContentObjId + i;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
  }

  objects.push(
    `${fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /${params.fontName ?? 'Helvetica'} >>\nendobj\n`
  );

  params.pages.forEach((lines, i) => {
    const contentObjId = firstContentObjId + i;
    const ops = lines.map((line, idx) => {
      const y = 740 - idx * 16;
      return `BT /F1 11 Tf 54 ${y} Td (${escapePdfString(line)}) Tj ET`;
    });
    const streamText = ops.join('\n');
    const len = Buffer.byteLength(streamText, 'latin1');
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${len} >>\nstream\n${streamText}\nendstream\nendobj\n`
    );
  });

  let pdf = '%PDF-1.4\n';
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}
