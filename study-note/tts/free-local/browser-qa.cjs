'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'../..');
const model=path.resolve(process.env.PE_TTS_MODEL_DIR||''); if(!process.env.PE_TTS_MODEL_DIR||!fs.existsSync(path.join(model,'onnx/tts.json')))throw Error('Set PE_TTS_MODEL_DIR to verified local Supertonic 3 folder');
const modelBase='https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46/';
const runtimeUrl='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm';
const runtimeFile=process.env.PE_TTS_RUNTIME_WASM;
const realDownload=process.env.PE_TTS_REAL_DOWNLOAD==='1';
if(!realDownload&&(!runtimeFile||!fs.existsSync(runtimeFile)))throw Error('Set PE_TTS_RUNTIME_WASM to verified runtime binary');
let html=fs.readFileSync(path.join(root,'study-note.html'),'utf8');
assert.equal(html.split("window.addEventListener('DOMContentLoaded', init);").length,2);
html=html.replace("window.addEventListener('DOMContentLoaded', init);","window.addEventListener('DOMContentLoaded', () => { bindElements(); window.__ready=true; });")
 .replace(/<script src="https:[^"]+"[^>]*><\/script>/g,'')
 .replace(/<script src="\.\/(?!tts\/free-local\/controller\.js)[^"]+"[^>]*><\/script>/g,'');
