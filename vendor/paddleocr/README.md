# PaddleOCR browser inference source

These files are the `models`, `resources`, `runtime/ort` and `utils/common`
sources embedded in the source map of `@paddleocr/paddleocr-js` **0.4.2**.
Upstream: https://github.com/PaddlePaddle/PaddleOCR/tree/main/paddleocr-js
Copyright 2026 PaddlePaddle Authors. Apache-2.0 (see LICENSE).

Local modifications:

- `models/rec.ts`: retain CTC character emission positions and confidence,
  compensating for recognition batch padding and resized crop width. These
  positions are estimates, not measured character boxes.
- `models/common.ts`, `models/det.ts`, `models/rec.ts`: use the OpenCV package's
  existing TypeScript declarations, with a narrow cast for RotatedRect.points.
- `runtime/ort.ts`: load the pinned, same-origin standalone WASM runtime,
  avoiding the window-only Vite development client in workers; skip GPU probing
  for WASM.

The app-owned crop transforms, raster boundary checks, form-cell detection,
worker protocol and PDF adapters live in `lib/`. Do not overwrite the local
changes with an upstream upgrade without running the OCR regression suite.
