import type { Mat } from '@techstark/opencv-js';
import type { FormMatch, FormTemplate, FormValue } from './ocr-types';

type Cv = typeof import('@techstark/opencv-js');

export interface FormSource {
  pageIndex: number;
  width: number;
  height: number;
  fields: FormValue[];
}

const kinds: FormValue['kind'][] = ['class', 'student-number', 'student-name'];

export function completeForm(fields: FormValue[]): boolean {
  return kinds.every((kind) => fields.some((field) => field.kind === kind && field.labelBounds));
}

export function sameFormLayout(a: FormSource, b: FormSource): boolean {
  if (!completeForm(a.fields) || !completeForm(b.fields)) return false;
  return kinds.every((kind) => {
    const left = a.fields.find((field) => field.kind === kind)!;
    const right = b.fields.find((field) => field.kind === kind)!;
    return (
      Math.abs(left.labelBounds!.x / a.width - right.labelBounds!.x / b.width) < 0.035 &&
      Math.abs(left.labelBounds!.y / a.height - right.labelBounds!.y / b.height) < 0.025 &&
      Math.abs(left.bounds.width / a.width - right.bounds.width / b.width) < 0.025
    );
  });
}

/** Store only printed label pixels, never the adjacent handwritten values. */
export function buildFormTemplate(
  source: FormSource,
  context: Pick<CanvasRenderingContext2D, 'getImageData'>,
): FormTemplate | null {
  if (!completeForm(source.fields)) return null;
  const fields: FormTemplate['fields'] = [];
  for (const kind of kinds) {
    const field = source.fields.find((item) => item.kind === kind)!;
    const box = field.labelBounds!;
    const x = Math.round(box.x);
    const y = Math.round(box.y);
    const width = Math.round(box.width);
    const height = Math.round(box.height);
    if (x < 0 || y < 0 || width < 12 || height < 12 ||
        x + width > source.width || y + height > source.height)
      return null;
    const rgba = context.getImageData(x, y, width, height).data;
    const pattern = new Uint8Array(width * height);
    for (let pixel = 0; pixel < pattern.length; pixel++) {
      const offset = pixel * 4;
      pattern[pixel] = Math.round(
        rgba[offset] * 0.299 + rgba[offset + 1] * 0.587 + rgba[offset + 2] * 0.114,
      );
    }
    fields.push({
      kind,
      label: field.label,
      bounds: field.bounds,
      labelBounds: { x, y, width, height },
      pattern,
    });
  }
  return { width: source.width, height: source.height, fields };
}

