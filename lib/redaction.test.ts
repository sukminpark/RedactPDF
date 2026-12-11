import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { canonicalGlyphQuad, invertAffine, quadBounds, transformPoint, type AffineMatrix } from './pdf-geometry';

import {
  detectCandidates,
  rectsOverlap,
  sanitizeDownloadName,
  validateEnteredNames,
  type OcrWord,
} from './redaction';
import { alignNativeLayout, alignNativeWordsToRenderedLayout, extractNativeWordsForPage } from './pdf-processing';

function wordsFromLine(texts: string[], pageIndex = 0): OcrWord[] {
  let x = 10;
  return texts.map((text, index) => {
    const width = Math.max(20, text.length * 12);
    const word: OcrWord = {
      id: `${pageIndex}-0-${index}`,
      pageIndex,
      lineId: `${pageIndex}-0`,
      text,
      confidence: 94,
      bbox: { x, y: 20, width, height: 18 },
      source: 'native',
      glyphs: Array.from(text).map((character, characterIndex, characters) => {
        const quad = [
          x + (width / characters.length) * characterIndex,
          20,
          x + (width / characters.length) * (characterIndex + 1),
          20,
          x + (width / characters.length) * characterIndex,
          38,
          x + (width / characters.length) * (characterIndex + 1),
          38,
        ] as const;
        return {
          id: `${pageIndex}-0-${index}-${characterIndex}`,
          text: character,
          source: 'native' as const,
          bbox: { x: x + (width / characters.length) * characterIndex, y: 20, width: width / characters.length, height: 18 },
          sourceQuad: [...quad],
          canonicalQuad: [...quad],
        };
      }),
    };
    x += width + 8;
    return word;
  });
}