const fixture=(topicId,topicName,concept='')=>({topicId,topicName,concept,studyTarget:'Y',domain:'MG',domainName:'QA',domainOrder:1,categoryCode:'MG-01',categoryName:'QA',topicOrder:1,importance:'A',background:'',necessity:'',features:'',technicalComponents:'',keywords:'',mnemonic:'',relatedTopics:'',status:'',sourceDomain:'',subnotePages:'',textbookPages:'',studyExclusionReason:'',notes:'',sourceLinkCount:0});
const topics=[fixture('TQA1','쿠버네티스','컨테이너 API Server, etcd 테스트. '+'기술 요소를 보존한다. '.repeat(16)),fixture('TQA2','오케스트레이션')];
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.json':'application/json','.onnx':'application/octet-stream'};
let modelGets=0,runtimeGets=0;
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/runtime.wasm'&&!realDownload){runtimeGets++;res.writeHead(200,{'Content-Type':'application/wasm','Access-Control-Allow-Origin':'*','Content-Length':fs.statSync(runtimeFile).size});fs.createReadStream(runtimeFile).pipe(res);return;}
  if(url.pathname==='/study-note.html'){res.writeHead(200,{'Content-Type':mime['.html']});res.end(html);return;}
  const isModel=url.pathname.startsWith('/model/');
  const base=isModel?model:root, rel=isModel?url.pathname.slice(7):url.pathname.slice(1);
  const file=path.resolve(base,decodeURIComponent(rel));
  if(!file.startsWith(path.resolve(base)+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){console.log("MISSING",url.pathname);res.writeHead(404);res.end();return;}
  if(isModel)modelGets++;
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Access-Control-Allow-Origin':'*','Content-Length':fs.statSync(file).size});fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true,args:['--no-first-run','--autoplay-policy=no-user-gesture-required']});
 console.log('Chrome',browser.version());
 try{
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1366,height:900}});
  let blocked=[],errors=[];
  await context.route('**/*',async route=>{
    const u=route.request().url();
    if(u.startsWith(origin+'/'))return route.continue();
    if(u===runtimeUrl){if(realDownload){runtimeGets++;return route.continue();}return route.fulfill({status:302,headers:{location:origin+'/runtime.wasm','access-control-allow-origin':'*'}});}
    if(u.startsWith(modelBase)){
      if(realDownload){modelGets++;return route.continue();}
      const file=u.slice(modelBase.length);
      return route.fulfill({status:302,headers:{location:origin+'/model/'+file,'access-control-allow-origin':'*'}});
    }
    blocked.push(u);return route.abort();
  });
  await context.addInitScript(()=>{
    window.__spoken=[];window.__cancelled=0;window.__testRemote=false;
    const v={name:'Local Korean',lang:'ko-KR',localService:true,default:true};
    const remote={name:'Remote',lang:'ko-KR',localService:false,default:true};
    const synth=new EventTarget();
    synth.getVoices=()=>window.__testRemote?[remote]:[v,remote];
    let timer=null;
    synth.speak=u=>{window.__spoken.push({text:u.text,voice:u.voice?.name});timer=setTimeout(()=>u.onend?.(),70);};
    synth.cancel=()=>{clearTimeout(timer);window.__cancelled++;};
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class{constructor(text){this.text=text;}}});
    Object.defineProperty(navigator,'gpu',{configurable:true,value:undefined});
  });
  const p=await context.newPage();
  p.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',e.message)});
  p.on('console',m=>{if(m.type()==='error'||m.text().startsWith('STATUS '))console.log(m.type(),m.text().slice(0,400));});
  await p.goto(origin+'/study-note.html',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__ready&&window.peStudyNoteTTS);
  await p.evaluate(t=>{allTopics=t;filteredTopics=t;topicPage=1;showTopicById(t[0].topicId,{scrollList:false});},topics);
  assert.equal(await p.locator('#freeTtsVoice').inputValue(),'default');
  await p.locator('#freeTtsOptionsBtn').click();
  assert.equal(await p.locator('#freeTtsVoice option').count(),11);
  await p.locator('#freeTtsField-concept').check();
  await p.locator('#freeTtsClose').click();
  await p.locator('#ttsRepeatBtn').click();
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('읽기 완료'));
  const spoken=await p.evaluate(()=>window.__spoken);
  assert.ok(spoken.every(v=>v.voice==='Local Korean'));
  assert.equal(spoken.filter(v=>v.text==='쿠버네티스').length,2);
  assert.equal(spoken.filter(v=>v.text!=='쿠버네티스').map(v=>v.text).join(''),topics[0].concept.repeat(2));
  console.log('PASS default/local-only, long content preserved, repeat 2x',spoken.length);
  await p.locator('#ttsToggleBtn').click();
  await p.waitForTimeout(20);
  await p.evaluate(()=>showTopicById('TQA2',{scrollList:false}));
  assert.equal(await p.locator('#ttsToggleBtn').getAttribute('aria-pressed'),'false');
  console.log('PASS topic-change stop');
  await p.evaluate(()=>{window.__testRemote=true;window.__spoken=[];});
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('로컬 음성이 없습니다'));
  assert.equal(await p.evaluate(()=>window.__spoken.length),0);
  console.log('PASS remote-only voices refused');
  await p.evaluate(()=>{window.__testRemote=false;});
  for(const v of [{width:820,height:1180},{width:390,height:844},{width:320,height:720}]){
    await p.setViewportSize(v);await p.locator('#freeTtsOptionsBtn').click();
    const box=await p.locator('#freeTtsPanel').boundingBox();
    assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=v.width+1&&box.y+box.height<=v.height+1);
    await p.locator('#freeTtsClose').click();
  }
  console.log('PASS desktop/tablet/mobile popup geometry');
  await p.setViewportSize({width:1366,height:900});
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsNone').click();
  await p.locator('#freeTtsVoice').selectOption('M1');
  await p.locator('#freeTtsClose').click();
  await p.locator('#ttsRepeatBtn').click();
  await p.evaluate(()=>{new MutationObserver(()=>console.log('STATUS '+document.querySelector('#ttsStatus').textContent)).observe(document.querySelector('#ttsStatus'),{childList:true,subtree:true,characterData:true});});
  // Exercise actual WASM Supertonic worker through the real listening control.
  await p.locator('#ttsToggleBtn').click();
  const start=Date.now();let prev='';
  for(;;){
    const status=await p.locator('#ttsStatus').textContent();
    if(status!==prev){console.log('AI',status);prev=status;}
    if(status.includes('읽기 완료')||status.includes('무료 음성 오류'))break;
    if(Date.now()-start>240000)throw Error('Real synthesis timed out');
    await p.waitForTimeout(1000);
  }
  const data=await p.evaluate(()=>({status:document.querySelector('#ttsStatus').textContent,clips:[...window.peStudyNoteTTS.clips.values()].map(x=>({length:x.samples.length,rate:x.rate,provider:x.provider,peak:x.samples.reduce((a,b)=>Math.max(a,Math.abs(b)),0)})),stored:localStorage.getItem('peStudyNote.freeLocalTts.options.v1')}));
  console.log('AI_RESULT',JSON.stringify(data),'modelGets',modelGets,'ms',Date.now()-start);
  assert.ok(data.status.includes('읽기 완료')&&!data.status.includes('대체'),data.status);
  assert.ok(data.clips.some(x=>x.length>0&&x.peak>0&&x.provider==='wasm'));
  const count=modelGets;
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('읽기 완료'));
  assert.equal(modelGets,count);
  console.log('PASS waveform cache reuse');
  await p.reload({waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__ready&&window.peStudyNoteTTS);
  assert.equal(await p.locator('#freeTtsVoice').inputValue(),'M1');
  const allVoices=await p.evaluate(async()=>{
    const worker=new Worker('./tts/free-local/supertonic-worker.mjs',{type:'module'});
    const results=[];let id=0;
    try{
      for(const voice of ['M1','M2','M3','M4','M5','F1','F2','F3','F4','F5']){
        const result=await new Promise((resolve,reject)=>{
          const request=++id;const timer=setTimeout(()=>reject(Error('voice timeout '+voice)),120000);
          worker.onmessage=({data:m})=>{if(m.id!==request)return;if(m.type==='error'){clearTimeout(timer);reject(Error(m.message));}if(m.type==='audio'){clearTimeout(timer);resolve({voice,rate:m.rate,length:m.samples.length,peak:m.samples.reduce((a,b)=>Math.max(a,Math.abs(b)),0)});}};
          worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
          worker.postMessage({type:'synthesize',id:request,text:'API 서버',voice,rate:1,ep:'wasm'});
        });results.push(result);
      }
    }finally{worker.terminate();}
    return results;
  });
  assert.equal(allVoices.length,10);assert.ok(allVoices.every(x=>x.peak>0&&x.length>0&&x.rate===44100));
  assert.equal(modelGets,count+9,'core model files must be reused from cache after reload; only 9 new voice styles');
  assert.equal(runtimeGets,1,'runtime must be verified and reused after reload');
  console.log('ALL_VOICES_PASS',JSON.stringify(allVoices),'modelGets',modelGets);
  console.log('PASS preference retained; blocked external requests',blocked.length,'page errors',errors.length);
  await context.close();
  assert.equal(errors.length,0);
  console.log('FREE_TTS_BROWSER_QA_PASS');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
