// Official Supertonic 3 weights, immutable release; no topic text is sent here.
export const MODEL_REVISION = 'aafc6e32416a594460b32413efc49d7fe4ce6d46';
export const MODEL_BASE = 'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/' + MODEL_REVISION + '/';
export const MODEL_CACHE = 'pe-free-tts-supertonic3-' + MODEL_REVISION;
// The repository's audited MuPDF WASM publication policy remains unchanged.
// Fetch only this immutable, verified upstream npm runtime binary. Never execute an unverified response.
export const RUNTIME_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm';
export const RUNTIME_SIZE = 28747738;
export const RUNTIME_SHA256 = 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec';
export const RUNTIME_CACHE = 'pe-free-tts-runtime-ort-1.31.1';
export const ASSETS = Object.freeze({
  'onnx/duration_predictor.onnx': [3700147,'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'],
  'onnx/text_encoder.onnx': [36416150,'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'],
  'onnx/tts.json': [8253,'42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'],
  'onnx/unicode_indexer.json': [277676,'9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f'],
  'onnx/vector_estimator.onnx': [256534781,'883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c'],
  'onnx/vocoder.onnx': [101424195,'085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba'],
  'voice_styles/F1.json': [292046,'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2'],
  'voice_styles/F2.json': [292423,'7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6'],
  'voice_styles/F3.json': [290794,'12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab'],
  'voice_styles/F4.json': [291808,'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b'],
  'voice_styles/F5.json': [291479,'45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d'],
  'voice_styles/M1.json': [291748,'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b'],
  'voice_styles/M2.json': [292055,'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50'],
  'voice_styles/M3.json': [290198,'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b'],
  'voice_styles/M4.json': [291522,'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303'],
  'voice_styles/M5.json': [291469,'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2']
});
export async function verifiedAsset(path, progress = () => {}) {
  if (!Object.hasOwn(ASSETS,path)) throw new Error('Unknown model asset');
  const [size, expected] = ASSETS[path];
  return verifiedDownload(MODEL_BASE + path,size,expected,MODEL_CACHE,path,progress);
}
export async function verifiedRuntime(progress = () => {}) {
  return verifiedDownload(RUNTIME_URL,RUNTIME_SIZE,RUNTIME_SHA256,RUNTIME_CACHE,'ort-wasm-simd-threaded.asyncify.wasm',progress);
}
async function verifiedDownload(url,size,expected,cacheName,path,progress) {
  let cache;
  try { cache = await caches.open(cacheName); } catch (_) {}
  async function verify(buffer) {
    if (buffer.byteLength !== size) return false;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
    return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('') === expected;
  }
  let hit;
  try { hit = await cache?.match(url); } catch (_) {}
  if (hit) {
    const bytes = await hit.arrayBuffer();
    if (await verify(bytes)) { progress(path,size,size,true); return bytes; }
    await cache.delete(url);
  }
  const response = await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
  if (!response.ok) throw new Error('Model download HTTP '+response.status);
  const buffer = new Uint8Array(size);
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== size) throw new Error('Model length mismatch');
    buffer.set(bytes);
  } else {
    const reader = response.body.getReader();
    let offset = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        if (offset+value.length>size) throw new Error('Model length mismatch');
        buffer.set(value,offset); offset += value.length;
        progress(path,offset,size,false);
      }
    } finally { await reader.cancel().catch(()=>{}); }
    if (offset !== size) throw new Error('Incomplete model download');
  }
  if (!await verify(buffer.buffer)) throw new Error('Model integrity mismatch: '+path);
  try { if(!cache)throw new Error('Model cache unavailable'); await cache.put(url,new Response(buffer,{headers:{'Content-Type':'application/octet-stream'}})); }
  catch (_) { progress(path,size,size,false,'storage'); }
  return buffer.buffer;
}
