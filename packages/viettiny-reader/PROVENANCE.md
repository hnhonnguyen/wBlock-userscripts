# VietTiny Reader vendor provenance

The generated userscript bundles these upstream files:

- `vendor/viettiny-g2p.js` and `vendor/viettiny-tts.js`
  - Source: https://github.com/quzanh1130/VietTiny-TTS (`web/g2p.js`, `web/tts.js`)
  - Commit: `d52da446866f915357a6bcd8a1fb6a180da6a971` (v0.6.1)
  - License: Apache-2.0 (`vendor/LICENSE-Apache-2.0.txt`)
  - Build change: imports/exports are removed so both files run inside one
    userscript closure. `web/g2p.js` and `web/tts.js` are otherwise unchanged.
- `vendor/readability.js`
  - Source: https://github.com/mozilla/readability (`Readability.js`)
  - Package: `@mozilla/readability@0.6.0`
  - License: Apache-2.0 (`vendor/LICENSE-Apache-2.0.txt`)
- `vendor/ort.wasm.bundle.min.mjs`
  - Source: https://www.npmjs.com/package/onnxruntime-web/v/1.31.1
    (`dist/ort.wasm.bundle.min.mjs`)
  - License: MIT (`vendor/LICENSE-MIT-ONNXRuntime.txt`)
  - Build change: `import.meta.url` is replaced with the fixed CDN URL and the
    final `export { ... }` is rewritten to `return { ... }`, so the WASM bundle
    can run as a classic function without a dynamic `import()` or blob URL.

The model and G2P files are downloaded at runtime from
`https://cdn.jsdelivr.net/gh/quzanh1130/VietTiny-TTS@main/` and cached by the
browser. The ONNX Runtime WASM binary is downloaded from
`https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm`.
