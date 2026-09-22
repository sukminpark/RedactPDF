import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as mupdf from 'mupdf';
import { detectCandidates, type PageReviewState } from './redaction';
import { annotateOcrCandidates } from './ocr-adapter';
import { redactPdf } from './mupdf-engine';

const originalPath = 'sample/새 문서.pdf';
const evidencePath = 'tmp/scan-diagnosis/paddle-pages.json';
const localSample =
  existsSync(originalPath) && existsSync(evidencePath)
    ? describe
    : describe.skip;

localSample(
  'local handwritten scan regression (private, never committed)',
  () => {
    it('finds nine identity fields and changes no pixels outside their reviewed areas', () => {
      const pages: PageReviewState[] = JSON.parse(
        readFileSync(evidencePath, 'utf8').replace(/^\uFEFF/, ''),
      );
      for (const page of pages) {
        page.redactions = annotateOcrCandidates(
          detectCandidates(page.words, [], {
            pageWidth: page.renderWidth,
            pageHeight: page.renderHeight,
            pageCount: pages.length,
            formCandidates: page.formCandidates,
          }),
          page.words,
        );
      }
      expect(pages.map((page) => page.redactions.length)).toEqual([
        3, 0, 3, 0, 3, 0,
      ]);
      expect(
        pages.every(
          (p) => p.contentType === 'scan' && p.ocrStatus === 'complete',
        ),
      ).toBe(true);
      const original = readFileSync(originalPath);
      const output = redactPdf(original, pages);
      const before = mupdf.Document.openDocument(original, 'application/pdf');
      const after = mupdf.Document.openDocument(output, 'application/pdf');
      try {
        expect(after.countPages()).toBe(6);
        for (let i = 0; i < pages.length; i++) {
          const a = before.loadPage(i);
          const b = after.loadPage(i);
          const pa = a.toPixmap(
            mupdf.Matrix.scale(200 / 72, 200 / 72),
            mupdf.ColorSpace.DeviceRGB,
            false,
            true,
          );
          const pb = b.toPixmap(
            mupdf.Matrix.scale(200 / 72, 200 / 72),
            mupdf.ColorSpace.DeviceRGB,
            false,
            true,
          );
          try {
            const source = pa.getPixels();
            const target = pb.getPixels();
            expect(pb.getWidth()).toBe(pa.getWidth());
            expect(pb.getHeight()).toBe(pa.getHeight());
            let outside = 0;
            let changed = 0;
            for (let p = 0; p < source.length; p += 3) {
              if (
                source[p] === target[p] &&
                source[p + 1] === target[p + 1] &&
                source[p + 2] === target[p + 2]
              )
                continue;
              changed++;
              const x = (p / 3) % pa.getWidth();
              const y = Math.floor(p / 3 / pa.getWidth());
              // One raster pixel for resampling at fractional PDF-image edges.
              if (
                !pages[i].redactions.some(
                  (c) =>
                    x >= c.x - 1 &&
                    x <= c.x + c.width + 1 &&
                    y >= c.y - 1 &&
                    y <= c.y + c.height + 1,
                )
              )
                outside++;
            }
            expect(
              outside,
              `page ${i + 1}: unexpected edits outside reviewed cells`,
            ).toBe(0);
            if (i % 2 === 0) expect(changed).toBeGreaterThan(50);
            else expect(changed).toBe(0);
            for (const cell of pages[i].redactions) {
              let dark = 0;
              for (
                let y = Math.ceil(cell.y + 2);
                y < cell.y + cell.height - 2;
                y++
              )
                for (
                  let x = Math.ceil(cell.x + 2);
                  x < cell.x + cell.width - 2;
                  x++
                ) {
                  const offset = (y * pb.getWidth() + x) * 3;
                  if (
                    target[offset] < 220 ||
                    target[offset + 1] < 220 ||
                    target[offset + 2] < 220
                  )
                    dark++;
                }
              expect(dark, `page ${i + 1}: remaining ink in ${cell.kind}`).toBe(
                0,
              );
            }
            if (process.env.WRITE_SCAN_QA === '1' && i % 2 === 0)
              writeFileSync(
                `tmp/scan-diagnosis/redacted-${i + 1}.png`,
                pb.asPNG(),
              );
          } finally {
            pa.destroy();
            pb.destroy();
            a.destroy();
            b.destroy();
          }
        }
      } finally {
        before.destroy();
        after.destroy();
      }
      if (process.env.WRITE_SCAN_QA === '1')
        writeFileSync('sample/새 문서_비식별화.pdf', output);
    }, 60_000);
  },
);