describe('detectCandidates', () => {
  it.each([
    [['900101-1234567'], '900101-1234567'],
    [['900101', '-', '1234567'], '900101-1234567'],
    [['9001011234567'], '9001011234567'],
    [['900101-1******'], '900101-1******'],
  ])('finds resident IDs split across OCR words', (tokens, expected) => {
    const result = detectCandidates(wordsFromLine(tokens), []);
    expect(result.some((item) => item.kind === 'resident-id' && item.sourceText === expected)).toBe(true);
  });

  it('rejects date-like values with an invalid month', () => {
    const result = detectCandidates(wordsFromLine(['901301-1234567']), []);
    expect(result.some((item) => item.kind === 'resident-id')).toBe(false);
  });

  it('does not join dates, times, and page numbers into a resident ID', () => {
    const result = detectCandidates(
      wordsFromLine(['2026.09.02', '14:10', '19', '11', '6']),
      [],
    );
    expect(result.some((item) => item.kind === 'resident-id')).toBe(false);
  });

  it('finds an explicitly entered name across adjacent OCR words', () => {
    const result = detectCandidates(wordsFromLine(['홍', '길동']), ['홍길동']);
    expect(result.some((item) => item.kind === 'entered-name')).toBe(true);
  });

  it('finds an explicitly entered school name across words', () => {
    const result = detectCandidates(wordsFromLine(['한빛', '고등학교']), ['한빛고등학교']);
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'entered-name', sourceText: '한빛고등학교' }),
    ]));
  });

  it.each([
    { tokens: ['이메일:teacher_record@example.school.kr'] },
    { tokens: ['teacher', '_', 'record@example', '.', 'school.kr'] },
  ])('finds an explicitly entered email in $tokens with its punctuation', ({ tokens }) => {
    const email = 'teacher_record@example.school.kr';
    const result = detectCandidates(wordsFromLine(tokens), [email]);
    const candidate = result.find((item) => item.kind === 'entered-name');
    expect(candidate).toMatchObject({ sourceText: email, selectionMode: 'exact-glyphs' });
    expect(candidate?.targetQuads.map((quad) => quad.text).join('')).toBe(email);
  });

  it('preserves punctuation differences between email addresses', () => {
    const tokens = ['teacherrecord@example', 'school.kr'];
    const result = detectCandidates(wordsFromLine(tokens), ['teacher_record@example.school.kr']);
    expect(result.some((item) => item.kind === 'entered-name')).toBe(false);
  });

  it('finds a Korean name next to a known field label', () => {
    const result = detectCandidates(wordsFromLine(['성명', '김하늘']), []);
    expect(result.some((item) => item.kind === 'student-name' && item.sourceText === '김하늘')).toBe(true);
  });

  it('builds review markings from selected glyph bounds instead of a broad word advance', () => {
    const words = wordsFromLine(['성명', '김하늘']);
    words[0].bbox = { x: 450, y: 20, width: 30, height: 18 };
    words[1].bbox = { x: 500, y: 20, width: 120, height: 18 };
    words[1].glyphs.forEach((glyph, index) => {
      glyph.bbox = { x: 90 + index * 18, y: 20, width: 18, height: 18 };
    });
    const candidate = detectCandidates(words, []).find((item) => item.kind === 'student-name');
    expect(candidate).toMatchObject({ x: 86, y: 16, width: 62, height: 26 });
  });

  it('does not mistake distant Korean prose for a guardian name', () => {
    const result = detectCandidates(wordsFromLine(['보호자', '관계', '학습을', '탐구하고']), []);
    expect(result.some((item) => item.sourceText === '탐구하고')).toBe(false);
  });

  it('requires an explicit guardian-name label before selecting a guardian name', () => {
    const bareLabel = detectCandidates(wordsFromLine(['보호자', '김하늘']), []);
    const explicitLabel = detectCandidates(wordsFromLine(['보호자성명', '김하늘']), []);
    expect(bareLabel.some((item) => item.sourceText === '김하늘')).toBe(false);
    expect(explicitLabel.some((item) => item.kind === 'detected-name' && item.sourceText === '김하늘')).toBe(true);
  });

  it('does not treat explanatory "name pronunciation" prose as a name field', () => {
    const result = detectCandidates(wordsFromLine(['본인', '이름의훈과음']), []);
    expect(result.some((item) => item.kind === 'detected-name' || item.kind === 'student-name')).toBe(false);
  });

  it('does not treat a predicate after narrative "name" as a personal name', () => {
    const result = detectCandidates(wordsFromLine(['세포', '이름', '붙여졌다', '설명했다']), []);
    expect(result.some((item) => item.kind === 'detected-name' || item.kind === 'student-name')).toBe(false);
  });

  it('keeps an explicitly punctuated name field', () => {
    const result = detectCandidates(wordsFromLine(['이름:', '김하늘']), []);
    expect(result.some((item) => item.kind === 'detected-name' && item.sourceText === '김하늘')).toBe(true);
  });

  it('does not treat an adverb after narrative "name" as a personal name', () => {
    const result = detectCandidates(wordsFromLine(['세포', '이름', '쉽게', '설명했다']), []);
    expect(result.some((item) => item.kind === 'detected-name' || item.kind === 'student-name')).toBe(false);
  });

  it('finds a student name in a numbered school-record table row', () => {
    const result = detectCandidates(
      wordsFromLine(['학교생활기록부', '번호', '2', '이름', '가나다', '학업성적']),
      [],
    );
    expect(result.some((item) => item.kind === 'student-name' && item.sourceText === '가나다')).toBe(true);
  });

  it('finds a numbered name table on a title-free middle school-record page', () => {
    const result = detectCandidates(
      wordsFromLine(['번호', '2', '이름', '가나다', '학업성적']),
      [],
      { isSchoolRecordDocument: true },
    );
    expect(result.some((item) => item.kind === 'student-name' && item.sourceText === '가나다')).toBe(true);
  });

  it('does not use a numbered narrative row as a name table', () => {
    const result = detectCandidates(
      wordsFromLine(['번호', '2', '이름', '쉽게']),
      [],
      { isSchoolRecordDocument: true },
    );
    expect(result.some((item) => item.kind === 'student-name' || item.kind === 'detected-name')).toBe(false);
  });

  it('does not treat an unpaired activity label "반" as a student class field', () => {
    const result = detectCandidates(wordsFromLine(['자율활동', '시수', '반', '12']), []);
    expect(result.some((item) => item.kind === 'class')).toBe(false);
  });

  it('finds school name, class, and student number fields', () => {
    const result = detectCandidates(
      wordsFromLine(['학교명', '새봄고등학교', '학급', '3', '번호', '12']),
      [],
      { pageWidth: 900, pageHeight: 1200 },
    );
    expect(result.some((item) => item.kind === 'school-name' && item.sourceText === '새봄고등학교')).toBe(true);
    expect(result.some((item) => item.kind === 'class' && item.sourceText === '3')).toBe(true);
    expect(result.some((item) => item.kind === 'student-number' && item.sourceText === '12')).toBe(true);
  });

  it('rejects a low-confidence OCR name-label prefix inside a longer word', () => {
    const words = wordsFromLine(['성명개검신']);
    words[0].source = 'ocr';
    words[0].confidence = 63;
    expect(detectCandidates(words, []).some((c) => c.kind === 'student-name')).toBe(false);
    const native = wordsFromLine(['성명김하늘']);
    expect(detectCandidates(native, []).some((c) => c.sourceText === '김하늘')).toBe(true);
    native[0].source = 'ocr';
    expect(detectCandidates(native, []).some((c) => c.sourceText === '김하늘')).toBe(true);
  });

  it('finds the school code, class, and number in the first admission identity table', () => {
    const section = wordsFromLine(['대입전형자료', '인적·학적 사항']);
    section.forEach((word) => { word.lineId = 'section'; });
    const headers = wordsFromLine(['학교코드', '학과(코드)', '반', '번호', '성명', '주민등록번호']);
    const headerX = [20, 190, 400, 480, 550, 710];
    headers.forEach((word, index) => {
      word.bbox = { ...word.bbox, x: headerX[index], y: 80 };
      word.lineId = `header-${index}`;
    });
    const values = wordsFromLine(['J100000673', '11', '2']);
    const valueX = [45, 420, 500];
    values.forEach((word, index) => {
      word.bbox = { ...word.bbox, x: valueX[index], y: 125 };
      word.lineId = `value-${index}`;
    });

    const result = detectCandidates([...section, ...headers, ...values], [], {
      pageWidth: 900,
      pageHeight: 1200,
      isSchoolRecordDocument: true,
    });

    expect(result.some((item) => item.kind === 'school-code' && item.sourceText === 'J100000673')).toBe(true);
    expect(result.some((item) => item.kind === 'class' && item.sourceText === '11')).toBe(true);
    expect(result.some((item) => item.kind === 'student-number' && item.sourceText === '2')).toBe(true);
  });

  it('does not apply admission identity columns without the explicit section heading', () => {
    const headers = wordsFromLine(['학교코드', '학과(코드)', '반', '번호', '성명', '주민등록번호']);
    const headerX = [20, 190, 400, 480, 550, 710];
    headers.forEach((word, index) => {
      word.bbox = { ...word.bbox, x: headerX[index], y: 80 };
      word.lineId = `header-${index}`;
    });
    const values = wordsFromLine(['J100000673', '11', '2']);
    const valueX = [45, 420, 500];
    values.forEach((word, index) => {
      word.bbox = { ...word.bbox, x: valueX[index], y: 125 };
      word.lineId = `value-${index}`;
    });

    const result = detectCandidates([...headers, ...values], [], {
      pageWidth: 900,
      pageHeight: 1200,
      isSchoolRecordDocument: true,
    });

    expect(result.some((item) => item.kind === 'school-code')).toBe(false);
    expect(result.some((item) => item.kind === 'class' || item.kind === 'student-number')).toBe(false);
  });

  it('preserves admission school glyph targets when subsequent duplicate school words appear', () => {
    const section = wordsFromLine(['대입전형자료', '인적·학적사항']);
    section.forEach((word) => { word.lineId = 'section'; word.bbox.y = 30; });

    const stamp1 = wordsFromLine(['가림고등학교'])[0];
    stamp1.id = 'stamp1';
    stamp1.lineId = 'stamp1-line';
    stamp1.bbox = { x: 480, y: 780, width: 80, height: 16 };
    stamp1.glyphs.forEach((g, i) => {
      g.id = `stamp1-g-${i}`;
      g.bbox = { x: 480 + i * 13, y: 780, width: 13, height: 16 };
    });

    const admission = wordsFromLine(['가림고등학교'])[0];
    admission.id = 'admission';
    admission.lineId = 'admission-line';
    admission.bbox = { x: 210, y: 220, width: 80, height: 16 };
    admission.glyphs.forEach((g, i) => {
      g.id = `admission-g-${i}`;
      g.bbox = { x: 210 + i * 13, y: 220, width: 13, height: 16 };
    });

    const stamp2 = wordsFromLine(['가림고등학교'])[0];
    stamp2.id = 'stamp2';
    stamp2.lineId = 'stamp2-line';
    stamp2.bbox = { x: 480, y: 780, width: 80, height: 16 };
    stamp2.glyphs.forEach((g, i) => {
      g.id = `stamp2-g-${i}`;
      g.bbox = { x: 480 + i * 13, y: 780, width: 13, height: 16 };
    });

    const words = [...section, stamp1, admission, stamp2];
    const result = detectCandidates(words, [], {
      pageWidth: 900,
      pageHeight: 1200,
      isSchoolRecordDocument: true,
    });

    const admissionCand = result.find((item) => item.kind === 'school-name' && Math.abs(item.y - 220) < 15);
    expect(admissionCand).toBeDefined();
    expect(admissionCand?.targetGlyphIds).toEqual(admission.glyphs.map((g) => g.id));

    const stampCand = result.find((item) => item.kind === 'school-name' && Math.abs(item.y - 780) < 15);
    expect(stampCand).toBeDefined();
    expect(stampCand?.targetGlyphIds).toEqual([
      ...stamp1.glyphs.map((g) => g.id),
      ...stamp2.glyphs.map((g) => g.id),
    ]);
  });

  it('finds horizontally laid out footer class and student-number values', () => {
    const words = wordsFromLine(['반', '3', '번호', '12']);
    words.forEach((word) => {
      word.bbox.y = 1120;
      word.glyphs.forEach((glyph) => { glyph.bbox.y = 1120; });
    });
    const result = detectCandidates(words, [], { pageWidth: 900, pageHeight: 1200 });
    expect(result.some((item) => item.kind === 'class' && item.sourceText === '3')).toBe(true);
    expect(result.some((item) => item.kind === 'student-number' && item.sourceText === '12')).toBe(true);
  });

  it('does not scan downward from a paired footer row', () => {
    const footer = wordsFromLine(['반', '3', '번호', '12']);
    const unrelated = wordsFromLine(['7']);
    footer.forEach((word) => { word.bbox.y = 1120; });
    unrelated[0].bbox = { ...unrelated[0].bbox, x: footer[0].bbox.x, y: 1160 };
    unrelated[0].lineId = '0-unrelated';
    const result = detectCandidates([...footer, ...unrelated], [], { pageWidth: 900, pageHeight: 1200 });
    expect(result.filter((item) => item.kind === 'class').map((item) => item.sourceText)).toEqual(['3']);
    expect(result.some((item) => item.sourceText === '7')).toBe(false);
  });

  it('uses only a three-label student table for vertical class and number values', () => {
    const headers = wordsFromLine(['학년', '학과', '반', '번호', '담임성명']);
    const values = wordsFromLine(['2', '3', '17']);
    headers.forEach((word, index) => { word.bbox.x = 40 + index * 100; });
    values[0].bbox = { ...values[0].bbox, x: 240, y: 55 };
    values[1].bbox = { ...values[1].bbox, x: 340, y: 55 };
    values[2].bbox = { ...values[2].bbox, x: 240, y: 250 };
    values.forEach((word) => { word.lineId = '0-values'; });
    const result = detectCandidates([...headers, ...values], [], { pageWidth: 900, pageHeight: 1200 });
    expect(result.some((item) => item.kind === 'class' && item.sourceText === '2')).toBe(true);
    expect(result.some((item) => item.kind === 'student-number' && item.sourceText === '3')).toBe(true);
    expect(result.some((item) => item.sourceText === '17')).toBe(false);
  });

  it('finds class and number values for every grade row in a school record table', () => {
    const headers = wordsFromLine(['학년', '학과', '반', '번호', '담임성명']);
    const gradeRows = wordsFromLine(['1', '2', '3']);
    const classRows = wordsFromLine(['8', '9', '10']);
    const numberRows = wordsFromLine(['1', '16', '12']);
    headers.forEach((word, index) => { word.bbox.x = 40 + index * 100; });
    [55, 85, 115].forEach((y, index) => {
      gradeRows[index].bbox = { ...gradeRows[index].bbox, x: 40, y };
      classRows[index].bbox = { ...classRows[index].bbox, x: 240, y };
      numberRows[index].bbox = { ...numberRows[index].bbox, x: 340, y };
      gradeRows[index].lineId = `grade-${index}`;
      classRows[index].lineId = `class-${index}`;
      numberRows[index].lineId = `number-${index}`;
    });
    const result = detectCandidates([...headers, ...gradeRows, ...classRows, ...numberRows], [], {
      pageWidth: 900,
      pageHeight: 1200,
    });
    expect(result.filter((item) => item.kind === 'class').map((item) => item.sourceText)).toEqual(['8', '9', '10']);
    expect(result.filter((item) => item.kind === 'student-number').map((item) => item.sourceText)).toEqual(['1', '16', '12']);
  });

  it('finds every grade row when school record headers are split across OCR lines', () => {
    const headers = wordsFromLine(['학년', '학과', '반', '번호', '담임성명']);
    const gradeRows = wordsFromLine(['1', '2', '3']);
    const classRows = wordsFromLine(['8', '9', '10']);
    const numberRows = wordsFromLine(['1', '16', '12']);
    headers.forEach((word, index) => {
      word.bbox.x = 40 + index * 100;
      word.lineId = `header-${index}`;
    });
    [55, 85, 115].forEach((y, index) => {
      gradeRows[index].bbox = { ...gradeRows[index].bbox, x: 40, y };
      classRows[index].bbox = { ...classRows[index].bbox, x: 240, y };
      numberRows[index].bbox = { ...numberRows[index].bbox, x: 340, y };
      gradeRows[index].lineId = `grade-${index}`;
      classRows[index].lineId = `class-${index}`;
      numberRows[index].lineId = `number-${index}`;
    });
    const result = detectCandidates([...headers, ...gradeRows, ...classRows, ...numberRows], [], {
      pageWidth: 900,
      pageHeight: 1200,
    });
    expect(result.filter((item) => item.kind === 'class').map((item) => item.sourceText)).toEqual(['8', '9', '10']);
    expect(result.filter((item) => item.kind === 'student-number').map((item) => item.sourceText)).toEqual(['1', '16', '12']);
  });

  it('does not treat a symphony movement number as a student number', () => {
    const result = detectCandidates(wordsFromLine(['교향곡 2번']), []);
    expect(result.some((item) => item.kind === 'student-number')).toBe(false);
  });

  it('excludes activity rows and requires identity context for inline class text', () => {
    const activity = detectCandidates(wordsFromLine(['자율활동', '시수', '반', '12', '번호', '7']), []);
    const narrative = detectCandidates(wordsFromLine(['우리반은', '3반']), []);
    const identity = detectCandidates(wordsFromLine(['성명', '홍길동', '3반']), []);
    expect(activity.some((item) => item.kind === 'class' || item.kind === 'student-number')).toBe(false);
    expect(narrative.some((item) => item.kind === 'class')).toBe(false);
    expect(identity.some((item) => item.kind === 'class' && item.sourceText === '3')).toBe(true);
  });

  it('does not treat a subject category after a slash as a footer outputter', () => {
    const words = wordsFromLine(['국어·한문/교양']);
    words.forEach((word) => {
      word.bbox.y = 1120;
      word.glyphs.forEach((glyph) => { glyph.bbox.y = 1120; });
    });
    const result = detectCandidates(words, [], { pageWidth: 900, pageHeight: 1200 });
    expect(result.some((item) => item.kind === 'outputter')).toBe(false);

    const outputter = wordsFromLine(['기록/홍길동']);
    outputter.forEach((word) => {
      word.bbox.y = 1120;
      word.glyphs.forEach((glyph) => { glyph.bbox.y = 1120; });
    });
    const outputterResult = detectCandidates(outputter, [], { pageWidth: 900, pageHeight: 1200 });
    expect(outputterResult.some((item) => item.kind === 'outputter' && item.sourceText === '홍길동')).toBe(true);
  });

  it('keeps a Government24 address mask on its visual row when PDF line IDs span table rows', () => {
    const words = wordsFromLine(['주소', '경기도안산시', '학적사항내용']);
    words[2].bbox.y = 70;
    words[2].glyphs.forEach((glyph) => { glyph.bbox.y = 70; });
    const result = detectCandidates(words, []);
    const address = result.find((item) => item.kind === 'address');
    expect(address).toBeDefined();
    expect(address!.y + address!.height).toBeLessThan(50);
    expect(address!.width).toBeLessThan(words[2].bbox.x - address!.x);
  });

  it('creates exact masks for each row of a wrapped address when PDF line IDs are shared', () => {
    const words = wordsFromLine(['주소', '경기도안산시단원구고잔로160', '106호(선부동,한양아파트)', '2023년3월2일안산강서고등학교입학']);
    const place = (word: OcrWord, x: number, y: number) => {
      const deltaX = x - word.bbox.x;
      const deltaY = y - word.bbox.y;
      word.bbox = { ...word.bbox, x, y };
      word.lineId = 'shared-government24-line';
      word.glyphs.forEach((glyph) => {
        glyph.bbox = { ...glyph.bbox, x: glyph.bbox.x + deltaX, y: glyph.bbox.y + deltaY };
      });
    };
    place(words[0], 30, 20);
    place(words[1], 100, 20);
    place(words[2], 100, 48);
    place(words[3], 100, 78);

    const addresses = detectCandidates(words, []).filter((candidate) => candidate.kind === 'address');
    const targetedGlyphIds = new Set(addresses.flatMap((candidate) => candidate.targetGlyphIds));

    expect(addresses).toHaveLength(2);
    expect(addresses.every((candidate) => candidate.selectionMode === 'exact-glyphs')).toBe(true);
    expect(addresses.map((candidate) => candidate.y).sort((left, right) => left - right)).toEqual([16, 44]);
    expect(targetedGlyphIds).toEqual(new Set([...words[1].glyphs, ...words[2].glyphs].map((glyph) => glyph.id)));
    expect([...targetedGlyphIds].some((id) => words[3].glyphs.some((glyph) => glyph.id === id))).toBe(false);
  });

  it('finds class, number, and name cells in a correction ledger', () => {
    const words = wordsFromLine(['정정대장', '성', '명', '항', '목', '11반', '9', '홍길동']);
    const place = (word: OcrWord, x: number, y: number, lineId: string) => {
      const deltaX = x - word.bbox.x;
      const deltaY = y - word.bbox.y;
      word.bbox = { ...word.bbox, x, y };
      word.lineId = lineId;
      word.glyphs.forEach((glyph) => {
        glyph.bbox = { ...glyph.bbox, x: glyph.bbox.x + deltaX, y: glyph.bbox.y + deltaY };
      });
    };
    place(words[0], 30, 10, 'ledger-title');
    place(words[1], 205, 20, 'ledger-header');
    place(words[2], 222, 20, 'ledger-header');
    place(words[3], 264, 20, 'ledger-header');
    place(words[4], 284, 20, 'ledger-header');
    place(words[5], 166, 70, 'ledger-row');
    words[5].bbox.width = 22;
    place(words[6], 191, 70, 'ledger-row');
    place(words[7], 205, 70, 'ledger-row');

    const result = detectCandidates(words, []);
    expect(result.some((item) => item.kind === 'class' && item.sourceText === '11')).toBe(true);
    expect(result.some((item) => item.kind === 'student-number' && item.sourceText === '9')).toBe(true);
    expect(result.some((item) => item.kind === 'student-name' && item.sourceText === '홍길동' && item.reason === '정정대장 성명 열')).toBe(true);

    const inline = wordsFromLine(['정정대장', '성', '명', '항', '목', '11반 9번', '홍길동']);
    place(inline[0], 30, 10, 'ledger-title');
    place(inline[1], 205, 20, 'ledger-header');
    place(inline[2], 222, 20, 'ledger-header');
    place(inline[3], 264, 20, 'ledger-header');
    place(inline[4], 284, 20, 'ledger-header');
    place(inline[5], 166, 70, 'ledger-row');
    inline[5].bbox.width = 28;
    place(inline[6], 205, 70, 'ledger-row');
    const inlineResult = detectCandidates(inline, []);
    expect(inlineResult.some((item) => item.kind === 'student-number' && item.sourceText === '9')).toBe(true);
  });

  it('finds Government24 personal names, school seal details, and final issuance information', () => {
    const place = (word: OcrWord, x: number, y: number, lineId: string) => {
      const deltaX = x - word.bbox.x;
      const deltaY = y - word.bbox.y;
      word.id = `${word.id}-${lineId}`;
      word.lineId = lineId;
      word.bbox = { ...word.bbox, x, y };
      word.glyphs.forEach((glyph) => {
        glyph.bbox = { ...glyph.bbox, x: glyph.bbox.x + deltaX, y: glyph.bbox.y + deltaY };
      });
    };
    const government = wordsFromLine(['정부24'], 20);
    const personal = wordsFromLine(['인적사항', '이름', '김하늘'], 20);
    const staff = wordsFromLine(['담당자', '이도윤'], 20);
    const school = wordsFromLine(['가림고등학교장'], 20);
    const issuance = wordsFromLine(['발급정보', '문서확인'], 20);
    place(government[0], 40, 30, 'government');
    place(personal[0], 80, 120, 'personal');
    place(personal[1], 220, 120, 'personal');
    place(personal[2], 310, 120, 'personal');
    place(staff[0], 80, 180, 'staff');
    place(staff[1], 180, 180, 'staff');
    place(school[0], 600, 480, 'school');
    place(issuance[0], 80, 860, 'issuance');
    place(issuance[1], 120, 910, 'issuance-detail');
    const result = detectCandidates([...government, ...personal, ...staff, ...school, ...issuance], [], {
      pageWidth: 1000,
      pageHeight: 1200,
      pageCount: 21,
      imageBounds: [
        { x: 760, y: 458, width: 70, height: 70 },
        { x: 680, y: 900, width: 70, height: 70 },
      ],
    });

    expect(result.find((item) => item.kind === 'government-name')).toMatchObject({
      sourceText: '김하늘', selectionMode: 'exact-glyphs',
    });
    expect(result.find((item) => item.kind === 'government-staff')).toMatchObject({
      sourceText: '이도윤', selectionMode: 'exact-glyphs',
    });
    expect(result.find((item) => item.kind === 'school-seal')).toMatchObject({
      selectionMode: 'region', x: 758, y: 456, width: 74, height: 74,
    });
    expect(result.find((item) => item.kind === 'issuance-info')).toMatchObject({
      selectionMode: 'region', y: expect.any(Number),
    });

    const nonGovernment = detectCandidates(wordsFromLine(['인적사항', '이름', '김하늘']), [], {
      pageWidth: 1000, pageHeight: 1200, pageCount: 1,
    });
    expect(nonGovernment.some((item) => item.kind === 'government-name')).toBe(false);

    const notLastPage = detectCandidates([...government, ...issuance], [], {
      pageWidth: 1000, pageHeight: 1200, pageCount: 22,
    });
    expect(notLastPage.some((item) => item.kind === 'issuance-info')).toBe(false);
  });
  it('handles split Government24 labels and uses a full-height school-name region', () => {
    const words = wordsFromLine(['학교생활기록부', '인적', '사항', '성', '명', '가나다', '담당', '자', '라바사', '발급', '번호', 'T-2048', '가림고등학교장'], 20);
    [1, 2, 3, 4, 5, 6, 7, 8].forEach((index) => {
      words[index].lineId = `split-${index}`;
    });
    const school = words.at(-1)!;
    school.glyphs.forEach((glyph) => {
      glyph.bbox = { ...glyph.bbox, y: school.bbox.y, height: 2 };
    });
    const result = detectCandidates(words, [], {
      pageWidth: 1000,
      pageHeight: 1200,
      pageCount: 1,
      imageBounds: [
        { x: school.bbox.x + school.bbox.width + 10, y: 18, width: 70, height: 70 },
        { x: 80, y: 600, width: 70, height: 70 },
      ],
    });

    expect(result.find((item) => item.kind === 'government-name')).toMatchObject({ sourceText: '가나다' });
    expect(result.find((item) => item.kind === 'government-staff')).toMatchObject({ sourceText: '라바사' });
    expect(result.find((item) => item.kind === 'issuance-number')).toMatchObject({ sourceText: 'T-2048' });
    const schoolCandidate = result.find((item) => item.kind === 'school-name');
    expect(schoolCandidate).toMatchObject({ selectionMode: 'exact-glyphs' });
    expect(schoolCandidate?.height).toBeGreaterThan(school.bbox.height);
    expect(result.filter((item) => item.kind === 'school-name')).toHaveLength(1);
    expect(result.filter((item) => item.kind === 'school-seal')).toHaveLength(1);
  });
  it('finds a Government24 staff name split into table-cell glyphs', () => {
    const words = wordsFromLine(['\uD559\uAD50\uC0DD\uD65C\uAE30\uB85D\uBD80', '\uBC1C\uAE09\uBC88\uD638', 'T-2048', '\uB2F4', '\uB2F9', '\uC790', '\uB77C', '\uBC14', '\uC0AC'], 20);
    [3, 4, 5, 6, 7, 8].forEach((index) => {
      words[index].lineId = `table-cell-${index}`;
    });
    const result = detectCandidates(words, [], {
      pageWidth: 1000,
      pageHeight: 1200,
      pageCount: 1,
    });
    expect(result.find((item) => item.kind === 'government-staff')).toMatchObject({
      sourceText: '\uB77C\uBC14\uC0AC',
      selectionMode: 'exact-glyphs',
    });
  });

  it('draws a school-name candidate from selected glyph bounds', () => {
    const [word] = wordsFromLine(['새봄고등학교장']);
    word.bbox = { x: 500, y: 20, width: 120, height: 18 };
    word.glyphs.forEach((glyph, index) => {
      glyph.bbox = { x: 120 + index * 12, y: 20, width: 12, height: 18 };
    });
    const candidate = detectCandidates([word], []).find((item) => item.kind === 'school-name');
    expect(candidate).toMatchObject({ sourceText: '새봄고등학교', selectionMode: 'exact-glyphs' });
    expect(candidate?.x).toBeLessThan(120);
    expect(candidate?.x).toBeGreaterThan(100);
  });

  it('uses the embedded portrait bounds instead of a template position guess', () => {
    const imageBounds = { x: 760, y: 290, width: 145, height: 190 };
    const result = detectCandidates(wordsFromLine(['학교생활기록부']), [], {
      pageWidth: 1000,
      pageHeight: 1400,
      imageBounds: [imageBounds],
    });
    expect(result.find((item) => item.kind === 'photo')).toMatchObject({
      ...imageBounds,
      height: imageBounds.height + 2,
      reason: 'PDF에 포함된 학생 사진 영역',
    });
  });
});

