import { deploymentAssetPath } from './deployment-path';
import type { OcrPageResult, OcrRequest, OcrResponse } from './ocr-types';

export class PaddleWorkerClient {
  private worker = new Worker(deploymentAssetPath('paddleocr/worker.mjs'), {
    type: 'module',
  });
  private serial = 0;
  private pending?: { reject: (error: Error) => void };

  recognize(
    image: ImageData,
    progress: (message: string) => void,
  ): Promise<OcrPageResult> {
    if (this.pending)
      return Promise.reject(new Error('OCR 작업이 이미 진행 중입니다.'));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.terminate(
            new Error('OCR 처리 시간이 초과되었습니다. 다시 시도해 주세요.'),
          ),
        180_000,
      );
      const finish = () => {
        clearTimeout(timer);
        this.pending = undefined;
      };
      this.pending = {
        reject: (error) => {
          finish();
          reject(error);
        },
      };
      this.worker.onmessage = ({ data }: MessageEvent<OcrResponse>) => {
        if (data.id !== id) return;
        if (data.type === 'progress') progress(data.message);
        else if (data.type === 'result') {
          finish();
          resolve(data.result);
        } else {
          finish();
          reject(new Error(data.message));
        }
      };
      this.worker.onerror = () => {
        finish();
        reject(
          new Error('OCR 실행에 실패했습니다. 이 페이지를 직접 확인해 주세요.'),
        );
      };
      const request: OcrRequest = {
        id,
        image,
        assetBase: new URL(deploymentAssetPath('paddleocr/'), location.origin)
          .href,
      };
      this.worker.postMessage(request, [image.data.buffer]);
    });
  }

  terminate(error = new Error('OCR 작업이 취소되었습니다.')): void {
    this.worker.terminate();
    this.pending?.reject(error);
    this.pending = undefined;
  }
}
