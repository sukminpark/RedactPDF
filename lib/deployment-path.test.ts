import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('same-origin deployment assets', () => {
  it.each([
    ['/', '/paddleocr/worker.mjs'],
    ['/redact-pdf/', '/redact-pdf/paddleocr/worker.mjs'],
  ])('uses the configured base %s', async (base, expected) => {
    vi.stubGlobal('__APP_BASE_PATH__', base);
    vi.resetModules();
    const { deploymentAssetPath } = await import('./deployment-path');
    expect(deploymentAssetPath('paddleocr/worker.mjs')).toBe(expected);
    expect(deploymentAssetPath('/paddleocr/korean_PP-OCRv5_mobile_rec.tar'))
      .toBe(expected.replace('worker.mjs', 'korean_PP-OCRv5_mobile_rec.tar'));
  });
});
