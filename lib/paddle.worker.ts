import { PaddleEngine } from './paddle-engine';
import type { OcrRequest, OcrResponse } from './ocr-types';

let engine: PaddleEngine | undefined;
let initialization: Promise<void> | undefined;
const send = (message: OcrResponse) => self.postMessage(message);
self.onmessage = async (event: MessageEvent<OcrRequest>) => {
  const { id, image, assetBase } = event.data;
  try {
    if (!engine) engine = new PaddleEngine();
    if (event.data.type === 'match-form') {
      await engine.initializeCv();
      send({ id, type: 'matched-form', match: engine.matchForm(image, event.data.template) });
    } else {
      if (!initialization) {
        send({
          id,
          type: 'progress',
          message: '한국어 PaddleOCR 모델을 준비하고 있어요.',
        });
        initialization = engine.initialize(assetBase);
      }
      await initialization;
      const result = await engine.recognize(image, (message) =>
        send({ id, type: 'progress', message }),
      );
      send({ id, type: 'result', result });
    }
  } catch {
    // Do not include model output, document text, or image data in diagnostic errors.
    send({
      id,
      type: 'error',
      message:
        'PaddleOCR 처리를 완료하지 못했습니다. 다시 시도하거나 영역을 직접 지정해 주세요.',
    });
    await engine?.dispose().catch(() => undefined);
    engine = undefined;
    initialization = undefined;
  }
};
