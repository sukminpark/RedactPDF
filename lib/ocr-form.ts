import type { Mat } from '@techstark/opencv-js';
import type { CanvasRect } from './redaction';
import type { FormValue } from './ocr-types';
type Cv = typeof import('@techstark/opencv-js');

/** Find closed table cells from their actual raster borders, independent of template coordinates. */
export function findFormCells(cv: Cv, image: Mat, minimumCells = 3): CanvasRect[][] {
  const gray = new cv.Mat();
  const binary = new cv.Mat();
  const closed = new cv.Mat();
  const hierarchy = new cv.Mat();
  const contours = new cv.MatVector();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const cells: Array<CanvasRect & { slope: number }> = [];
  try {
    cv.cvtColor(image, gray, cv.COLOR_RGBA2GRAY);
    // Otsu adapts to pale photocopies, and the small closing kernel reconnects
    // tiny scan gaps without altering the original image or redaction bounds.
    cv.threshold(gray, binary, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU);
    cv.morphologyEx(binary, closed, cv.MORPH_CLOSE, kernel);
    cv.findContours(
      closed,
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
    kernel.delete();
    contours.delete();
    hierarchy.delete();
    closed.delete();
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
    .map((row) => {
      // RETR_LIST reports both the enclosing label/value box and its inner
      // cells. Treating every contour as a separate cell shifts every label's
      // index, even on an otherwise perfectly legible printed form.
      const encloses = (outer: typeof row[number], cell: typeof row[number]) =>
        outer !== cell &&
        cell.x >= outer.x - 3 &&
        cell.x + cell.width <= outer.x + outer.width + 3 &&
        Math.abs(cell.y - outer.y) < outer.height * 0.18 &&
        Math.abs(cell.y + cell.height - outer.y - outer.height) < outer.height * 0.18 &&
        cell.width < outer.width * 0.8;
      const parents = row.filter((cell) => row.some((other) => encloses(cell, other)));
      const leaves = row.filter((cell) => !parents.includes(cell));
      const completed = [...leaves];
      for (const outer of parents) {
        const children = leaves.filter((cell) => encloses(outer, cell));
        if (children.length !== 1) continue;
        const child = children[0];
        const right = outer.x + outer.width;
        if (child.x - outer.x < outer.width * 0.1 && right - child.x - child.width > outer.height * 0.55) {
          completed.push({
            x: child.x + child.width,
            y: child.y,
            width: right - child.x - child.width,
            height: child.height,
            slope: child.slope,
          });
        }
      }
      return completed.sort((a, b) => a.x - b.x);
    })
    .filter((r) => r.length >= minimumCells);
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

/** A likely printed label/value row, used only to request review on OCR failure. */
export function hasIdentityTableShape(row: CanvasRect[]): boolean {
  if (row.length !== 6 && row.length !== 8) return false;
  return Array.from({ length: 3 }, (_, pair) => {
    const label = row[pair * 2];
    const value = row[pair * 2 + 1];
    return value.x > label.x &&
      value.x - label.x - label.width <= label.height * 0.35 &&
      value.width >= label.width * 0.75;
  }).every(Boolean);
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
  const recognized: Array<{ kind: FormValue['kind']; label: string; index: number }> = [];
  for (let i = 0; i < cells.length - 1; i++) {
    const label = normalized[i] as keyof typeof kinds;
    if (!(label in kinds)) continue;
    recognized.push({ kind: kinds[label], label, index: i });
  }
  const kindsByOrder: FormValue['kind'][] = [
    'class',
    'student-number',
    'student-name',
  ];
  const positionByKind = new Map<FormValue['kind'], number>();
  for (const item of recognized) {
    if (positionByKind.has(item.kind)) return [];
    positionByKind.set(item.kind, item.index);
  }
  if (positionByKind.size < 2) return [];

  // Require a repeated label/value pair structure. If exactly one printed
  // label was missed by OCR, infer its position only between two recognized
  // identity labels in that same closed row; the inferred candidate is still
  // marked as a value-cell review by adaptOcr.
  const offsets = [...positionByKind].map(([kind, index]) =>
    index - kindsByOrder.indexOf(kind) * 2,
  );
  if (!offsets.every((offset) => offset === offsets[0]) || offsets[0] < 0)
    return [];
  const start = offsets[0];
  const fields: FormValue[] = [];
  for (let rank = 0; rank < kindsByOrder.length; rank++) {
    const index = start + rank * 2;
    const kind = kindsByOrder[rank];
    const label = Object.entries(kinds).find(([, value]) => value === kind)?.[0];
    if (!label || index + 1 >= cells.length) return [];
    // A different recognized heading is contrary evidence, not a missing label.
    // Blank OCR can be filled from the row structure; prose such as "내용" cannot.
    if (!positionByKind.has(kind) && normalized[index]) return [];
    const labelCell = cells[index];
    const valueCell = cells[index + 1];
    if (
      valueCell.x - labelCell.x - labelCell.width > labelCell.height * 0.3 ||
      valueCell.x <= labelCell.x ||
      normalized[index + 1] in kinds ||
      normalized[index + 1] === '점수'
    )
      return [];
    fields.push({
      kind,
      label,
      bounds: insetCell(valueCell),
      labelBounds: insetCell(labelCell, true),
      evidence: 'direct',
    });
  }
  return fields;
}

/**
 * Recognize forms whose labels are a header row and whose values are in the
 * closed row immediately below. This covers vertical and three-column forms
 * without relying on document-specific coordinates.
 */
export function identifyVerticalFormValues(
  rows: CanvasRect[][],
  labelsByRow: string[][],
): FormValue[] {
  const kinds = {
    반: 'class',
    번호: 'student-number',
    이름: 'student-name',
    성명: 'student-name',
  } as const;
  const normalize = (value: string) =>
    value.normalize('NFKC').replace(/[\s:：|]/g, '');
  const fields: FormValue[] = [];

  for (let headerIndex = 0; headerIndex < rows.length - 1; headerIndex++) {
    const header = rows[headerIndex];
    const values = rows[headerIndex + 1];
    const headerBottom = Math.max(...header.map((cell) => cell.y + cell.height));
    const valueTop = Math.min(...values.map((cell) => cell.y));
    if (valueTop - headerBottom > Math.max(header[0].height, values[0].height) * 0.35)
      continue;
    const labels = labelsByRow[headerIndex] ?? [];
    const matched = new Set<keyof typeof kinds>();
    const current: FormValue[] = [];

    for (let index = 0; index < header.length; index++) {
      const label = normalize(labels[index] ?? '') as keyof typeof kinds;
      if (!(label in kinds)) continue;
      const cell = header[index];
      const value = values.find((candidate) => {
        const overlap = Math.max(
          0,
          Math.min(cell.x + cell.width, candidate.x + candidate.width) -
            Math.max(cell.x, candidate.x),
        );
        return overlap >= Math.min(cell.width, candidate.width) * 0.55;
      });
      if (!value) continue;
      matched.add(label);
      current.push({
        kind: kinds[label],
        label,
        bounds: insetCell(value),
        labelBounds: insetCell(cell, true),
        evidence: 'direct',
      });
    }

    if (new Set([...matched].map((label) => kinds[label])).size === 3)
      fields.push(...current);
  }

  return fields;
}
