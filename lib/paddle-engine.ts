import cvModule from '@techstark/opencv-js';
import type { Mat } from '@techstark/opencv-js';
import { createDetModel, type DetModel } from '../vendor/paddleocr/models/det';
import { createRecModel, type RecModel } from '../vendor/paddleocr/models/rec';
import {
  getMiniBoxFromPoints,
  type Point2D,
} from '../vendor/paddleocr/models/common';
import { initOrtRuntime } from '../vendor/paddleocr/runtime/ort';
import { loadModelAsset } from '../vendor/paddleocr/resources/model-asset';
import { alignRecognition } from './ocr-geometry';
import {
  findFormCells,
  hasIdentityTableShape,
  identifyFormValues,
  identifyVerticalFormValues,
  insetCell,
} from './ocr-form';
import type { FormMatch, FormTemplate, OcrPageResult } from './ocr-types';
import { matchFormTemplate } from './repeated-form';
import {
  quadBounds,
  rectQuad,
  transformQuad,
  type AffineMatrix,
} from './pdf-geometry';
type Cv = typeof import('@techstark/opencv-js');

export class PaddleEngine {
  private cv!: Cv;
  private det!: DetModel;
  private rec!: RecModel;

  async initializeCv(): Promise<void> {
    if (this.cv) return;
    // Emscripten exposes a self-resolving thenable: awaiting it directly loops forever.
    const cv = cvModule as Cv & { onRuntimeInitialized?: () => void };
    if (!cv.Mat)
      await new Promise<void>((resolve) => {
        cv.onRuntimeInitialized = resolve;
      });
    this.cv = cv;
  }

  async initialize(assetBase: string): Promise<void> {
    await this.initializeCv();
    const runtime = await initOrtRuntime({
      backend: 'wasm',
      wasmPaths: assetBase,
      numThreads: 1,
      proxy: false,
    });
    const [det, rec] = await Promise.all(
      ['PP-OCRv5_mobile_det', 'korean_PP-OCRv5_mobile_rec'].map((name) =>
        loadModelAsset({ url: `${assetBase}${name}.tar` }),
      ),
    );
    this.det = await createDetModel({
      ...runtime,
      modelBytes: det.modelBytes,
      configText: det.configText,
      batchSize: 1,
    });
    this.rec = await createRecModel({
      ...runtime,
      modelBytes: rec.modelBytes,
      configText: rec.configText,
      batchSize: 4,
    });
  }

