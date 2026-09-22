import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';

const directory = resolve('public/paddleocr');
const manifest = JSON.parse(
  await readFile(resolve(directory, 'manifest.json'), 'utf8'),
);
for (const model of manifest.models) {
  const bytes = await readFile(resolve(directory, model.file));
  if (createHash('sha256').update(bytes).digest('hex') !== model.sha256)
    throw new Error(`OCR model checksum mismatch: ${model.file}`);
}
const runtime = JSON.parse(
  await readFile('node_modules/onnxruntime-web/package.json', 'utf8'),
);
if (runtime.version !== manifest.onnxruntimeWeb)
  throw new Error('OCR runtime version differs from the asset manifest.');
for (const name of [
  'ort.wasm.bundle.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
]) {
  await copyFile(
    resolve('node_modules/onnxruntime-web/dist', name),
    resolve(directory, name),
  );
}
// Compile this Worker independently in both dev and production. Vite 8 otherwise
// injects window-only dynamic-import helpers into shared modules in dev Workers.
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'es2022',
    outDir: directory,
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: resolve('lib/paddle.worker.ts'),
      formats: ['es'],
      fileName: () => 'worker.mjs',
    },
    minify: true,
  },
});
console.log('Verified OCR models and prepared the local Worker/WASM assets.');
