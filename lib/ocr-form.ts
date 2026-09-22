import type { Mat } from '@techstark/opencv-js';
import type { CanvasRect } from './redaction';
import type { FormValue } from './ocr-types';
type Cv = typeof import('@techstark/opencv-js');

/** Find closed table cells from their actual raster borders, independent of template coordinates. */
export function findFormCells(cv: Cv, image: Mat): CanvasRect[][] {
  const gray = new cv.Mat();
  const binary = new cv.Mat();
  const hierarchy = new cv.Mat();
  const contours = new cv.MatVector();
  const cells: Array<CanvasRect & { slope: number }> = [];
  try {
    cv.cvtColor(image, gray, cv.COLOR_RGBA2GRAY);
    cv.threshold(gray, binary, 180, 255, cv.THRESH_BINARY_INV);
    cv.findContours(
      binary,
      contours,
      hierarchy,
      cv.RETR_LIST,
      cv.CHAIN_APPROX_SIMPLE,
    );
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      const polygon = new cv.Mat();
      try {
        const r = cv.boundingRect(contour);
        if (
          r.width < image.cols * 0.025 ||
          r.width > image.cols * 0.3 ||
          r.height < image.rows * 0.012 ||
          r.height > image.rows * 0.065
        )
          continue;
        cv.approxPolyDP(
          contour,
          polygon,
          cv.arcLength(contour, true) * 0.025,
          true,
        );
        if (
          polygon.rows !== 4 ||
          Math.abs(cv.contourArea(contour)) / (r.width * r.height) < 0.8
        )
          continue;
        const corners = Array.from({ length: 4 }, (_, k) => [
          polygon.data32S[k * 2],
          polygon.data32S[k * 2 + 1],
        ]);
        const horizontal = corners
          .map((p, k) => {
            const next = corners[(k + 1) % 4];
            return { dx: next[0] - p[0], dy: next[1] - p[1] };
          })
          .filter((edge) => Math.abs(edge.dx) > Math.abs(edge.dy) * 8);
        if (horizontal.length !== 2) continue;
        const slope =
          horizontal.reduce((sum, edge) => sum + edge.dy / edge.dx, 0) / 2;
        // Keep an axis-aligned interior inside tilted top/bottom borders. The
        // reviewed rectangle must never erase a sloping printed table edge.
        const verticalMargin = Math.ceil(Math.abs(slope) * r.width);
        if (
          !cells.some(
            (c) =>
              Math.abs(c.x - r.x) < 8 &&
              Math.abs(c.y - r.y) < 8 &&
              Math.abs(c.width - r.width) < 12,
          )
        )
          cells.push({
            x: r.x,
            y: r.y + verticalMargin,
            width: r.width,
            height: r.height - 2 * verticalMargin,
            slope,
          });
      } finally {
        polygon.delete();
        contour.delete();
      }
    }
  } finally {
    contours.delete();
    hierarchy.delete();
    binary.delete();
    gray.delete();
  }
  const rows: Array<Array<CanvasRect & { slope: number }>> = [];
  for (const cell of cells.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find(
      (items) =>
        Math.abs(
          items[0].y +
            items[0].height / 2 +
            items[0].slope *
              (cell.x + cell.width / 2 - items[0].x - items[0].width / 2) -
            cell.y -
            cell.height / 2,
        ) <
        Math.min(items[0].height, cell.height) * 0.3,
    );
    if (row) row.push(cell);
    else rows.push([cell]);
  }
  return rows
    .filter((r) => r.length >= 6)
    .map((r) => r.sort((a, b) => a.x - b.x));
}

export function insetCell(
  cell: CanvasRect,
  forRecognition = false,
): CanvasRect {
  // The contour already follows the inside of the printed border. A broad OCR
  // margin helps recognition, but must not leave handwriting tips in the export.
  const inset = forRecognition ? Math.max(4, Math.ceil(cell.height * 0.09)) : 2;
  return {
    x: cell.x + inset,
    y: cell.y + inset,
    width: cell.width - 2 * inset,
    height: cell.height - 2 * inset,
  };
}

export function identifyFormValues(
  cells: CanvasRect[],
  labels: string[],
): FormValue[] {
  const kinds = {
    반: 'class',
    번호: 'student-number',
    이름: 'student-name',
    성명: 'student-name',
  } as const;
  const normalized = labels.map((v) =>
    v.normalize('NFKC').replace(/[\s:：|]/g, ''),
  );
  const fields: FormValue[] = [];
  for (let i = 0; i < cells.length - 1; i++) {
    const label = normalized[i] as keyof typeof kinds;
    if (!(label in kinds)) continue;
    const a = cells[i];
    const b = cells[i + 1];
    if (
      b.x - a.x - a.width > a.height * 0.3 ||
      b.x <= a.x ||
      normalized[i + 1] in kinds ||
      normalized[i + 1] === '점수'
    )
      continue;
    fields.push({ kind: kinds[label], label, bounds: insetCell(b) });
  }
  // All three identity labels must be evidenced on the same closed-cell row.
  return new Set(fields.map((f) => f.kind)).size === 3 ? fields : [];
}
