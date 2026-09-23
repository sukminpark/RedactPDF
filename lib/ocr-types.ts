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
  labelBounds?: CanvasRect;
  evidence?: 'direct' | 'repeated-template';
  text?: string;
}

export interface FormTemplate {
  width: number;
  height: number;
  fields: Array<{
    kind: FormValue['kind'];
    label: string;
    bounds: CanvasRect;
    labelBounds: CanvasRect;
    pattern: Uint8Array;
  }>;
}
export interface FormMatch {
  fields: FormValue[];
  score: number;
}
export interface OcrPageResult {
  width: number;
  height: number;
  lines: RecognizedLine[];
  fields: FormValue[];
  formHint?: boolean;
}
export type OcrRequest =
  | { id: number; type: 'recognize'; image: ImageData; assetBase: string }
  | { id: number; type: 'match-form'; image: ImageData; assetBase: string; template: FormTemplate };
export type OcrResponse =
  | { id: number; type: 'progress'; message: string }
  | { id: number; type: 'result'; result: OcrPageResult }
  | { id: number; type: 'matched-form'; match: FormMatch }
  | { id: number; type: 'error'; message: string };
