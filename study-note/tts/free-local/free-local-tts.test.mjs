import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {ASSETS,MODEL_BASE,MODEL_REVISION,MODEL_CACHE,verifiedAsset,verifiedRuntime,RUNTIME_URL,RUNTIME_SIZE,RUNTIME_SHA256,RUNTIME_CACHE} from './model-assets.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),study=path.resolve(here,'../..');
const read=f=>fs.readFileSync(f);
const text=f=>read(f).toString('utf8');
const sha=f=>crypto.createHash('sha256').update(read(f)).digest('hex');
const gitBlob=f=>{
 const b=Buffer.from(text(f).replace(/\r\n/g,'\n'));
 return crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
};
test('legacy cloud controller and settings remain exactly preserved',()=>{
 assert.equal(gitBlob(path.join(study,'tts/natural-tts.js')),'e7338b33b1b5b81774e4c54c342806e3f996f393');
 assert.equal(gitBlob(path.join(study,'tts/cloud-config.json')),'48578b4226a3cdf19be0cdcc4d06c9bfb3d23273');
 const h=text(path.join(study,'study-note.html'));
 assert.equal((h.match(/<script src="\.\/tts\/free-local\/controller\.js\?v=[^"]+"><\/script>/g)||[]).length,1);
 assert.doesNotMatch(h,/<script src="\.\/tts\/natural-tts\.js/);
 for(const id of ['ttsToggleBtn','ttsRepeatBtn','ttsSettingsPanel'])assert.equal((h.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
 assert.ok(h.includes('window.peStudyNoteTtsBridge ='));
});
test('runtime SHA-256 lock, license and model license exist',()=>{
 const expected={
 'ort.webgpu.min.mjs':'329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379',
 'ort-wasm-simd-threaded.asyncify.mjs':'59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302',
 'ONNXRUNTIME-LICENSE.txt':'2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
 'ONNXRUNTIME-THIRD-PARTY-NOTICES.txt':'143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3'};
 for(const [name,digest] of Object.entries(expected))assert.equal(sha(path.join(here,'vendor',name)),digest,name);
 assert.equal(RUNTIME_SIZE,28747738);
 assert.equal(RUNTIME_SHA256,'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec');
 assert.equal(RUNTIME_URL,'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm');
 assert.ok(!fs.existsSync(path.join(here,'vendor','ort-wasm-simd-threaded.asyncify.wasm')),'No new tracked WASM permitted');
 assert.match(text(path.join(here,'supertonic-worker.mjs')),/ort\.env\.wasm\.wasmBinary = await verifiedRuntime\(progress\)/);
 assert.match(text(path.join(here,'SUPERTONIC-CODE-LICENSE.txt')),/MIT License/i);
 assert.match(text(path.join(here,'SUPERTONIC-MODEL-LICENSE.txt')),/Open RAIL-M License/);
});
test('fixed model release, 10 voices and all four ONNX files',()=>{
 assert.equal(MODEL_REVISION,'aafc6e32416a594460b32413efc49d7fe4ce6d46');
 assert.equal(Object.keys(ASSETS).length,16);
 assert.equal(Object.keys(ASSETS).filter(x=>x.endsWith('.onnx')).length,4);
 assert.equal(Object.keys(ASSETS).filter(x=>/^voice_styles\/[MF][1-5]\.json$/.test(x)).length,10);
 for(const [size,hash] of Object.values(ASSETS)){assert.ok(size>0);assert.match(hash,/^[a-f0-9]{64}$/);}
 assert.match(MODEL_BASE,/^https:\/\/huggingface\.co\/supertone-oss-archive\/supertonic-3\/resolve\//);
 assert.ok(MODEL_CACHE.endsWith(MODEL_REVISION));
});
test('unknown model path, corrupted cache and wrong download hash fail closed',async()=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
 let deletes=0,puts=0,requests=0;
 try{
  globalThis.caches={open:async name=>{
   assert.equal(name,MODEL_CACHE);
   return {match:async()=>new Response(new Uint8Array(8253)),delete:async()=>{deletes++;},put:async()=>{puts++;}};
  }};
  globalThis.fetch=async(url,options)=>{
   requests++;
   assert.equal(url,MODEL_BASE+'onnx/tts.json');
   assert.equal(options.credentials,'omit');
   assert.equal(options.referrerPolicy,'no-referrer');
   return new Response(new Uint8Array(8253));
  };
  await assert.rejects(verifiedAsset('../bad'),/Unknown/);
  await assert.rejects(verifiedAsset('onnx/tts.json'),/integrity mismatch/);
  assert.equal(deletes,1);assert.equal(requests,1);assert.equal(puts,0);
 }finally{globalThis.fetch=oldFetch;if(oldCaches===undefined)delete globalThis.caches;else globalThis.caches=oldCaches;}
});
test('upstream runtime byte verification rejects corrupted cache and download',async()=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let deletes=0,puts=0,requests=0;
 try{
  globalThis.caches={open:async name=>{assert.equal(name,RUNTIME_CACHE);return {match:async()=>new Response(new Uint8Array(1)),delete:async()=>{deletes++;},put:async()=>{puts++;}};}};
  globalThis.fetch=async(url,options)=>{requests++;assert.equal(url,RUNTIME_URL);assert.equal(options.credentials,'omit');return new Response(new Uint8Array(1));};
  await assert.rejects(verifiedRuntime(),/Incomplete model download|Model length mismatch/);
  assert.equal(deletes,1);assert.equal(requests,1);assert.equal(puts,0);
 }finally{globalThis.fetch=oldFetch;if(oldCaches===undefined)delete globalThis.caches;else globalThis.caches=oldCaches;}
});
test('no cloud speech path, separate settings and local voice enforcement',()=>{
 const c=text(path.join(here,'controller.js'));
 assert.match(c,/peStudyNote\.freeLocalTts\.options\.v1/);
 assert.match(c,/v\.localService===true/);
 assert.doesNotMatch(c,/\bfetch\s*\(|\.run\.app|googleapis\.com|cloud-config\.json|https:\/\//);
 assert.match(c,/caches\.delete\(MODEL_CACHE\)/);
 assert.match(c,/repeat===1\?2:1/);
 assert.match(c,/onTopicChanged\(id\)/);
});
test('runtime lazy cache, offline path, and no notification interception',async()=>{
 const code=text(path.join(study,'service-worker.js'));
 const events={},cacheMap=new Map(),deleted=[],installed=[];
 let fetches=0,offline=false;
 const cache={addAll:async paths=>installed.push(...paths),match:async r=>cacheMap.get(r.url),put:async(r,v)=>cacheMap.set(r.url,v)};
 const self={location:{origin:'https://aliasel0817.github.io'},clients:{claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(n,f)=>events[n]=f};
 const caches={open:async()=>cache,keys:async()=>['pe-study-note-shell-OLD',MODEL_CACHE,'pe-free-tts-runtime-ort-1.31.1'],delete:async k=>deleted.push(k),match:async()=>undefined};
 vm.runInNewContext(code,{self,caches,URL,fetch:async()=>{fetches++;if(offline)throw Error('offline');return {ok:true,clone(){return this;}};}});
 let result;
 events.install({waitUntil:p=>result=p});await result;
 assert.ok(installed.includes('./tts/free-local/controller.js'));assert.ok(installed.every(p=>!p.includes('/vendor/')));
 events.activate({waitUntil:p=>result=p});await result;
 assert.deepEqual(deleted,['pe-study-note-shell-OLD']);
 const request={method:'GET',url:self.location.origin+'/Pe-Exam-Search/study-note/tts/free-local/vendor/ort.webgpu.min.mjs'};
 events.fetch({request,respondWith:p=>result=p});await result;assert.equal(fetches,1);
 offline=true;events.fetch({request,respondWith:p=>result=p});assert.ok(await result);assert.equal(fetches,1);
 let intercepted=false;
 for(const url of [MODEL_BASE+'onnx/tts.json',RUNTIME_URL,self.location.origin+'/Pe-Exam-Search/study-note/notification/test.js']){
  events.fetch({request:{method:'GET',url},respondWith:()=>intercepted=true});
 }
 assert.equal(intercepted,false);
});
