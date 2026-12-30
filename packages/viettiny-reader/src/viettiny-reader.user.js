// ==UserScript==
// @name         VietTiny Reader
// @namespace    com.skula.wblock
// @version      0.2.2
// @description  Reads news articles aloud with the on-device VietTiny-TTS Vietnamese voice model, with speed control, automatic on-device model caching, and iOS background playback.
// @description:vi  Đọc báo bằng giọng nói tiếng Việt VietTiny-TTS chạy ngay trên thiết bị, tự lưu model vào bộ nhớ máy, chỉnh tốc độ và nghe nền trên iOS.
// @author       hnhonnguyen
// @match        http://*/*
// @match        https://*/*
// @noframes
// @run-at       document-idle
// @inject-into  content
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      cdn.jsdelivr.net
// @homepageURL  https://github.com/hnhonnguyen/wBlock-userscripts
// @downloadURL  https://raw.githubusercontent.com/hnhonnguyen/wBlock-userscripts/main/packages/viettiny-reader/dist/viettiny-reader.user.js
// @updateURL    https://raw.githubusercontent.com/hnhonnguyen/wBlock-userscripts/main/packages/viettiny-reader/dist/viettiny-reader.meta.js
// ==/UserScript==

(function () {
    'use strict';

    if (window.top !== window.self) return;
    if (document.getElementById('wblock-viettiny-reader')) return;

    var HOST_ID = 'wblock-viettiny-reader';
    var AUDIO_ID = 'wblock-viettiny-audio';
    var STORAGE_VOICE = 'wblock.viettinyReader.voice';
    var STORAGE_SPEED = 'wblock.viettinyReader.speed';
    var ASSET_CDN = 'https://cdn.jsdelivr.net/gh/quzanh1130/VietTiny-TTS@main/';
    var ORT_WASM_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm';
    var VIRTUAL_BASE = 'viettiny:///';
    var MODEL_VERSION = '?v=0.6';
    var SAMPLE_RATE = 24000;
    var IS_IOS = /iP(?:hone|ad|od)/i.test(navigator.platform || '') ||
        /iP(?:hone|ad|od)/i.test(navigator.userAgent || '') ||
        (/Mac/i.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
    var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

    var VOICES = [
        ['ngoc_huyen', 'Ngọc Huyền · Nữ · Bắc'],
        ['truc_ly', 'Trúc Ly · Nữ · Bắc'],
        ['mai_anh', 'Mai Anh · Nữ · Bắc'],
        ['doan_trang', 'Đoan Trang · Nữ · Bắc'],
        ['quynh_anh', 'Quỳnh Anh · Nữ · Bắc'],
        ['ngoc_linh', 'Ngọc Linh · Nữ · Bắc'],
        ['hai_dang', 'Hải Đăng · Nam · Bắc'],
        ['minh_duc', 'Minh Đức · Nam · Bắc'],
        ['thien_minh', 'Thiện Minh · Nam · Bắc'],
        ['adam_bua', 'Adam bựa · Nam · Bắc'],
        ['thien_tam_duc', 'Thiền Tâm Đức · Nam · Bắc'],
        ['pham_tuyen', 'Phạm Tuyên · Nam · Bắc'],
        ['xuan_vinh', 'Xuân Vĩnh · Nam · Bắc'],
        ['thanh_binh', 'Thanh Bình · Nam · Bắc'],
        ['quoc_tuan', 'Quốc Tuấn · Nam · Bắc'],
        ['quang_son', 'Quang Sơn · Nam · Trung'],
        ['ngoc_tran', 'Ngọc Trân · Nữ · Trung'],
        ['thai_son', 'Thái Sơn · Nam · Nam'],
        ['minh_triet', 'Minh Triết · Nam · Nam'],
        ['duc_tri', 'Đức Trí · Nam · Nam'],
        ['thuc_doan', 'Thục Đoan · Nữ · Nam'],
        ['thuy_dung', 'Thùy Dung · Nữ · Nam'],
        ['my_duyen', 'Mỹ Duyên · Nữ · Nam'],
        ['kim_thanh', 'Kim Thanh · Nữ · Nam']
    ];

    function readStored(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                var shared = GM_getValue(key, null);
                if (shared !== null && typeof shared !== 'undefined') return shared;
            }
        } catch (e) { /* Storage is optional. */ }
        try {
            var local = localStorage.getItem(key);
            if (local !== null) return JSON.parse(local);
        } catch (e) { /* Storage is optional. */ }
        return fallback;
    }

    function writeStored(key, value) {
        try { if (typeof GM_setValue === 'function') GM_setValue(key, value); } catch (e) { /* ignore */ }
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
    }

    function resolveAssetUrl(rawUrl) {
        var url = String(rawUrl);
        if (url.indexOf(VIRTUAL_BASE) !== 0) return url;
        var rest = url.slice(VIRTUAL_BASE.length);
        var query = '';
        var q = rest.indexOf('?');
        if (q >= 0) {
            query = rest.slice(q);
            rest = rest.slice(0, q);
        }
        var rel;
        if (rest === 'viettiny_int8.onnx' || rest === 'viettiny_rhythm.onnx' ||
            rest === 'vocab.json' || rest.indexOf('voices/') === 0) {
            rel = 'models/viettiny/' + rest;
        } else {
            rel = 'web/' + rest;
        }
        return ASSET_CDN + rel + query;
    }

    function gmRequestBytes(url) {
        return new Promise(function (resolve, reject) {
            if (typeof GM_xmlhttpRequest !== 'function') {
                reject(new Error('wBlock GM_xmlhttpRequest bridge unavailable'));
                return;
            }
            GM_xmlhttpRequest({
                method: 'GET',
                url: url,
                responseType: 'arraybuffer',
                onload: function (response) {
                    var status = Number(response && response.status) || 0;
                    var body = response && response.response;
                    if ((status >= 200 && status < 300) || (status === 0 && body)) {
                        resolve(body);
                    } else {
                        reject(new Error('HTTP ' + status + ': ' + url));
                    }
                },
                onerror: function () { reject(new Error('Không tải được: ' + url)); },
                ontimeout: function () { reject(new Error('Hết thời gian tải: ' + url)); }
            });
        });
    }

    // Prefer the browser's network stack so Safari's shared HTTP cache can
    // reuse jsDelivr's versioned files across sites. Fall back to wBlock's
    // CORS/CSP-free bridge when a site blocks fetch().
    function requestBytes(url) {
        if (typeof fetch === 'function') {
            return fetch(url, { cache: 'force-cache', credentials: 'omit' }).then(function (response) {
                if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + url);
                return response.arrayBuffer();
            }).catch(function (error) {
                if (typeof GM_xmlhttpRequest === 'function') return gmRequestBytes(url);
                throw error;
            });
        }
        return gmRequestBytes(url);
    }

    function toArrayBuffer(body) {
        if (body instanceof ArrayBuffer) return body;
        if (body && body.buffer instanceof ArrayBuffer) {
            return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
        }
        throw new Error('Dữ liệu tải về không phải nhị phân.');
    }

    var ASSET_CACHE_NAME = 'wblock-viettiny-reader-assets-v1';
    var persistentCachePromise = null;
    function openAssetCache() {
        if (typeof window.caches === 'undefined') return Promise.resolve(null);
        if (!persistentCachePromise) {
            persistentCachePromise = window.caches.open(ASSET_CACHE_NAME).catch(function () {
                persistentCachePromise = null;
                return null;
            });
        }
        return persistentCachePromise;
    }

    function readCachedAsset(url) {
        return openAssetCache().then(function (cache) {
            if (!cache) return null;
            return cache.match(url).then(function (response) {
                return response ? response.arrayBuffer() : null;
            });
        }).catch(function () { return null; });
    }

    function writeCachedAsset(url, buffer) {
        openAssetCache().then(function (cache) {
            if (!cache) return;
            return cache.put(url, new Response(buffer.slice(0), {
                status: 200,
                headers: { 'Content-Type': 'application/octet-stream' }
            }));
        }).catch(function () { /* Cache is best-effort. */ });
    }

    var assetCache = {};
    function getAssetBuffer(url) {
        if (!assetCache[url]) {
            assetCache[url] = readCachedAsset(url).then(function (cached) {
                if (cached) return cached;
                return requestBytes(url).then(toArrayBuffer).then(function (buffer) {
                    writeCachedAsset(url, buffer);
                    return buffer;
                });
            }).catch(function (error) {
                delete assetCache[url];
                throw error;
            });
        }
        return assetCache[url];
    }

    function fetchAsset(rawUrl) {
        var url = resolveAssetUrl(rawUrl);
        return getAssetBuffer(url).then(function (buffer) {
            if (url.indexOf('lexicon.txt.gz') >= 0) {
                var bytes = new Uint8Array(buffer);
                if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
                    var unpacked = gunzipSync(bytes);
                    return new Response(unpacked.buffer, { status: 200 });
                }
            }
            return new Response(buffer, { status: 200 });
        });
    }

    var wasmBytesPromise = null;
    function loadWasmBytes() {
        if (!wasmBytesPromise) {
            wasmBytesPromise = getAssetBuffer(ORT_WASM_URL).catch(function (error) {
                wasmBytesPromise = null;
                throw error;
            });
        }
        return wasmBytesPromise;
    }

    function essentialAssetUrls() {
        return [
            ORT_WASM_URL,
            resolveAssetUrl(VIRTUAL_BASE + 'viettiny_int8.onnx' + MODEL_VERSION),
            resolveAssetUrl(VIRTUAL_BASE + 'viettiny_rhythm.onnx' + MODEL_VERSION),
            resolveAssetUrl(VIRTUAL_BASE + 'vocab.json' + MODEL_VERSION),
            resolveAssetUrl(VIRTUAL_BASE + 'lexicon.txt.gz'),
            resolveAssetUrl(VIRTUAL_BASE + 'letters.onnx')
        ];
    }

    function hasCachedEngine() {
        return openAssetCache().then(function (cache) {
            if (!cache) return false;
            return Promise.all(essentialAssetUrls().map(function (url) {
                return cache.match(url).then(function (response) { return !!response; });
            })).then(function (found) {
                return found.every(Boolean);
            });
        }).catch(function () { return false; });
    }

    function prefetchModelAssets() {
        [
            VIRTUAL_BASE + 'viettiny_int8.onnx' + MODEL_VERSION,
            VIRTUAL_BASE + 'viettiny_rhythm.onnx' + MODEL_VERSION,
            VIRTUAL_BASE + 'vocab.json' + MODEL_VERSION,
            VIRTUAL_BASE + 'lexicon.txt.gz',
            VIRTUAL_BASE + 'letters.onnx'
        ].forEach(function (url) {
            fetchAsset(url).catch(function () { /* Reported by the real load. */ });
        });
    }

    var enginePromise = null;
    function loadEngine(onProgress) {
        if (enginePromise) return enginePromise;
        enginePromise = (async function () {
            var cached = await hasCachedEngine();
            if (onProgress) onProgress(cached ? 'Đang nạp giọng đọc đã lưu trên máy…' : 'Đang tải VietTiny (~13 MB, lần đầu)…');
            prefetchModelAssets();
            var ort = createOrt();
            ort.env.wasm.numThreads = 1;
            ort.env.logLevel = 'error';
            ort.env.wasm.wasmBinary = new Uint8Array(await loadWasmBytes());
            if (onProgress) onProgress('Đang khởi động giọng đọc…');
            var viettiny = createVietTiny(fetchAsset);
            var tts = await viettiny.VietTiny.load(ort, { base: VIRTUAL_BASE });
            return { tts: tts, sampleRate: viettiny.SAMPLE_RATE || SAMPLE_RATE };
        })().catch(function (error) {
            enginePromise = null;
            wasmBytesPromise = null;
            throw error;
        });
        return enginePromise;
    }

    function cleanText(value) {
        return String(value || '')
            .replace(/\u00a0/g, ' ')
            .replace(/\r/g, '\n')
            .replace(/[ \t\f\v]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{2,}/g, '\n')
            .replace(/^\s+|\s+$/g, '');
    }

    function cleanTitle(value) {
        return cleanText(value).replace(/\s+/g, ' ').trim();
    }

    function extractArticle() {
        var clone = document.cloneNode(true);
        var clonedHost = clone.getElementById ? clone.getElementById(HOST_ID) : null;
        if (clonedHost) clonedHost.remove();
        var clonedAudio = clone.getElementById ? clone.getElementById(AUDIO_ID) : null;
        if (clonedAudio) clonedAudio.remove();

        var article = null;
        try {
            article = new Readability(clone, { charThreshold: 120 }).parse();
        } catch (e) { /* Fall back to simple extraction. */ }

        var title = cleanTitle((article && article.title) || document.title || '');
        var text = cleanText(article && article.textContent ? article.textContent : '');

        if (text.length < 120) {
            var candidates = document.querySelectorAll(
                'article, main, [role="main"], .article-body, .article-content, .content-detail, ' +
                '.detail-content, .entry-content, .post-content, .fck_detail, #contentdetail, #article-body'
            );
            var best = '';
            for (var i = 0; i < candidates.length; i++) {
                var candidate = cleanText(candidates[i].innerText || candidates[i].textContent || '');
                if (candidate.length > best.length) best = candidate;
            }
            if (best.length < 120 && document.body) {
                best = cleanText(document.body.innerText || document.body.textContent || '');
            }
            if (best.length > text.length) text = best;
        }

        var heading = document.querySelector('h1');
        if (!title && heading) title = cleanTitle(heading.innerText || heading.textContent || '');

        return { title: title, text: text };
    }

    function splitLongSentence(sentence, maxLength) {
        var parts = [];
        var rest = sentence.trim();
        while (rest.length > maxLength) {
            var cut = rest.lastIndexOf(', ', maxLength);
            if (cut < maxLength * 0.45) cut = rest.lastIndexOf(' ', maxLength);
            if (cut < maxLength * 0.45) cut = maxLength;
            parts.push(rest.slice(0, cut).trim());
            rest = rest.slice(cut).replace(/^[, ]+/, '').trim();
        }
        if (rest) parts.push(rest);
        return parts;
    }

    function splitForSpeech(text) {
        var chunks = [];
        var paragraphs = cleanText(text).split(/\n+/);
        for (var p = 0; p < paragraphs.length; p++) {
            var paragraph = paragraphs[p].trim();
            if (!paragraph) continue;
            var sentences = paragraph.replace(/([.!?…]+)\s+/g, '$1\n').split('\n');
            var current = '';
            for (var i = 0; i < sentences.length; i++) {
                var pieces = sentences[i].trim().length > 360 ?
                    splitLongSentence(sentences[i], 360) : [sentences[i].trim()];
                for (var j = 0; j < pieces.length; j++) {
                    var piece = pieces[j];
                    if (!piece || !/\p{L}|\p{N}/u.test(piece)) continue;
                    if (current && current.length + piece.length + 1 > 380) {
                        chunks.push(current);
                        current = '';
                    }
                    current = current ? current + ' ' + piece : piece;
                }
            }
            if (current) chunks.push(current);
        }
        return chunks;
    }

    function buildUi() {
        var host = document.createElement('div');
        host.id = HOST_ID;
        var shadow;
        try {
            shadow = host.attachShadow({ mode: 'open' });
        } catch (e) {
            host.id = HOST_ID;
            shadow = host;
        }
        var voiceOptions = VOICES.map(function (voice) {
            return '<option value="' + voice[0] + '">' + voice[1] + '</option>';
        }).join('');
        var speedOptions = SPEEDS.map(function (speed) {
            return '<option value="' + speed + '">' + speed + '×</option>';
        }).join('');
        shadow.innerHTML =
            '<style>' +
            ':host{all:initial}' +
            '#root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
            '#fab{position:fixed;right:16px;bottom:calc(18px + env(safe-area-inset-bottom));z-index:2147483647;' +
            'border:0;border-radius:999px;padding:11px 15px;background:#d9480f;color:#fff;font:600 14px/1.1 inherit;' +
            'box-shadow:0 6px 20px rgba(0,0,0,.28);cursor:pointer;-webkit-tap-highlight-color:transparent}' +
            '#fab:active{transform:scale(.97)}' +
            '#panel{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));' +
            'margin:0 auto;max-width:460px;z-index:2147483647;box-sizing:border-box;padding:13px;' +
            'border-radius:16px;background:#141821;color:#f3f5f8;box-shadow:0 12px 36px rgba(0,0,0,.42);' +
            'font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
            '#panel[hidden],#fab[hidden]{display:none!important}' +
            '.head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}' +
            '.brand{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#ffb08f}' +
            '#close{border:0;background:transparent;color:#aeb6c4;font-size:22px;line-height:1;padding:0 4px;cursor:pointer}' +
            '#title{font-size:15px;font-weight:650;margin-bottom:5px;display:-webkit-box;-webkit-line-clamp:2;' +
            '-webkit-box-orient:vertical;overflow:hidden}' +
            '#status{font-size:13px;color:#b8c0ce;min-height:36px;white-space:pre-wrap;overflow-wrap:anywhere}' +
            '.row{display:flex;align-items:center;gap:8px;margin-top:10px}' +
            '.row button{border:0;border-radius:10px;padding:10px 12px;font:600 14px/1 inherit;cursor:pointer;' +
            '-webkit-tap-highlight-color:transparent}' +
            '#toggle{flex:1;background:#d9480f;color:#fff}' +
            '#toggle:disabled{opacity:.55;cursor:default}' +
            '#stop{background:#2a3140;color:#f3f5f8}' +
            '#stop:disabled{opacity:.4}' +
            '#voice,#speed{min-width:0;border:1px solid #343d4f;border-radius:10px;padding:9px 8px;' +
            'background:#1c2230;color:#f3f5f8;font:13px/1.2 inherit}' +
            '#voice{flex:1}' +
            '#speed{width:78px;flex:none}' +
            '</style>' +
            '<div id="root">' +
            '<button id="fab" type="button" aria-label="Đọc báo bằng VietTiny">🔊 Đọc báo</button>' +
            '<div id="panel" hidden>' +
            '<div class="head"><span class="brand">VietTiny Reader</span>' +
            '<button id="close" type="button" aria-label="Đóng">×</button></div>' +
            '<div id="title"></div>' +
            '<div id="status" role="status" aria-live="polite"></div>' +
            '<div class="row">' +
            '<button id="toggle" type="button">▶ Đọc</button>' +
            '<button id="stop" type="button" disabled>■ Dừng</button>' +
            '</div>' +
            '<div class="row">' +
            '<select id="voice" aria-label="Giọng đọc">' + voiceOptions + '</select>' +
            '<select id="speed" aria-label="Tốc độ đọc">' + speedOptions + '</select>' +
            '</div>' +
            '</div></div>';

        var refs = {
            host: host,
            fab: shadow.getElementById('fab'),
            panel: shadow.getElementById('panel'),
            close: shadow.getElementById('close'),
            title: shadow.getElementById('title'),
            status: shadow.getElementById('status'),
            toggle: shadow.getElementById('toggle'),
            stop: shadow.getElementById('stop'),
            voice: shadow.getElementById('voice'),
            speed: shadow.getElementById('speed')
        };
        (document.body || document.documentElement).appendChild(host);
        return refs;
    }

    var ui = buildUi();
    var state = 'idle';
    var runId = 0;
    var audioContext = null;
    var audioOutput = null;
    var audioElement = null;
    var playbackItems = [];
    var playbackEnd = 0;
    var playbackRate = 1;
    var currentArticle = null;
    var savedAudioSessionType = null;

    var savedVoice = String(readStored(STORAGE_VOICE, 'ngoc_huyen') || 'ngoc_huyen');
    var knownVoice = VOICES.some(function (voice) { return voice[0] === savedVoice; });
    ui.voice.value = knownVoice ? savedVoice : 'ngoc_huyen';

    var savedSpeed = Number(readStored(STORAGE_SPEED, 1));
    if (!SPEEDS.some(function (speed) { return Math.abs(speed - savedSpeed) < 0.001; })) savedSpeed = 1;
    playbackRate = savedSpeed;
    ui.speed.value = String(savedSpeed);

    function currentVoice() {
        return ui.voice.value || 'ngoc_huyen';
    }

    function setStatus(text) {
        ui.status.textContent = text || '';
    }

    function setToggle(label, disabled) {
        ui.toggle.textContent = label;
        ui.toggle.disabled = !!disabled;
    }

    function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function makeAudioContext() {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) throw new Error('Trình duyệt không hỗ trợ Web Audio.');
        try {
            return new Ctx({ sampleRate: SAMPLE_RATE });
        } catch (e) {
            return new Ctx();
        }
    }

    function setMediaPlaybackState(value) {
        if (!('mediaSession' in navigator)) return;
        try { navigator.mediaSession.playbackState = value; } catch (e) { /* ignore */ }
    }

    function updateMediaMetadata(article) {
        if (!('mediaSession' in navigator)) return;
        try {
            var MediaMetadataCtor = window.MediaMetadata;
            if (!MediaMetadataCtor) return;
            navigator.mediaSession.metadata = new MediaMetadataCtor({
                title: (article && article.title) || 'Bài viết',
                artist: 'VietTiny Reader',
                album: location.hostname || ''
            });
        } catch (e) { /* ignore */ }
    }

    function setupMediaSession() {
        if (!('mediaSession' in navigator) || !navigator.mediaSession.setActionHandler) return;
        var handlers = {
            play: function () {
                if (state === 'paused') togglePlayback();
                else if (state === 'idle' || state === 'finished' || state === 'error') startReading();
            },
            pause: function () {
                if (state === 'playing') togglePlayback();
            },
            stop: function () {
                stopPlayback();
                setStatus('Đã dừng.');
            }
        };
        Object.keys(handlers).forEach(function (action) {
            try { navigator.mediaSession.setActionHandler(action, handlers[action]); } catch (e) { /* ignore */ }
        });
    }

    function activateAudioSession() {
        try {
            if (!navigator.audioSession) return;
            if (savedAudioSessionType === null) savedAudioSessionType = navigator.audioSession.type || 'auto';
            navigator.audioSession.type = 'playback';
        } catch (e) { /* ignore */ }
    }

    function restoreAudioSession() {
        try {
            if (!navigator.audioSession || savedAudioSessionType === null) return;
            navigator.audioSession.type = savedAudioSessionType;
            savedAudioSessionType = null;
        } catch (e) { /* ignore */ }
    }

    function ensureAudioElement() {
        var existing = document.getElementById(AUDIO_ID);
        if (existing) {
            audioElement = existing;
            return existing;
        }
        var element = document.createElement('audio');
        element.id = AUDIO_ID;
        element.setAttribute('playsinline', '');
        element.preload = 'auto';
        element.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1;';
        element.addEventListener('pause', function () {
            if (state !== 'playing' || audioElement !== element || !element.srcObject) return;
            setTimeout(function () {
                if (state === 'playing' && audioElement === element && element.paused) {
                    try {
                        var retry = element.play();
                        if (retry && retry.catch) retry.catch(function () { /* ignore */ });
                    } catch (e) { /* ignore */ }
                }
            }, 120);
        });
        (document.body || document.documentElement).appendChild(element);
        audioElement = element;
        return element;
    }

    function unlockAudio(context) {
        try {
            if (context.state === 'suspended') {
                var resumed = context.resume();
                if (resumed && resumed.catch) resumed.catch(function () { /* ignore */ });
            }
            var silent = context.createBuffer(1, 1, SAMPLE_RATE);
            var source = context.createBufferSource();
            source.buffer = silent;
            source.connect(audioOutput || context.destination);
            source.start(0);
        } catch (e) { /* Web Audio is best-effort until playback. */ }
    }

    function setupAudio() {
        var context = makeAudioContext();
        audioContext = context;
        activateAudioSession();
        audioOutput = context.createGain();
        if (IS_IOS) {
            var streamDestination = context.createMediaStreamDestination();
            audioOutput.connect(streamDestination);
            var element = ensureAudioElement();
            try { element.srcObject = streamDestination.stream; } catch (e) { /* ignore */ }
            try {
                var playing = element.play();
                if (playing && playing.catch) playing.catch(function () {
                    try { audioOutput.connect(context.destination); } catch (e) { /* ignore */ }
                });
            } catch (e) {
                try { audioOutput.connect(context.destination); } catch (err) { /* ignore */ }
            }
        } else {
            audioOutput.connect(context.destination);
        }
        unlockAudio(context);
        return context;
    }

    function closeAudio() {
        var element = audioElement;
        audioElement = null;
        if (element) {
            try { element.pause(); element.srcObject = null; } catch (e) { /* ignore */ }
        }
        if (audioContext) {
            try { audioContext.onstatechange = null; audioContext.close(); } catch (e) { /* ignore */ }
        }
        audioContext = null;
        audioOutput = null;
        playbackItems = [];
        playbackEnd = 0;
        restoreAudioSession();
    }

    function addSource(context, buffer, startAt, offset, rate) {
        var source = context.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        source.connect(audioOutput || context.destination);
        source.start(startAt, offset || 0);
        var remaining = Math.max(0, buffer.duration - (offset || 0));
        var item = {
            source: source,
            buffer: buffer,
            startAt: startAt,
            endAt: startAt + remaining / rate,
            rate: rate
        };
        playbackItems.push(item);
        return item;
    }

    function scheduleChunk(context, audio, earliest) {
        var buffer = context.createBuffer(1, audio.length, SAMPLE_RATE);
        if (buffer.copyToChannel) buffer.copyToChannel(audio, 0);
        else buffer.getChannelData(0).set(audio);
        var now = context.currentTime;
        var startAt = Math.max(earliest, now + 0.04);
        var item = addSource(context, buffer, startAt, 0, playbackRate);
        if (playbackItems.length > 96) {
            playbackItems = playbackItems.filter(function (entry) { return entry.endAt > now - 0.3; });
        }
        return item.endAt;
    }

    function applyPlaybackRate(nextRate) {
        playbackRate = nextRate;
        if (!audioContext || !playbackItems.length || (state !== 'playing' && state !== 'paused')) return;
        var context = audioContext;
        var now = context.currentTime;
        var replay = [];
        var items = playbackItems.slice().sort(function (a, b) { return a.startAt - b.startAt; });
        playbackItems = [];
        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            if (item.endAt <= now) continue;
            var elapsed = Math.max(0, now - item.startAt);
            var offset = elapsed * item.rate;
            if (offset < item.buffer.duration) replay.push({ buffer: item.buffer, offset: offset });
            try { item.source.stop(); } catch (e) { /* already stopped */ }
            try { item.source.disconnect(); } catch (e) { /* ignore */ }
        }
        var at = now + 0.05;
        for (var j = 0; j < replay.length; j++) {
            var part = replay[j];
            var entry = addSource(context, part.buffer, at, part.offset, nextRate);
            at = entry.endAt;
        }
        playbackEnd = at;
    }

    async function waitWhilePaused(id) {
        while (id === runId && state === 'paused') await sleep(100);
    }

    async function playChunks(engine, chunks, id) {
        var context = audioContext;
        state = 'playing';
        setMediaPlaybackState('playing');
        setToggle('⏸ Tạm dừng', false);
        ui.stop.disabled = false;
        playbackItems = [];
        playbackEnd = 0;

        context.onstatechange = function () {
            if (id !== runId || state !== 'playing' || context.state === 'running') return;
            try {
                var resumed = context.resume();
                if (resumed && resumed.catch) resumed.catch(function () { /* ignore */ });
            } catch (e) { /* ignore */ }
        };

        for (var i = 0; i < chunks.length; i++) {
            if (id !== runId) return;
            await waitWhilePaused(id);
            if (id !== runId) return;
            setStatus('Đang đọc ' + (i + 1) + '/' + chunks.length + ' đoạn…');

            var stream = engine.tts.stream(chunks[i], currentVoice());
            for await (var audio of stream) {
                if (id !== runId) return;
                await waitWhilePaused(id);
                if (id !== runId) return;
                if (!audio || !audio.length) continue;
                playbackEnd = scheduleChunk(context, audio, playbackEnd);
                while (id === runId && playbackEnd - context.currentTime > 4.0) {
                    await sleep(120);
                    await waitWhilePaused(id);
                }
            }
        }

        while (id === runId && context.currentTime < playbackEnd - 0.04) {
            await sleep(150);
        }
        if (id !== runId) return;
        state = 'finished';
        setMediaPlaybackState('none');
        setStatus('Đã đọc xong bài viết.');
        setToggle('▶ Đọc lại', false);
        ui.stop.disabled = true;
        closeAudio();
    }

    function failPlayback(id, error) {
        if (id !== runId) return;
        state = 'error';
        setMediaPlaybackState('none');
        closeAudio();
        setStatus('Lỗi: ' + (error && error.message ? error.message : String(error)));
        setToggle('▶ Thử lại', false);
        ui.stop.disabled = true;
    }

    function stopPlayback() {
        runId++;
        state = 'idle';
        setMediaPlaybackState('none');
        closeAudio();
        setToggle('▶ Đọc', false);
        ui.stop.disabled = true;
    }

    function startReading() {
        var id = ++runId;
        state = 'loading';
        setMediaPlaybackState('none');
        closeAudio();
        setToggle('⏳ Đang tải…', true);
        ui.stop.disabled = false;

        var article;
        try {
            article = extractArticle();
        } catch (e) {
            failPlayback(id, e);
            return;
        }
        currentArticle = article;
        ui.title.textContent = article.title || 'Bài viết';

        var speechText = article.text;
        if (article.title && speechText.indexOf(article.title) !== 0) {
            speechText = article.title + '\n' + speechText;
        }
        var chunks = splitForSpeech(speechText);
        if (!chunks.length) {
            failPlayback(id, new Error('Không tìm thấy nội dung bài viết để đọc.'));
            return;
        }

        try {
            setupAudio();
        } catch (e) {
            failPlayback(id, e);
            return;
        }
        updateMediaMetadata(article);

        setStatus('Đã tìm thấy ' + chunks.length + ' đoạn. ' + (article.title ? article.title : ''));
        loadEngine(function (message) {
            if (id === runId) setStatus(message);
        }).then(function (engine) {
            if (id !== runId) return;
            return playChunks(engine, chunks, id);
        }).catch(function (error) {
            failPlayback(id, error);
        });
    }

    function togglePlayback() {
        if (state === 'playing') {
            state = 'paused';
            setMediaPlaybackState('paused');
            try { audioContext.suspend(); } catch (e) { /* ignore */ }
            setToggle('▶ Tiếp tục', false);
            setStatus('Đã tạm dừng.');
            return;
        }
        if (state === 'paused') {
            state = 'playing';
            setMediaPlaybackState('playing');
            try { audioContext.resume(); } catch (e) { /* ignore */ }
            if (audioElement && audioElement.paused) {
                try {
                    var retry = audioElement.play();
                    if (retry && retry.catch) retry.catch(function () { /* ignore */ });
                } catch (e) { /* ignore */ }
            }
            setToggle('⏸ Tạm dừng', false);
            setStatus('Đang đọc tiếp…');
            return;
        }
        if (state === 'loading') return;
        startReading();
    }

    ui.fab.addEventListener('click', function () {
        ui.fab.hidden = true;
        ui.panel.hidden = false;
        startReading();
    });

    ui.toggle.addEventListener('click', togglePlayback);

    ui.stop.addEventListener('click', function () {
        stopPlayback();
        setStatus('Đã dừng.');
        if (currentArticle) ui.title.textContent = currentArticle.title || 'Bài viết';
    });

    ui.close.addEventListener('click', function () {
        stopPlayback();
        ui.panel.hidden = true;
        ui.fab.hidden = false;
        setStatus('');
    });

    ui.voice.addEventListener('change', function () {
        writeStored(STORAGE_VOICE, currentVoice());
    });

    ui.speed.addEventListener('change', function () {
        var nextRate = Number(ui.speed.value) || 1;
        applyPlaybackRate(nextRate);
        writeStored(STORAGE_SPEED, nextRate);
    });

    document.addEventListener('visibilitychange', function () {
        if (state !== 'playing' || !audioContext || audioContext.state === 'running') return;
        try {
            var resumed = audioContext.resume();
            if (resumed && resumed.catch) resumed.catch(function () { /* ignore */ });
        } catch (e) { /* ignore */ }
    });

    setupMediaSession();

    if (window.__wblockVietTinyReaderDebug) {
        window.__wblockVietTinyReaderDebugObject = {
            extractArticle: extractArticle,
            splitForSpeech: splitForSpeech,
            getState: function () { return state; }
        };
    }
})();
