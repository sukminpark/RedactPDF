import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { buildFormTemplate, matchFormTemplate, sameFormLayout, type FormSource } from './repeated-form';

const cv = createRequire(import.meta.url)(
  '@techstark/opencv-js',
) as typeof import('@techstark/opencv-js');

beforeAll(async () => {
  if (!cv.Mat)
    await new Promise<void>((resolve) => {
      (cv as typeof cv & { onRuntimeInitialized?: () => void }).onRuntimeInitialized = resolve;
    });
});

const source: FormSource = {
  pageIndex: 0,
  width: 1200,
  height: 1800,
  fields: [
    { kind: 'class', label: '반', labelBounds: { x: 70, y: 150, width: 80, height: 52 }, bounds: { x: 155, y: 148, width: 100, height: 56 } },
    { kind: 'student-number', label: '번호', labelBounds: { x: 290, y: 150, width: 100, height: 52 }, bounds: { x: 395, y: 148, width: 100, height: 56 } },
    { kind: 'student-name', label: '이름', labelBounds: { x: 530, y: 150, width: 100, height: 52 }, bounds: { x: 635, y: 148, width: 160, height: 56 } },
  ],
};

function printedPage(dx = 0, dy = 0, printed = true, missingBorders: number[] = []) {
  const canvas = createCanvas(source.width, source.height);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (printed) {
    context.fillStyle = 'black';
    source.fields.forEach((field, index) => {
      const box = field.labelBounds!;
      context.fillRect(box.x + dx + 13, box.y + dy + 10, 9 + index * 3, 30);
      context.fillRect(box.x + dx + 30, box.y + dy + 27, 25 + index * 5, 6);
      context.fillRect(box.x + dx + 45, box.y + dy + 8, 5, 19 + index * 4);
      if (!missingBorders.includes(index))
        context.fillRect(field.bounds.x + field.bounds.width + dx + 2, field.bounds.y + dy - 2, 3, field.bounds.height + 4);
      // Student-specific marks stay in value cells and must not affect matching.
      context.fillRect(field.bounds.x + dx + 15, field.bounds.y + dy + 12, 17, 24);
    });
  }
  return { canvas, context };
}

describe('document-local repeated form', () => {
  it('aligns printed labels while ignoring handwritten value areas and rejects a continuation page', () => {
    const reference = printedPage();
    const template = buildFormTemplate(source, reference.context as unknown as Pick<CanvasRenderingContext2D, 'getImageData'>);
    expect(template).not.toBeNull();
    const target = printedPage(23, 17);
    const matched = matchFormTemplate(
      cv,
      target.context.getImageData(0, 0, source.width, source.height) as ImageData,
      template!,
    );
    expect(matched.score).toBeGreaterThan(0.9);
    expect(matched.fields.map((field) => field.kind)).toEqual([
      'class', 'student-number', 'student-name',
    ]);
    expect(matched.fields[0].bounds.x).toBe(source.fields[0].bounds.x + 23 + 4);
    expect(matched.fields[0].bounds.y).toBe(source.fields[0].bounds.y + 17 + 4);
    const continuation = printedPage(0, 0, false);
    expect(matchFormTemplate(
      cv,
      continuation.context.getImageData(0, 0, source.width, source.height) as ImageData,
      template!,
    ).fields).toEqual([]);
  });

  it('keeps different layouts in separate template groups', () => {
    expect(sameFormLayout(source, {
      ...source,
      pageIndex: 2,
      fields: source.fields.map((field) => ({
        ...field,
        labelBounds: { ...field.labelBounds!, x: field.labelBounds!.x + 15 },
      })),
    })).toBe(true);
    expect(sameFormLayout(source, {
      ...source,
      pageIndex: 2,
      fields: source.fields.map((field) => ({
        ...field,
        labelBounds: { ...field.labelBounds!, x: field.labelBounds!.x + 90 },
      })),
    })).toBe(false);
  });

  it('tolerates one broken value border but requires two printed borders', () => {
    const reference = printedPage();
    const template = buildFormTemplate(source, reference.context as unknown as Pick<CanvasRenderingContext2D, 'getImageData'>)!;
    const oneBroken = printedPage(0, 0, true, [1]);
    expect(matchFormTemplate(
      cv,
      oneBroken.context.getImageData(0, 0, source.width, source.height) as ImageData,
      template,
    ).fields).toHaveLength(3);
    const twoBroken = printedPage(0, 0, true, [0, 1]);
    expect(matchFormTemplate(
      cv,
      twoBroken.context.getImageData(0, 0, source.width, source.height) as ImageData,
      template,
    ).fields).toEqual([]);
  });
});
