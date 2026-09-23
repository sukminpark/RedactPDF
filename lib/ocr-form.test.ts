import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import {
  findFormCells,
  hasIdentityTableShape,
  identifyFormValues,
  identifyVerticalFormValues,
} from './ocr-form';

// Emscripten's self-resolving thenable cannot be awaited by the test runner's
// dynamic ESM interop. Load it synchronously and await only the readiness event.
const cv = createRequire(import.meta.url)(
  '@techstark/opencv-js',
) as typeof import('@techstark/opencv-js');

beforeAll(async () => {
  if (!cv.Mat)
    await new Promise<void>((resolve) => {
      (
        cv as typeof cv & { onRuntimeInitialized?: () => void }
      ).onRuntimeInitialized = resolve;
    });
});

describe('raster table borders', () => {
  it('flags only a plausible adjacent label/value row for review when OCR misses labels', () => {
    const row = Array.from({ length: 8 }, (_, index) => ({
      x: index * 100,
      y: 200,
      width: index % 2 === 0 ? 95 : 115,
      height: 60,
    }));
    expect(hasIdentityTableShape(row)).toBe(true);
    expect(hasIdentityTableShape(row.slice(0, 5))).toBe(false);
    expect(hasIdentityTableShape(row.map((cell, index) => ({ ...cell, x: cell.x + index * 80 })))).toBe(false);
  });
  it.each([0, -2, 2])(
    'connects a row tilted by %s degrees using its actual borders',
    (angle) => {
      const image = new cv.Mat(
        1800,
        1200,
        cv.CV_8UC4,
        new cv.Scalar(255, 255, 255, 255),
      );
      const slope = Math.tan((angle * Math.PI) / 180);
      try {
        const point = (x: number, y: number) =>
          new cv.Point(x, Math.round(y + slope * x));
        for (let i = 0; i < 8; i++) {
          const x = 50 + i * 100;
          const corners = [
            point(x, 250),
            point(x + 100, 250),
            point(x + 100, 310),
            point(x, 310),
          ];
          for (let j = 0; j < 4; j++)
            cv.line(
              image,
              corners[j],
              corners[(j + 1) % 4],
              new cv.Scalar(0, 0, 0, 255),
              3,
            );
        }
        const rows = findFormCells(cv, image);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toHaveLength(8);
        const fields = identifyFormValues(rows[0], [
          '반',
          '',
          '번호',
          '',
          '이름',
          '',
          '점수',
          '',
        ]);
        expect(fields).toHaveLength(3);
        for (const field of fields) {
          // Every proposed deletion pixel must be inside the white cell; none may
          // intersect the sloping printed border or the score cell.
          const r = field.bounds;
          for (let y = r.y; y < r.y + r.height; y++)
            for (let x = r.x; x < r.x + r.width; x++) {
              expect(image.ucharPtr(y, x)[0]).toBe(255);
            }
          expect(r.x + r.width).toBeLessThan(650);
        }
      } finally {
        image.delete();
      }
    },
  );

  it('finds a three-column identity header with values in the closed row below', () => {
    const rows = [
      [
        { x: 50, y: 200, width: 120, height: 60 },
        { x: 170, y: 200, width: 120, height: 60 },
        { x: 290, y: 200, width: 160, height: 60 },
      ],
      [
        { x: 50, y: 260, width: 120, height: 70 },
        { x: 170, y: 260, width: 120, height: 70 },
        { x: 290, y: 260, width: 160, height: 70 },
      ],
    ];

    const fields = identifyVerticalFormValues(rows, [
      ['반', '번호', '이름'],
      ['', '', ''],
    ]);

    expect(fields).toHaveLength(3);
    expect(fields.map((field) => field.kind)).toEqual([
      'class',
      'student-number',
      'student-name',
    ]);
    expect(fields.map((field) => field.bounds)).toEqual([
      { x: 52, y: 262, width: 116, height: 66 },
      { x: 172, y: 262, width: 116, height: 66 },
      { x: 292, y: 262, width: 156, height: 66 },
    ]);
  });
});
