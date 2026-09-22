# Third-party notices

가림PDF is distributed under the GNU Affero General Public License v3.0 or later.

## MuPDF.js

- Package: `mupdf` 1.28.0
- Copyright: Artifex Software, Inc. and MuPDF contributors
- License: AGPL-3.0-or-later
- Source: https://mupdf.com/ and https://cgit.ghostscript.com/mupdf.git/

MuPDF.js runs locally in a dedicated browser Web Worker. PDF bytes are transferred only between the page and that local Worker.

Other JavaScript packages retain their respective licenses. Their package metadata and complete dependency versions are recorded in `package-lock.json`.

## PaddleOCR / OpenCV / ONNX Runtime

- PaddleOCR.js 0.4.2: Copyright 2026 PaddlePaddle Authors, Apache-2.0.
  Adapted inference sources and modification notes are in `vendor/paddleocr/`.
- PP-OCRv5_mobile_det and korean_PP-OCRv5_mobile_rec: PaddlePaddle,
  Apache-2.0. Official ONNX archives and their SHA-256 hashes are listed in
  `public/paddleocr/manifest.json`.
- OpenCV.js 4.10.0: OpenCV contributors, Apache-2.0; distributed through
  `@techstark/opencv-js` 4.10.0-release.1.
- ONNX Runtime Web 1.22.0: Copyright Microsoft Corporation, MIT.
  The standalone WASM runtime is served from `public/paddleocr/` unchanged.

All OCR inference runs in a local browser Worker. Model downloads contain no
user documents, images or recognition results.