const samplePath = resolve('sample', '4세대 나이스 시스템.pdf');
const describeWithSample = existsSync(samplePath) ? describe : describe.skip;

describeWithSample('4세대 나이스 학교생활기록부 sample', () => {
  it('finds school-record identifiers without treating dates as resident IDs', async () => {
    const documentTask = pdfjs.getDocument({ data: new Uint8Array(readFileSync(samplePath)) });
    const document = await documentTask.promise;
    expect(document.numPages).toBe(19);

    const firstPage = await document.getPage(1);
    const viewport = firstPage.getViewport({ scale: 200 / 72 });
    const words = await extractNativeWordsForPage(firstPage, viewport, 0, pdfjs.Util);
    const candidates = detectCandidates(words, [], {
      pageWidth: viewport.width,
      pageHeight: viewport.height,
    });

    const residentIds = candidates.filter((item) => item.kind === 'resident-id');
    expect(residentIds).toHaveLength(1);
    expect(residentIds[0].sourceText).toMatch(/^\d{6}-[1-8]\d{6}$/);
    expect(candidates.filter((item) => item.kind === 'homeroom-teacher')).toHaveLength(3);
    const outputter = candidates.find((item) => item.kind === 'outputter');
    expect(outputter).toBeDefined();
    const outputterWord = words.find(
      (word) => word.bbox.y > viewport.height * 0.88 && outputter && word.text.includes(outputter.sourceText),
    );
    if (outputter && outputterWord) {
      const start = outputterWord.text.lastIndexOf(outputter.sourceText);
      const characterWidth = outputterWord.bbox.width / outputterWord.text.length;
      const nameX = outputterWord.bbox.x + characterWidth * start;
      expect(outputter.x).toBeLessThan(nameX);
      expect(outputter.x + outputter.width).toBeGreaterThan(nameX + characterWidth * outputter.sourceText.length);
    }
    const studentName = candidates.find((item) => item.kind === 'student-name');
    expect(studentName).toBeDefined();
    const address = candidates.find((item) => item.kind === 'address');
    expect(address).toBeDefined();
    expect(address?.height).toBeGreaterThan(60);
    expect(candidates.some((item) => item.kind === 'photo')).toBe(true);
    expect(candidates.some((item) => item.kind === 'school-name')).toBe(true);
    expect(candidates.some((item) => item.kind === 'class')).toBe(true);
    expect(candidates.some((item) => item.kind === 'student-number')).toBe(true);
    expect(candidates.filter((item) => item.kind === 'resident-id')).toHaveLength(1);

    let outputterPageCount = candidates.some((item) => item.kind === 'outputter') ? 1 : 0;
    let studentNamePageCount = candidates.some((item) => item.kind === 'student-name') ? 1 : 0;
    let residentIdCount = candidates.filter((item) => item.kind === 'resident-id').length;
    for (let pageNumber = 2; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const pageViewport = page.getViewport({ scale: 200 / 72 });
      const pageWords = await extractNativeWordsForPage(page, pageViewport, pageNumber - 1, pdfjs.Util);
      const pageCandidates = detectCandidates(pageWords, [], {
        pageWidth: pageViewport.width,
        pageHeight: pageViewport.height,
      });
      if (outputter && pageCandidates.some((item) => item.kind === 'outputter' && item.sourceText === outputter.sourceText)) {
        outputterPageCount += 1;
      }
      if (studentName && pageCandidates.some((item) => item.kind === 'student-name' && item.sourceText === studentName.sourceText)) {
        studentNamePageCount += 1;
      }
      residentIdCount += pageCandidates.filter((item) => item.kind === 'resident-id').length;
    }

    expect(outputterPageCount).toBe(19);
    expect(studentNamePageCount).toBe(19);
    expect(residentIdCount).toBe(1);

    await documentTask.destroy();
  }, 20_000);
});

