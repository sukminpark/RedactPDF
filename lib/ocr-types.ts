import type { CanvasRect, PdfQuad } from './redaction';

export type PageContentType = 'text' | 'scan' | 'mixed' | 'unknown';
export interface RecognizedCharacter {
  text: string;
  score: number;
  quad: PdfQuad;
  certain: boolean;
}
export interface RecognizedLine {
  text: string;
  score: number;
  quad: PdfQuad;
  characters: RecognizedCharacter[];
}
export interface FormValue {
  kind: 'class' | 'student-number' | 'student-name';
  label: string;
  bounds: CanvasRect;
  text?: string;
}
export interface OcrPageResult {
  width: number;
  height: number;
  lines: RecognizedLine[];
  fields: FormValue[];
}
export type OcrRequest = { id: number; image: ImageData; assetBase: string };
export type OcrResponse =
  | { id: number; type: 'progress'; message: string }
  | { id: number; type: 'result'; result: OcrPageResult }
  | { id: number; type: 'error'; message: string };