/** Register printed labels within one document; value handwriting is ignored. */
export function matchFormTemplate(
  cv: Cv,
  imageData: ImageData,
  template: FormTemplate,
): FormMatch {
  const image = cv.matFromImageData(imageData);
  const gray = new cv.Mat();
  const matches: Array<{ index: number; dx: number; dy: number; score: number }> = [];
  const scaleX = image.cols / template.width;
  const scaleY = image.rows / template.height;
  try {
    if (Math.abs(scaleX - scaleY) > 0.04 || scaleX < 0.7 || scaleX > 1.4)
      return { fields: [], score: 0 };
    cv.cvtColor(image, gray, cv.COLOR_RGBA2GRAY);
    for (let index = 0; index < template.fields.length; index++) {
      const field = template.fields[index];
      const sourceWidth = Math.round(field.labelBounds.width);
      const sourceHeight = Math.round(field.labelBounds.height);
      if (field.pattern.length !== sourceWidth * sourceHeight) continue;
      const source = new cv.Mat(sourceHeight, sourceWidth, cv.CV_8UC1);
      const patch = new cv.Mat();
      const result = new cv.Mat();
      let search: Mat | undefined;
      try {
        source.data.set(field.pattern);
        const width = Math.max(1, Math.round(sourceWidth * scaleX));
        const height = Math.max(1, Math.round(sourceHeight * scaleY));
        cv.resize(source, patch, new cv.Size(width, height), 0, 0, cv.INTER_LINEAR);
        const predictedX = field.labelBounds.x * scaleX;
        const predictedY = field.labelBounds.y * scaleY;
        const marginX = Math.max(25, Math.round(image.cols * 0.05));
        const marginY = Math.max(25, Math.round(image.rows * 0.03));
        const left = Math.max(0, Math.floor(predictedX - marginX));
        const top = Math.max(0, Math.floor(predictedY - marginY));
        const right = Math.min(image.cols, Math.ceil(predictedX + width + marginX));
        const bottom = Math.min(image.rows, Math.ceil(predictedY + height + marginY));
        if (right - left < width || bottom - top < height) continue;
        search = gray.roi(new cv.Rect(left, top, right - left, bottom - top));
        cv.matchTemplate(search, patch, result, cv.TM_CCOEFF_NORMED);
        const peak = (cv.minMaxLoc as unknown as (src: Mat) => { maxVal: number; maxLoc: { x: number; y: number } })(result);
        if (peak.maxVal < 0.75) continue;
        matches.push({
          index,
          dx: left + peak.maxLoc.x - predictedX,
          dy: top + peak.maxLoc.y - predictedY,
          score: peak.maxVal,
        });
      } finally {
        search?.delete();
        result.delete();
        patch.delete();
        source.delete();
      }
    }
    if (matches.length < 2) return { fields: [], score: 0 };
    const sortedX = matches.map((item) => item.dx).sort((a, b) => a - b);
    const sortedY = matches.map((item) => item.dy).sort((a, b) => a - b);
    const medianX = sortedX[Math.floor(sortedX.length / 2)];
    const medianY = sortedY[Math.floor(sortedY.length / 2)];
    const consistent = matches.filter((item) =>
      Math.abs(item.dx - medianX) <= image.cols * 0.01 &&
      Math.abs(item.dy - medianY) <= image.rows * 0.01,
    );
    if (consistent.length < 2) return { fields: [], score: 0 };
    const fields = template.fields.map((field) => {
      const nearest = [...consistent].sort((a, b) =>
        Math.abs(template.fields[a.index].labelBounds.x - field.labelBounds.x) -
        Math.abs(template.fields[b.index].labelBounds.x - field.labelBounds.x),
      )[0];
      // A transferred rectangle stays inside the printed table border.
      const margin = 4;
      const bounds = {
        x: field.bounds.x * scaleX + nearest.dx + margin,
        y: field.bounds.y * scaleY + nearest.dy + margin,
        width: field.bounds.width * scaleX - margin * 2,
        height: field.bounds.height * scaleY - margin * 2,
      };
      if (
        bounds.x < 0 || bounds.y < 0 ||
        bounds.x + bounds.width > image.cols ||
        bounds.y + bounds.height > image.rows ||
        bounds.width <= 0 || bounds.height <= 0
      ) return null;
      return {
        kind: field.kind,
        label: field.label,
        bounds,
        evidence: 'repeated-template' as const,
      };
    });
    if (!fields.every((field) => field !== null)) return { fields: [], score: 0 };
    // Printed right borders must agree with the transferred value columns.
    // This rejects another form whose labels happen to sit at similar x/y
    // positions but whose value cells have different widths. One broken border
    // is tolerated on a photocopy.
    const borderCount = fields.filter((field) => {
      if (!field) return false;
      const edgeX = Math.round(field.bounds.x + field.bounds.width + 6);
      const left = Math.max(0, edgeX - 9);
      const right = Math.min(gray.cols - 1, edgeX + 9);
      const top = Math.max(0, Math.ceil(field.bounds.y + 8));
      const bottom = Math.min(gray.rows, Math.floor(field.bounds.y + field.bounds.height - 8));
      let rows = 0;
      let darkRows = 0;
      for (let y = top; y < bottom; y += 2) {
        rows++;
        for (let x = left; x <= right; x++)
          if (gray.ucharPtr(y, x)[0] < 180) {
            darkRows++;
            break;
          }
      }
      return rows > 0 && darkRows / rows >= 0.55;
    }).length;
    return borderCount >= 2
      ? {
          fields: fields as FormValue[],
          score: consistent.reduce((sum, item) => sum + item.score, 0) / consistent.length,
        }
      : { fields: [], score: 0 };
  } finally {
    gray.delete();
    image.delete();
  }
}