describe('geometry and validation', () => {
  it('uses PDF.js preview geometry while retaining MuPDF deletion targets', () => {
    const native = wordsFromLine(['홍길동']);
    native[0].bbox = { x: 700, y: 30, width: 16, height: 2 };
    native[0].glyphs.forEach((glyph, index) => {
      glyph.bbox = { x: 700 + index * 5, y: 30, width: 5, height: 2 };
      glyph.sourceQuad = [10, 20, 15, 20, 10, 20.5, 15, 20.5];
      glyph.canonicalQuad = [10, 20, 15, 20, 10, 20.5, 15, 20.5];
    });
    const rendered = wordsFromLine(['홍길동']);
    rendered[0].lineId = '0-native-rendered-4';
    rendered[0].bbox = { x: 130, y: 440, width: 72, height: 24 };
    rendered[0].glyphs.forEach((glyph, index) => {
      glyph.bbox = { x: 130 + index * 24, y: 440, width: 24, height: 24 };
    });

    const aligned = alignNativeWordsToRenderedLayout(native, rendered);
    expect(aligned[0]).toMatchObject({ bbox: rendered[0].bbox, lineId: rendered[0].lineId });
    expect(aligned[0].glyphs[0]).toMatchObject({ id: native[0].glyphs[0].id, canonicalQuad: native[0].glyphs[0].canonicalQuad, bbox: rendered[0].glyphs[0].bbox });
  });

  it('does not amplify slight source skew into a different rendered row', () => {
    const canonical = canonicalGlyphQuad(
      [400, 700, 410, 700, 401, 710, 411, 710],
      { x: 400, y: 100, width: 10, height: 20 },
      { pdfToCanvas: [1, 0, 0, 1, 0, 0], canvasToPdf: [1, 0, 0, 1, 0, 0] },
    );
    expect(quadBounds(canonical)).toMatchObject({ x: 400, width: 11, y: 100, height: 20 });
  });

  it('round-trips rotated CropBox coordinates through an affine transform', () => {
    const pdfToCanvas: AffineMatrix = [0, 2, 2, 0, -40, -20];
    const canvasToPdf = invertAffine(pdfToCanvas);
    const point: [number, number] = [50, 100];
    const roundTrip = transformPoint(canvasToPdf, transformPoint(pdfToCanvas, point));
    expect(roundTrip[0]).toBeCloseTo(point[0], 8);
    expect(roundTrip[1]).toBeCloseTo(point[1], 8);
  });

  it('keeps MuPDF advance width while using the rendered glyph height', () => {
    const canonical = canonicalGlyphQuad(
      [10, 20, 20, 20, 10, 21, 20, 21],
      { x: 10, y: 8, width: 30, height: 18 },
      { pdfToCanvas: [1, 0, 0, 1, 0, 0], canvasToPdf: [1, 0, 0, 1, 0, 0] },
    );
    expect(quadBounds(canonical)).toMatchObject({ x: 10, width: 10, y: 8, height: 18 });
  });

  it('pairs repeated school names by visual occurrence order', () => {
    const native = [...wordsFromLine(['안산강서고등학교']), ...wordsFromLine(['안산강서고등학교'])];
    native[0].id = 'first';
    native[1].id = 'second';
    native[0].bbox.y = 20;
    native[1].bbox.y = 200;
    const rendered = [...wordsFromLine(['안산강서고등학교']), ...wordsFromLine(['안산강서고등학교'])];
    rendered[0].bbox.y = 40;
    rendered[1].bbox.y = 240;
    rendered[0].lineId = 'rendered-first';
    rendered[1].lineId = 'rendered-second';
    const aligned = alignNativeLayout(native, rendered).words;
    expect(aligned.map((word) => word.lineId)).toEqual(['rendered-first', 'rendered-second']);
  });

  it('detects rectangle intersections', () => {
    expect(rectsOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 9, y: 9, width: 5, height: 5 })).toBe(true);
    expect(rectsOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(false);
  });

  it('sanitizes download names', () => {
    expect(sanitizeDownloadName('신청서:최종.pdf')).toBe('신청서_최종_비식별화.pdf');
  });

  it('validates and deduplicates configured names', () => {
    expect(validateEnteredNames(['홍길동', '홍길동', '김하늘'])).toEqual(['홍길동', '김하늘']);
    expect(() => validateEnteredNames(['가'])).toThrow();
  });

  it('accepts a 32-character search term and rejects a 33-character term', () => {
    const email = 'teacher_record@example.school.kr';
    expect(email).toHaveLength(32);
    expect(validateEnteredNames([` ${email} `])).toEqual([email]);
    expect(() => validateEnteredNames([`${email}r`])).toThrow('32자');
  });
});
