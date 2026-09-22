# 가림PDF

학교생활기록부와 대입전형자료의 개인정보를 브라우저 안에서 찾아 원본 PDF 콘텐츠에서 영구 삭제하는 웹 앱입니다.

- PDF.js로 원본을 미리 봅니다.
- MuPDF.js Worker가 네이티브 글자별 Quad를 추출하고 실제 PDF redaction을 적용합니다.
- 페이지별로 텍스트·스캔·혼합 PDF를 판별하고 필요한 페이지에 브라우저 PaddleOCR을 사용합니다.
- OCR은 300dpi 입력과 한국어 PP-OCRv5 모델을 사용하며, 모델과 WASM은 같은 사이트에서 불러옵니다.
- 표의 반·번호·이름 값 칸은 손글씨를 읽지 못해도 검토 후보로 표시합니다. 불확실한 후보나 OCR 오류가 있는 파일은 자동 일괄 저장을 보류합니다.
- 파일과 탐지 결과는 서버나 브라우저 저장소에 보관하지 않습니다.
- 결과는 회색 가림막이 아니라 선택한 글자가 빠진 빈자리입니다.

## 개발

```bash
npm install
npm test
npx tsc --noEmit
npm run lint
npm run build
```

## 라이선스와 소스

이 저장소 전체는 [AGPL-3.0-or-later](./LICENSE)로 공개됩니다. MuPDF.js를 포함한 외부 구성 요소는 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)를 참고하세요.

공개 서비스: https://garim-pdf.papermbl.chatgpt.site

## OCR 자산과 검증

`public/paddleocr/`의 모델과 실행 파일은 배포에 필요합니다. `npm run ocr:assets`는
고정된 ONNX Runtime 파일을 복사하고 모델 체크섬을 검사합니다. 버전과 원본 주소는
`public/paddleocr/manifest.json`에 기록합니다. 브라우저는 원본 PDF·이미지·OCR 결과를
전송하거나 영구 저장하지 않습니다.

글자 위치는 CTC 인식 위치와 이미지 경계로 정렬하지만 손글씨의 정확한 경계를
항상 보장하지는 않습니다. 값 칸 기반 후보와 불확실한 문자 좌표는 검토 후 저장합니다.
실제 개인정보가 포함된 회귀 샘플과 결과는 Git 제외 `sample/`, `tmp/`에만 둡니다.

Worker는 개발·빌드 전에 독립 모듈로 생성합니다. 생성 파일
`public/paddleocr/worker.mjs`는 Git에서 제외되므로 자산을 직접 복사할 때에도
먼저 `npm run ocr:assets`를 실행하세요. 하위 경로는 기존
`REDACT_PDF_BASE_PATH=/redact-pdf/` 설정을 사용합니다.

표 기반 탐지는 같은 행의 반·번호·이름 라벨과 닫힌 칸 경계가 모두 확인될 때만
동작합니다. OCR 신뢰도, 글자 좌표 확실성, 표 구조 근거를 별도로 기록하며,
읽지 못한 값을 이름으로 추정하지 않습니다. 회전 및 가벼운 기울기를 보정해
칸을 찾지만, 끊어진 표나 심하게 기울어진 문서는 직접 영역을 지정해야 할 수 있습니다.

테스트에는 텍스트·혼합 분류, CTC 글자 정렬, 기울어진 표의 테두리 보존,
Worker 오류·취소·시간 초과, 일괄 저장 보류, 이미지와 숨은 텍스트 삭제가 포함됩니다.
로컬 샘플 테스트는 `sample/새 문서.pdf`와 브라우저 분석 결과
`tmp/scan-diagnosis/paddle-pages.json`이 있을 때 실행하며, 캐시된 OCR 후보를 이용해
페이지별 후보 수와 저장 전후 픽셀을 비교합니다. 실제 모델의 인식 성능은
브라우저에서 새로 분석해 확인해야 합니다.
