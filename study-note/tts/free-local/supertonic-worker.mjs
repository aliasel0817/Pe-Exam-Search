import * as ort from './vendor/ort.webgpu.min.mjs';
import { UnicodeProcessor, Style, TextToSpeech } from './supertonic-helper.mjs';
import { verifiedAsset, verifiedRuntime } from './model-assets.mjs';

ort.env.wasm.numThreads = 1; // GitHub Pages does not require cross-origin isolation.
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL('./vendor/',import.meta.url).href;

let engine = null, style = null, styleId = '', busy = false, provider = '';
let lastProgress = 0;
const send = (id, type, data = {}) => postMessage({id,type,...data});
const models = ['duration_predictor','text_encoder','vector_estimator','vocoder'];

async function init(id, ep) {
  const sessions = [];
  const progress = (path,done,total,hit,warning) => {
    const now = Date.now();
    if (done === total || now-lastProgress > 250) {
      lastProgress = now;
      send(id,'progress',{path,done,total,hit,warning});
    }
  };
  const json = async path => JSON.parse(new TextDecoder().decode(await verifiedAsset(path,progress)));
  try {
    // Pass verified bytes directly to ORT. Its own WASM download must not run.
    ort.env.wasm.wasmBinary = await verifiedRuntime(progress);
    const cfg = await json('onnx/tts.json');
    const processor = new UnicodeProcessor(await json('onnx/unicode_indexer.json'));
    for (const name of models) {
      const bytes = await verifiedAsset('onnx/'+name+'.onnx',progress);
      send(id,'stage',{message:name+' 초기화 중 ('+ep+')'});
      sessions.push(await ort.InferenceSession.create(new Uint8Array(bytes),{
        executionProviders:[ep], graphOptimizationLevel:'all'
      }));
    }
    engine = new TextToSpeech(cfg,processor,...sessions);
    provider = ep;
    send(id,'stage',{message:'모델 준비 완료 ('+ep+')'});
  } catch (e) {
    for (const session of sessions) { try { await session.release(); } catch (_) {} }
    throw e;
  }
}
async function getStyle(id, voice) {
  if (!/^[MF][1-5]$/.test(voice)) throw new Error('Invalid voice');
  if (styleId === voice && style) return style;
  const raw = JSON.parse(new TextDecoder().decode(await verifiedAsset('voice_styles/'+voice+'.json',
    (path,done,total,hit,warning)=>send(id,'progress',{path,done,total,hit,warning}))));
  const tensor = x => new ort.Tensor('float32',Float32Array.from(x.data.flat(Infinity)),x.dims);
  if (style) { style.ttl.dispose?.(); style.dp.dispose?.(); }
  style = new Style(tensor(raw.style_ttl),tensor(raw.style_dp));
  styleId = voice;
  return style;
}
self.onmessage = async ({data:m}) => {
  if (!m || m.type !== 'synthesize' || busy) return;
  const {id,text,voice,rate,ep} = m;
  busy = true;
  try {
    if (typeof text !== 'string' || !text.trim() || [...text].length > 120 ||
        ![0.85,1,1.15,1.25].includes(rate) || !['wasm','webgpu'].includes(ep)) throw new Error('Invalid request');
    if (!engine) await init(id,ep);
    if (provider !== ep) throw new Error('Provider changed');
    const currentStyle = await getStyle(id,voice);
    const lang = /[\u3131-\uD7A3]/u.test(text) ? 'ko' : 'en';
    send(id,'stage',{message:'기기에서 AI 음성 생성 중 ('+voice+')'});
    const {wav,duration} = await engine.call(text,lang,currentStyle,8,rate,0.3);
    const count = Math.min(wav.length,Math.floor(engine.sampleRate*duration[0]));
    if (!(count > 0 && count <= engine.sampleRate*180)) throw new Error('Invalid audio duration');
    const samples = Float32Array.from(wav.slice(0,count));
    if (!samples.every(Number.isFinite)) throw new Error('Invalid waveform');
    postMessage({id,type:'audio',rate:engine.sampleRate,samples,provider},[samples.buffer]);
  } catch (e) {
    send(id,'error',{message:String(e?.message||e).slice(0,240)});
  } finally { busy = false; }
};
