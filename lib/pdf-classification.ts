import type { CanvasRect, OcrWord } from './redaction';
import type { PageContentType } from './ocr-types';

/** Union area, clipped to the visible page; overlapping images are not counted twice. */
export function imageCoverage(
  images: CanvasRect[],
  width: number,
  height: number,
): number {
  if (width <= 0 || height <= 0) return 0;
  const rects = images
    .map((r) => ({
      x: Math.max(0, r.x),
      y: Math.max(0, r.y),
      right: Math.min(width, r.x + r.width),
      bottom: Math.min(height, r.y + r.height),
    }))
    .filter((r) => r.right > r.x && r.bottom > r.y);
  const xs = [...new Set(rects.flatMap((r) => [r.x, r.right]))].sort(
    (a, b) => a - b,
  );
  let area = 0;
  for (let i = 1; i < xs.length; i++) {
    const ranges = rects
      .filter((r) => r.x < xs[i] && r.right > xs[i - 1])
      .map((r) => [r.y, r.bottom])
      .sort((a, b) => a[0] - b[0]);
    let bottom = 0;
    let covered = 0;
    for (const [y, end] of ranges) {
      covered += Math.max(0, end - Math.max(bottom, y));
      bottom = Math.max(bottom, end);
    }
    area += covered * (xs[i] - xs[i - 1]);
  }
  return area / (width * height);
}

export function classifyPage(
  words: OcrWord[],
  images: CanvasRect[],
  width: number,
  height: number,
): PageContentType {
  const hasText = words.some((word) =>
    /[\p{L}\p{N}]/u.test(word.text.replace(/\uFFFD/g, '')),
  );
  const coverage = imageCoverage(images, width, height);
  if (!hasText) return coverage > 0 ? 'scan' : 'unknown';
  return coverage >= 0.2 ? 'mixed' : 'text';
}

export const pageTypeLabels: Record<PageContentType, string> = {
  text: '텍스트 PDF',
  scan: '스캔 PDF',
  mixed: '혼합 PDF',
  unknown: '유형 확인 필요',
};