  private crop(
    image: Mat,
    points: Point2D[],
  ): { mat: Mat; inverse: Float64Array } {
    const cv = this.cv;
    let p = getMiniBoxFromPoints(cv, points).box;
    let width = Math.max(
      1,
      Math.round(
        Math.max(
          Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]),
          Math.hypot(p[2][0] - p[3][0], p[2][1] - p[3][1]),
        ),
      ),
    );
    let height = Math.max(
      1,
      Math.round(
        Math.max(
          Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1]),
          Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]),
        ),
      ),
    );
    if (height / width >= 1.5) {
      p = [p[1], p[2], p[3], p[0]];
      [width, height] = [height, width];
    }
    const src = cv.matFromArray(4, 1, cv.CV_32FC2, p.flat());
    const dst = cv.matFromArray(4, 1, cv.CV_32FC2, [
      0,
      0,
      width,
      0,
      width,
      height,
      0,
      height,
    ]);
    const forward = cv.getPerspectiveTransform(src, dst);
    const reverse = cv.getPerspectiveTransform(dst, src);
    const mat = new cv.Mat();
    try {
      cv.warpPerspective(
        image,
        mat,
        forward,
        new cv.Size(width, height),
        cv.INTER_CUBIC,
        cv.BORDER_REPLICATE,
      );
      return { mat, inverse: new Float64Array(reverse.data64F) };
    } catch (error) {
      mat.delete();
      throw error;
    } finally {
      src.delete();
      dst.delete();
      forward.delete();
      reverse.delete();
    }
  }

  async recognize(
    imageData: ImageData,
    progress: (message: string) => void,
  ): Promise<OcrPageResult> {
    const cv = this.cv;
    const image = cv.matFromImageData(imageData);
    const result: OcrPageResult = {
      width: image.cols,
      height: image.rows,
      lines: [],
      fields: [],
    };
    try {
      progress('문자 위치를 찾고 있어요.');
      const [detection] = await this.det.predict(cv, [image], {
        limitSideLen: 1536,
        limitType: 'max',
      });
      for (let start = 0; start < detection.boxes.length; start += 8) {
        const crops = detection.boxes
          .slice(start, start + 8)
          .map((box) => this.crop(image, box.poly));
        try {
          const recognized = await this.rec.predict(
            cv,
            crops.map((crop) => crop.mat),
          );
          recognized.forEach((line, index) => {
            if (line.text.trim())
              result.lines.push(
                alignRecognition(line, crops[index].mat, crops[index].inverse),
              );
          });
        } finally {
          crops.forEach((crop) => crop.mat.delete());
        }
        progress(
          `문자를 읽고 있어요. ${Math.min(start + 8, detection.boxes.length)}/${detection.boxes.length}`,
        );
      }
      progress('표의 반·번호·이름 칸을 확인하고 있어요.');
      // Try orthogonal orientations only until all identity labels are evidenced.
      // Coordinates always return to the original, unmodified OCR image.
      for (let turn = 0; turn < 4 && !result.fields.length; turn++) {
        const oriented = turn === 0 ? image : new cv.Mat();
        const inverse: AffineMatrix =
          turn === 0
            ? [1, 0, 0, 1, 0, 0]
            : turn === 1
              ? [0, -1, 1, 0, 0, image.rows]
              : turn === 2
                ? [-1, 0, 0, -1, image.cols, image.rows]
                : [0, 1, -1, 0, image.cols, 0];
        try {
          if (turn)
            cv.rotate(
              image,
              oriented,
              turn === 1
                ? cv.ROTATE_90_CLOCKWISE
                : turn === 2
                  ? cv.ROTATE_180
                  : cv.ROTATE_90_COUNTERCLOCKWISE,
            );
          const formRows = findFormCells(cv, oriented);
          if (formRows.some(hasIdentityTableShape)) result.formHint = true;
          const labelsByRow: string[][] = [];
          for (const row of formRows) {
            const crops = row.map((cell) => {
              const r = insetCell(cell, true);
              return oriented.roi(new cv.Rect(r.x, r.y, r.width, r.height));
            });
            try {
              // Direct recognition of border-free cells recovers labels missed by whole-page detection.
              const recognized = await this.rec.predict(cv, crops);
              const labels = recognized.map((r) => (r.score >= 0.45 ? r.text : ''));
              const identityLabels = new Set(labels.map((label) =>
                label.normalize('NFKC').replace(/[\s:：|]/g, ''),
              ).filter((label) => ['반', '번호', '이름', '성명'].includes(label)));
              if (identityLabels.size >= 2) result.formHint = true;
              labelsByRow.push(labels);
              const fields = identifyFormValues(
                row,
                labels,
              );
              for (const field of fields) {
                const index = row.findIndex((cell) => {
                  const r = insetCell(cell);
                  return r.x === field.bounds.x && r.y === field.bounds.y;
                });
                const bounds = quadBounds(
                  transformQuad(inverse, rectQuad(field.bounds)),
                );
                const labelBounds = field.labelBounds
                  ? quadBounds(transformQuad(inverse, rectQuad(field.labelBounds)))
                  : undefined;
                result.fields.push({ ...field, bounds, labelBounds });
                // Preserve full-page recognition when available; use the cell retry only
                // where the detector missed the value entirely.
                const contains = (r: {
                  x: number;
                  y: number;
                  width: number;
                  height: number;
                }) =>
                  r.x >= bounds.x &&
                  r.y >= bounds.y &&
                  r.x + r.width <= bounds.x + bounds.width &&
                  r.y + r.height <= bounds.y + bounds.height;
                if (
                  index < 0 ||
                  !recognized[index].text.trim() ||
                  result.lines.some((line) => contains(quadBounds(line.quad)))
                )
                  continue;
                const r = insetCell(row[index], true);
                const [a, b, c, d, e, f] = inverse;
                const mapping = [
                  a,
                  c,
                  a * r.x + c * r.y + e,
                  b,
                  d,
                  b * r.x + d * r.y + f,
                  0,
                  0,
                  1,
                ];
                result.lines.push(
                  alignRecognition(recognized[index], crops[index], mapping),
                );
              }
            } finally {
              crops.forEach((crop) => crop.delete());
            }
          }
          if (!result.fields.length) {
            for (const field of identifyVerticalFormValues(formRows, labelsByRow)) {
              let target: { row: typeof formRows[number]; index: number } | undefined;
              for (const row of formRows) {
                const index = row.findIndex((cell) => {
                  const r = insetCell(cell);
                  return r.x === field.bounds.x && r.y === field.bounds.y;
                });
                if (index >= 0) {
                  target = { row, index };
                  break;
                }
              }
              if (!target) continue;
              const r = insetCell(target.row[target.index], true);
              const crop = oriented.roi(new cv.Rect(r.x, r.y, r.width, r.height));
              try {
                const [recognized] = await this.rec.predict(cv, [crop]);
                const bounds = quadBounds(
                  transformQuad(inverse, rectQuad(field.bounds)),
                );
                const labelBounds = field.labelBounds
                  ? quadBounds(transformQuad(inverse, rectQuad(field.labelBounds)))
                  : undefined;
                result.fields.push({ ...field, bounds, labelBounds });
                const contains = (value: {
                  x: number;
                  y: number;
                  width: number;
                  height: number;
                }) =>
                  value.x >= bounds.x &&
                  value.y >= bounds.y &&
                  value.x + value.width <= bounds.x + bounds.width &&
                  value.y + value.height <= bounds.y + bounds.height;
                if (
                  !recognized.text.trim() ||
                  result.lines.some((line) => contains(quadBounds(line.quad)))
                )
                  continue;
                const [a, b, c, d, e, f] = inverse;
                const mapping = [
                  a,
                  c,
                  a * r.x + c * r.y + e,
                  b,
                  d,
                  b * r.x + d * r.y + f,
                  0,
                  0,
                  1,
                ];
                result.lines.push(
                  alignRecognition(recognized, crop, mapping),
                );
              } finally {
                crop.delete();
              }
            }
          }
        } finally {
          if (oriented !== image) oriented.delete();
        }
      }
      return result;
    } finally {
      image.delete();
    }
  }

  /** Match only printed label crops; student handwriting never participates. */
  matchForm(imageData: ImageData, template: FormTemplate): FormMatch {
    return matchFormTemplate(this.cv, imageData, template);
  }

  async dispose(): Promise<void> {
    await this.det?.dispose();
    await this.rec?.dispose();
  }
}
