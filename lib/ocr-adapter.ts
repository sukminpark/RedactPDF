import {
  quadBounds,
  rectQuad,
  transformQuad,
  type PageTransform,
} from './pdf-geometry';
import {
  regionTargetsGlyph,
  unionRects,
  type OcrWord,
  type RedactionCandidate,
  type TextGlyph,
} from './redaction';
import type { OcrPageResult } from './ocr-types';

export function adaptOcr(
  result: OcrPageResult,
  pageIndex: number,
  renderWidth: number,
  renderHeight: number,
  transform: PageTransform,
): { words: OcrWord[]; fields: RedactionCandidate[] } {
  const scale: [number, number, number, number, number, number] = [
    renderWidth / result.width,
    0,
    0,
    renderHeight / result.height,
    0,
    0,
  ];
  const words: OcrWord[] = [];
  result.lines.forEach((line, lineIndex) => {
    let glyphs: TextGlyph[] = [];
    let scores: number[] = [];
    const flush = () => {
      if (!glyphs.length) return;
      words.push({
        id: `${pageIndex}-ocr-word-${words.length}`,
        pageIndex,
        lineId: `${pageIndex}-ocr-line-${lineIndex}`,
        text: glyphs.map((g) => g.text).join(''),
        confidence: Math.round(
          (scores.reduce((a, b) => a + b, 0) / scores.length) * 100,
        ),
        bbox: unionRects(glyphs.map((g) => g.bbox)),
        source: 'ocr',
        glyphs,
      });
      glyphs = [];
      scores = [];
    };
    line.characters.forEach((character, index) => {
      if (/^\s+$/u.test(character.text)) {
        flush();
        return;
      }
      const canvasQuad = transformQuad(scale, character.quad);
      const bbox = quadBounds(canvasQuad);
      if (
        ![bbox.x, bbox.y, bbox.width, bbox.height].every(Number.isFinite) ||
        bbox.width <= 0 ||
        bbox.height <= 0
      )
        return;
      const canonicalQuad = transformQuad(transform.canvasToPdf, canvasQuad);
      glyphs.push({
        id: `${pageIndex}-ocr-${lineIndex}-${index}`,
        text: character.text,
        source: 'ocr',
        bbox,
        sourceQuad: canonicalQuad,
        canonicalQuad,
        coordinateCertain: character.certain,
      });
      scores.push(character.score);
    });
    flush();
  });
  const fields = result.fields.map((field, index): RedactionCandidate => {
    const cell = quadBounds(transformQuad(scale, rectQuad(field.bounds)));
    const valueWords = words.filter(
      (word) =>
        regionTargetsGlyph(cell, word.bbox) &&
        word.bbox.x >= cell.x &&
        word.bbox.x + word.bbox.width <= cell.x + cell.width,
    );
    const glyphs = valueWords.flatMap((word) => word.glyphs);
    const text = valueWords.map((word) => word.text).join('');
    const validValue =
      field.kind === 'student-name'
        ? /^[가-힣]{2,5}$/.test(text)
        : /^\d{1,3}$/.test(text);
    const repeated = field.evidence === 'repeated-template';
    const precise =
      !repeated &&
      validValue &&
      glyphs.length > 0 &&
      glyphs.every((glyph) => glyph.coordinateCertain);
    const rect = precise
      ? unionRects(
          glyphs.map((glyph) => glyph.bbox),
          1,
        )
      : cell;
    return {
      id: `${pageIndex}-form-${index}`,
      pageIndex,
      kind: field.kind,
      sourceText: precise ? text : `${field.label} 값 칸 (문자 확인 필요)`,
      confidence: precise
        ? Math.min(...valueWords.map((word) => word.confidence))
        : 0,
      selected: true,
      reason: repeated
        ? `같은 PDF의 반복 양식과 인쇄된 ${field.label} 라벨로 찾은 값 칸 · 삭제 범위를 확인해 주세요`
        : precise
        ? `표의 ${field.label} 항목에서 인식한 문자 · 칸 밖으로 이어진 손글씨가 없는지 확인해 주세요`
        : `표 구조로 찾은 ${field.label} 값 칸 · 삭제 범위를 확인해 주세요`,
      targetGlyphIds: precise ? glyphs.map((glyph) => glyph.id) : [],
      targetQuads: [
        {
          source: 'ocr',
          quad: transformQuad(transform.canvasToPdf, rectQuad(rect)),
        },
      ],
      selectionMode: 'region',
      detectionBasis: repeated ? 'repeated-form' : precise ? 'text' : 'form-cell',
      coordinateCertainty: precise ? 'aligned' : 'review',
      tableStructure: repeated ? 'repeated-layout-verified' : 'labels-and-borders-confirmed',
      requiresReview: true,
      redactImage: true,
      ...rect,
    };
  });
  return { words, fields };
}

export function annotateOcrCandidates(
  candidates: RedactionCandidate[],
  words: OcrWord[],
): RedactionCandidate[] {
  const byId = new Map(
    words.flatMap((word) => word.glyphs).map((glyph) => [glyph.id, glyph]),
  );
  return candidates.map((candidate) => {
    if (candidate.detectionBasis === 'form-cell' || candidate.detectionBasis === 'repeated-form') return candidate;
    const glyphs = candidate.targetGlyphIds
      .map((id) => byId.get(id))
      .filter((glyph) => glyph?.source === 'ocr' || glyph?.rasterBacked);
    if (!glyphs.length) return candidate;
    const uncertain = glyphs.some(
      (glyph) => glyph?.source === 'ocr' && !glyph.coordinateCertain,
    );
    return {
      ...candidate,
      detectionBasis: 'text',
      coordinateCertainty: uncertain ? 'review' : 'aligned',
      requiresReview: uncertain,
      redactImage: true,
    };
  });
}
