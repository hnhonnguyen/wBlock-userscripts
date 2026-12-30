// Older app releases cannot migrate DeArrow into its own catalog entry yet.
// Keep their opt-in working from the same source; new wBlock disables this shim.
export function cleanerDistribution(slug, source, deArrowSource) {
  if (slug !== 'tube-cleaner') return source;
  const executable = deArrowSource.replace(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/, '');
  return source + '\n(function () {\n' +
    '  if (typeof __wblockTubeCleanerDeArrow !== "object" || !__wblockTubeCleanerDeArrow.enabled || window.__wblockDeArrowDebug) return;\n' +
    '  const __wblockDeArrowSettings = __wblockTubeCleanerDeArrow;\n' + executable + '\n})();\n';
}

// The metadata block goes first so managers find it without scanning the
// ~100 KB vendored Dark Reader line; the adapter still runs after the vendor.
export function darkReaderDistribution(vendor, adapter) {
  const header = adapter.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\n/)[0];
  return `${header}${vendor.trimEnd()}\n${adapter.slice(header.length)}`;
}

const ORT_BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs';

function classicOrtBundle(ort) {
  let source = ort.replace(/import\.meta\.url/g, JSON.stringify(ORT_BUNDLE_URL));
  // onnxruntime-web 1.31 declares a shared 4 GiB WASM memory maximum.
  // iOS WebKit reserves the whole maximum up front and throws RangeError:
  // Out of memory, so cap it and fall back to progressively smaller heaps.
  // VietTiny's int8 model needs well under 128 MiB of heap.
  const sharedMemory = 'new WebAssembly.Memory({initial:256,maximum:65536,shared:!0})';
  if (!source.includes(sharedMemory)) throw new Error('viettiny-reader: ORT shared memory declaration not found');
  const cappedMemory = '(function(){var m=[8192,4096,2048];for(var i=0;i<m.length;i++){' +
    'try{return new WebAssembly.Memory({initial:256,maximum:m[i],shared:!0})}catch(e){}}' +
    'return new WebAssembly.Memory({initial:256,maximum:2048,shared:!0})})()';
  source = source.replace(sharedMemory, cappedMemory);
  const marker = source.lastIndexOf('export{');
  if (marker < 0) throw new Error('viettiny-reader: ORT export block not found');
  const end = source.indexOf('};', marker);
  if (end < 0) throw new Error('viettiny-reader: malformed ORT export block');
  const exports = source.slice(marker + 'export{'.length, end).split(',').map(item => {
    const match = item.trim().match(/^(\S+)\s+as\s+(\S+)$/);
    return match ? `${JSON.stringify(match[2])}:${match[1]}` : `${item.trim()}:${item.trim()}`;
  });
  return `${source.slice(0, marker)}return {${exports.join(',')}};`;
}

// VietTiny's ESM helper files are flattened into one classic closure. The
// app's own userscript body supplies fetch() so downloads can use wBlock's
// CORS-free GM_xmlhttpRequest bridge while keeping the upstream logic intact.
export function vietTinyReaderDistribution({source, ort, g2p, tts, readability, fflate}) {
  const header = source.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\n/)[0];
  const app = source.slice(header.length);
  const g2pClassic = g2p.replace(/^export (async )?(function|class|const)/gm, '$1$2');
  const ttsClassic = tts.replace(/^import .*$/gm, '').replace(/^export (async )?(function|class|const)/gm, '$1$2');
  const ortClassic = classicOrtBundle(ort);
  const fflateLocal = `var fflate = (function () {\nvar module, exports, define, self = {};\n${fflate.trimEnd()}\nreturn self.fflate;\n})();\n` +
    `var gunzipSync = fflate.gunzipSync;\n`;
  return `${header}(function () {\n${readability.trimEnd()}\n\n${fflateLocal}\n` +
    `var createOrt = function () {\n${ortClassic}\n};\n\n` +
    `var createVietTiny = function (fetch) {\n${g2pClassic}\n${ttsClassic}\n` +
    `return { VietTiny: VietTiny, SAMPLE_RATE: SAMPLE_RATE };\n};\n\n` +
    `${app.trim()}\n})();\n`;
}
