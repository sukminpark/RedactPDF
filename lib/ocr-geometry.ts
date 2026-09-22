import type { Mat } from '@techstark/opencv-js';
import type { RecResult } from '../vendor/paddleocr/models/rec';
import type { RecognizedLine } from './ocr-types';
import type { PdfQuad } from './redaction';

/** Maps rectified crop points back through the inverse perspective transform. */
export function project(
  matrix: ArrayLike<number>,
  x: number,
  y: number,
): [number, number] {
  const d = matrix[6] * x + matrix[7] * y + matrix[8];
  return [
    (matrix[0] * x + matrix[1] * y + matrix[2]) / d,
    (matrix[3] * x + matrix[4] * y + matrix[5]) / d,
  ];
}

export function alignRecognition(
  result: RecResult,
  crop: Mat,
  inverse: ArrayLike<number>,
): RecognizedLine {
  const width = crop.cols;
  const height = crop.rows;
  const channels = crop.channels();
  const ink = new Uint32Array(width);
  for (let y = 1; y < height - 1; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      if ((crop.data[i] + crop.data[i + 1] + crop.data[i + 2]) / 3 < 155)
        ink[x]++;
    }
  const centers = result.characters.map((c) => c.center * width);
  const valid = centers.every(
    (x, i) =>
      Number.isFinite(x) &&
      x >= 0 &&
      x <= width &&
      (i === 0 || x > centers[i - 1]),
  );
  const cuts = [0];
  const reliable = [true];
  for (let i = 1; i < centers.length; i++) {
    const middle = (centers[i - 1] + centers[i]) / 2;
    const radius = (centers[i] - centers[i - 1]) * 0.25;
    let best = Math.max(0, Math.min(width - 1, Math.round(middle)));
    for (
      let x = Math.max(0, Math.ceil(middle - radius));
      x < Math.min(width, middle + radius);
      x++
    ) {
      if (
        ink[x] < ink[best] ||
        (ink[x] === ink[best] && Math.abs(x - middle) < Math.abs(best - middle))
      )
        best = x;
    }
    cuts.push(best);
    reliable.push(ink[best] <= Math.max(1, height * 0.015));
  }
  cuts.push(width);
  reliable.push(true);
  const quad = (x0: number, x1: number): PdfQuad => [
    ...project(inverse, x0, 0),
    ...project(inverse, x1, 0),
    ...project(inverse, x0, height),
    ...project(inverse, x1, height),
  ];
  return {
    text: result.text,
    score: result.score,
    quad: quad(0, width),
    characters: result.characters.map((c, i) => ({
      text: c.text,
      score: c.score,
      quad: quad(cuts[i], cuts[i + 1]),
      certain:
        valid &&
        reliable[i] &&
        reliable[i + 1] &&
        cuts[i + 1] > cuts[i] &&
        c.score >= 0.85,
    })),
  };
}
