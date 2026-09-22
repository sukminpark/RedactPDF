import { describe, expect, it } from 'vitest';
import { classifyPage, imageCoverage } from './pdf-classification';
import { identifyFormValues } from './ocr-form';
import { adaptOcr } from './ocr-adapter';
import { project } from './ocr-geometry';
import { decodeCTCSample } from '../vendor/paddleocr/models/rec';
import type { OcrWord } from './redaction';

describe('page classification', () => {
  const text = [{ text: '이름' }] as OcrWord[];
  it('routes image-only, mixed, digital and unknown pages separately', () => {
    expect(
      classifyPage([], [{ x: 0, y: 0, width: 100, height: 100 }], 100, 100),
    ).toBe('scan');
    expect(classifyPage(text, [], 100, 100)).toBe('text');
    expect(classifyPage([], [], 100, 100)).toBe('unknown');
    expect(
      classifyPage(text, [{ x: 0, y: 0, width: 100, height: 100 }], 100, 100),
    ).toBe('mixed');
  });
  it('counts tiled images and clips/deduplicates overlapping coverage', () => {
    const tiles = [
      { x: 0, y: 0, width: 15, height: 100 },
      { x: 15, y: 0, width: 15, height: 100 },
    ];
    expect(classifyPage(text, tiles, 100, 100)).toBe('mixed');
    expect(imageCoverage([...tiles, ...tiles], 100, 100)).toBeCloseTo(0.3);
    expect(
      imageCoverage([{ x: -20, y: -20, width: 140, height: 140 }], 100, 100),
    ).toBe(1);
  });
});

describe('form field evidence', () => {
  const cells = Array.from({ length: 8 }, (_, i) => ({
    x: 10 + i * 55,
    y: 20,
    width: 50,
    height: 35,
  }));
  it('finds unreadable values from all three evidenced labels, preserving the score', () => {
    const fields = identifyFormValues(cells, [
      '반',
      '',
      '번호',
      '?',
      '이름',
      '',
      '점수',
      '25',
    ]);
    expect(fields.map((f) => f.kind)).toEqual([
      'class',
      'student-number',
      'student-name',
    ]);
    expect(
      fields.every(
        (f) => f.bounds.x > 60 && f.bounds.x + f.bounds.width < cells[6].x,
      ),
    ).toBe(true);
  });
  it('does not infer names from prose, incomplete labels or unrelated distant cells', () => {
    expect(
      identifyFormValues(cells, ['반', '', '번호', '', '내용', '', '점수', '']),
    ).toEqual([]);
    const separated = cells.map((c, i) => ({ ...c, x: c.x + i * 100 }));
    expect(
      identifyFormValues(separated, ['반', '', '번호', '', '이름', '', '', '']),
    ).toEqual([]);
  });
  it('keeps a field candidate even when no handwriting was recognized', () => {
    const { fields, words } = adaptOcr(
      {
        width: 300,
        height: 600,
        lines: [],
        fields: [
          {
            kind: 'student-name',
            label: '이름',
            bounds: { x: 30, y: 60, width: 90, height: 30 },
          },
        ],
      },
      2,
      200,
      400,
      {
        canvasToPdf: [0.5, 0, 0, -0.5, 10, 220],
        pdfToCanvas: [2, 0, 0, -2, -20, 440],
        rotation: 0,
        cropBox: [10, 20, 110, 220],
      },
    );
    expect(words).toEqual([]);
    expect(fields[0]).toMatchObject({
      x: 20,
      y: 40,
      width: 60,
      height: 20,
      requiresReview: true,
      detectionBasis: 'form-cell',
      redactImage: true,
    });
    expect(fields[0].targetQuads[0].quad).toEqual([
      20, 200, 50, 200, 20, 190, 50, 190,
    ]);
  });
});

describe('OCR alignment', () => {
  it('retains CTC positions across blanks and repeated characters rather than dividing equally', () => {
    const data = new Float32Array([
      0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1,
    ]);
    const result = decodeCTCSample(data, 0, 6, 3, ['가', '나']);
    expect(result.text).toBe('가가나');
    expect(result.characters.map((c) => c.center)).toEqual([
      0.5 / 6,
      3.5 / 6,
      5.5 / 6,
    ]);
  });
  it('maps crop points through perspective and rotation without losing translation', () => {
    expect(project([0, -2, 120, 2, 0, 30, 0, 0, 1], 5, 10)).toEqual([100, 40]);
    expect(project([1, 0, 0, 0, 1, 0, 0.01, 0, 1], 100, 50)).toEqual([50, 25]);
  });
});
