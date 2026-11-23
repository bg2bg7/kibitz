/**
 * Dependency-free two-up chess notation scoresheet PDF.
 *
 * One US Letter page carries two stacked blank scoresheets (top and bottom halves)
 * separated by a dashed cut line, so a single sheet of paper yields two scoresheets.
 * The PDF is emitted as uncompressed PDF 1.4 with explicit xref byte offsets.
 */

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 36;
const RIGHT_EDGE = 576;
const MOVE_COLUMN_X = 72;
const WHITE_COLUMN_X = 324;
const MOVE_ROW_HEIGHT = 8.2;
const MOVE_ROW_COUNT = 30;
const SHEET_OFFSET = 396;
const CUT_LINE_Y = 396;

const FONT_REGULAR = "F1";
const FONT_BOLD = "F2";

function formatNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Escapes a string for a PDF literal string and replaces non-ASCII with `?`. */
function escapePdfText(value: string): string {
  let out = "";
  for (const char of value) {
    if (char === "\\") {
      out += "\\\\";
    } else if (char === "(") {
      out += "\\(";
    } else if (char === ")") {
      out += "\\)";
    } else if (char.charCodeAt(0) > 126 || char.charCodeAt(0) < 32) {
      out += "?";
    } else {
      out += char;
    }
  }
  return out;
}

/** Converts an ASCII string to bytes without relying on DOM/Node text encoders. */
function asciiToBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) {
    bytes[i] = value.charCodeAt(i) & 0x7f;
  }
  return bytes;
}

class ContentStream {
  private readonly ops: string[] = [];

  text(font: typeof FONT_REGULAR | typeof FONT_BOLD, size: number, x: number, y: number, value: string) {
    this.ops.push(
      `BT /${font} ${formatNumber(size)} Tf ${formatNumber(x)} ${formatNumber(y)} Td (${escapePdfText(value)}) Tj ET`,
    );
  }

  line(x1: number, y1: number, x2: number, y2: number) {
    this.ops.push(
      `${formatNumber(x1)} ${formatNumber(y1)} m ${formatNumber(x2)} ${formatNumber(y2)} l S`,
    );
  }

  stroke(width: number) {
    this.ops.push(`${formatNumber(width)} w`);
  }

  dashed(width: number) {
    this.ops.push(`[3 3] 0 d ${formatNumber(width)} w`);
  }

  solid(width: number) {
    this.ops.push(`[] 0 d ${formatNumber(width)} w`);
  }

  build(): string {
    return `${this.ops.join("\n")}\n`;
  }
}

function drawSheet(stream: ContentStream, titleY: number, sheetNumber: 1 | 2): void {
  stream.text(FONT_BOLD, 14, MARGIN, titleY, "KIBITZ SCORE SHEET");
  stream.text(FONT_REGULAR, 9, MARGIN, titleY - 13, `Sheet ${sheetNumber} of 2`);

  const fields: ReadonlyArray<readonly [string, string | null]> = [
    ["Event:", ""],
    ["Date:", ""],
    ["White:", ""],
    ["Black:", ""],
    ["Result:", null],
  ];

  fields.forEach(([label, lineValue], index) => {
    const y = titleY - 23 - index * 15;
    stream.text(FONT_REGULAR, 9, MARGIN, y, label);
    if (lineValue === null) {
      stream.text(FONT_REGULAR, 9, 100, y, "1-0   0-1   1/2-1/2");
    } else {
      stream.line(100, y - 2, RIGHT_EDGE, y - 2);
    }
  });

  const headerY = titleY - 100;
  stream.text(FONT_REGULAR, 9, MARGIN + 4, headerY, "Move");
  stream.text(FONT_REGULAR, 9, MOVE_COLUMN_X + 4, headerY, "White");
  stream.text(FONT_REGULAR, 9, WHITE_COLUMN_X + 4, headerY, "Black");

  const gridTop = titleY - 104;
  const gridBottom = gridTop - MOVE_ROW_COUNT * MOVE_ROW_HEIGHT;

  stream.stroke(0.5);
  for (const x of [MARGIN, MOVE_COLUMN_X, WHITE_COLUMN_X, RIGHT_EDGE]) {
    stream.line(x, gridBottom, x, gridTop);
  }
  for (let row = 0; row <= MOVE_ROW_COUNT; row += 1) {
    const y = gridTop - row * MOVE_ROW_HEIGHT;
    stream.line(MARGIN, y, RIGHT_EDGE, y);
  }
}

function buildContentStream(): string {
  const stream = new ContentStream();

  drawSheet(stream, 756, 1);
  drawSheet(stream, 756 - SHEET_OFFSET, 2);

  stream.dashed(0.75);
  stream.line(MARGIN, CUT_LINE_Y, RIGHT_EDGE, CUT_LINE_Y);
  stream.solid(0.75);
  stream.text(FONT_REGULAR, 7, MARGIN, CUT_LINE_Y - 8, "cut here");

  return stream.build();
}

/**
 * Builds a one-page PDF containing two blank chess notation scoresheets
 * stacked on a single US Letter sheet.
 */
export function buildTwoUpScoresheetPdf(): Uint8Array {
  const content = buildContentStream();
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      "/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return asciiToBytes(pdf);
}
