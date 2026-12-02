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
const topics=[fixture('TQA1','쿠버네티스','컨테이너 API Server, etcd 테스트. '+'기술 요소를 보존한다. '.repeat(16)),fixture('TQA2','오케스트레이션'),{...fixture('TQA3','3C 분석'),technicalComponents:"**분석관점:**\n\n1. 고객 (Customer): 고객 니즈·시장규모·구매행동 분석\n2. 경쟁사 (Competitor): 경쟁사 전략·점유율·강약점 분석\n3. 자사 (Company): 자사 핵심역량·자원·성과 분석"}];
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
    synth.speak=u=>{const ev={text:u.text,voice:u.voice?.name,start:performance.now(),end:null};window.__spoken.push(ev);timer=setTimeout(()=>{ev.end=performance.now();u.onend?.();},70);};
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
  assert.equal(spoken.filter(v=>v.text!=='쿠버네티스'&&v.text!=='개념').map(v=>v.text).join(''),topics[0].concept.repeat(2));
  assert.equal(spoken.filter(v=>v.text==='개념').length,2);
  assert.equal(spoken[1].text,'개념');
  console.log('PASS default/local-only, concept heading, long content preserved, repeat 2x',spoken.length);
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


  // All eight selectable headings in order; preserve existing selections and
  // skip empty fields rather than announcing a label without content.
  const allFieldTopic={...fixture('TQA4','항목명 검수'),concept:'개념 본문',background:'배경 본문',necessity:'필요성 본문',features:'특징 본문',technicalComponents:'구성 본문',keywords:'키워드 본문',mnemonic:'암기 본문',relatedTopics:'관련 본문'};
  await p.evaluate(t=>{allTopics.push(t);filteredTopics=allTopics;showTopicById(t.topicId,{scrollList:false});},allFieldTopic);
  await p.locator('#freeTtsOptionsBtn').click();
  assert.equal(await p.locator('#freeTtsPanel .tts-field-grid input[type=checkbox]').count(),8);
  assert.equal(await p.locator('#freeTtsField-mnemonic').isChecked(),false);
  assert.equal(await p.locator('#freeTtsField-related').isChecked(),false);
  await p.locator('#freeTtsAll').click();
  await p.locator('#freeTtsSmartPauses').uncheck();
  await p.locator('#freeTtsClose').click();
  if(await p.locator('#ttsRepeatBtn').getAttribute('aria-pressed')==='true')await p.locator('#ttsRepeatBtn').click();
  await p.evaluate(()=>{window.__spoken=[];});
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('읽기 완료'));
  assert.deepEqual(await p.evaluate(()=>window.__spoken.map(x=>x.text)),['항목명 검수','개념','개념 본문','등장배경','배경 본문','필요성','필요성 본문','특징','특징 본문','기술요소/구성요소','구성 본문','키워드','키워드 본문','암기법','암기 본문','관련토픽','관련 본문']);
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsPauseReset').click();
  await p.locator('#freeTtsNone').click();
  await p.locator('#freeTtsClose').click();
  console.log('ALL_EIGHT_FIELD_HEADINGS_PASS');

  // Real browser scheduling, controlled local SpeechSynthesis events. The
  // exact user example is read as separate, unmodified original segments.
  await p.evaluate(()=>showTopicById('TQA3',{scrollList:false}));
  await p.locator('#freeTtsOptionsBtn').click();
  assert.equal(await p.locator('#freeTtsSmartPauses').isChecked(),true);
  for(const [id,ms] of [['freeTtsPauseSentence',300],['freeTtsPauseItem',600],['freeTtsPauseParagraph',800],['freeTtsPauseField',1000]])assert.equal(await p.locator('#'+id).inputValue(),String(ms));
  await p.locator('#freeTtsNone').click();
  await p.locator('#freeTtsField-components').check();
  await p.locator('#freeTtsClose').click();
  if(await p.locator('#ttsRepeatBtn').getAttribute('aria-pressed')==='true')await p.locator('#ttsRepeatBtn').click();
  await p.evaluate(()=>{
    window.__spoken=[];window.__pauses=[];
    const t=window.peStudyNoteTTS,original=t.wait.bind(t);
    t.wait=async(ms,seq)=>{const event={ms,start:performance.now(),end:null};window.__pauses.push(event);try{await original(ms,seq);event.end=performance.now();}catch(e){event.cancelled=true;throw e;}};
  });
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('읽기 완료'));
  const timed=await p.evaluate(()=>({spoken:window.__spoken,pauses:window.__pauses}));
  assert.equal(timed.spoken.length,6);
  assert.equal(timed.spoken[1].text,'기술요소/구성요소');
  assert.equal(timed.spoken[0].text,topics[2].topicName);
  assert.equal(timed.spoken.slice(2).map(x=>x.text).join(''),topics[2].technicalComponents);
  const expectedWaits=[1000,400,400,600,600];
  assert.deepEqual(timed.pauses.map(x=>x.ms),expectedWaits);
  for(let j=0;j<expectedWaits.length;j++){
    assert.ok(timed.pauses[j].end-timed.pauses[j].start>=expectedWaits[j]-25);
    assert.ok(timed.spoken[j+1].start-timed.spoken[j].end>=expectedWaits[j]-25);
  }
  console.log('SMART_PAUSE_NATIVE_PASS',JSON.stringify(timed.spoken.slice(1).map(x=>x.text.trim())),timed.pauses.map(x=>Math.round(x.end-x.start)));
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsPauseItem').selectOption('1500');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('peStudyNote.freeLocalTts.options.v1')).pauseItem),1500);
  await p.locator('#freeTtsSmartPauses').uncheck();
  assert.equal(await p.locator('#freeTtsPauseItem').isDisabled(),true);
  await p.locator('#freeTtsClose').click();
  await p.evaluate(()=>{window.__spoken=[];window.__pauses=[];});
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>document.querySelector('#ttsStatus').textContent.includes('읽기 완료'));
  assert.deepEqual(await p.evaluate(()=>window.__pauses),[]);
  assert.equal(await p.evaluate(()=>window.__spoken.slice(2).map(x=>x.text).join('')),topics[2].technicalComponents);
  assert.equal(await p.evaluate(()=>window.__spoken[1].text),'기술요소/구성요소');
  console.log('SMART_PAUSE_DISABLED_PASS');
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsPauseReset').click();
  assert.equal(await p.locator('#freeTtsSmartPauses').isChecked(),true);
  assert.equal(await p.locator('#freeTtsPauseItem').inputValue(),'600');
  await p.locator('#freeTtsPauseField').selectOption('2000');
  await p.locator('#freeTtsClose').click();
  await p.evaluate(()=>{window.__spoken=[];window.__pauses=[];});
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>window.__pauses.some(x=>x.ms===2000&&!x.end));
  await p.locator('#ttsToggleBtn').click();
  await p.waitForTimeout(250);
  assert.equal(await p.evaluate(()=>window.__spoken.length),1);
  assert.equal(await p.locator('#ttsToggleBtn').getAttribute('aria-pressed'),'false');
  assert.equal(await p.evaluate(()=>window.__pauses[0].cancelled),true);
  console.log('SMART_PAUSE_CANCEL_PASS');
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsPauseReset').click();
  await p.locator('#freeTtsNone').click();
  await p.locator('#freeTtsClose').click();
  await p.evaluate(()=>showTopicById('TQA2',{scrollList:false}));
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
  if(await p.locator('#ttsRepeatBtn').getAttribute('aria-pressed')==='true')await p.locator('#ttsRepeatBtn').click();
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

  // Actual local Supertonic inference and real WebAudio completion, not a
  // fake TTS engine. Reuse the already verified model cache from above.
  await p.evaluate(()=>showTopicById('TQA3',{scrollList:false}));
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsField-components').check();
  await p.locator('#freeTtsClose').click();
  await p.evaluate(()=>{
    window.__pauses=[];window.__aiPlayed=[];
    const t=window.peStudyNoteTTS,synth=t.synth.bind(t),play=t.playAudio.bind(t);
    let currentText='';
    t.synth=async(text,...args)=>{const result=await synth(text,...args);currentText=text;return result;};
    t.playAudio=async(data,seq)=>{const event={text:currentText,start:performance.now(),end:null};window.__aiPlayed.push(event);await play(data,seq);event.end=performance.now();};
  });
  await p.locator('#ttsToggleBtn').click();
  await p.waitForFunction(()=>/읽기 완료|무료 음성 오류/.test(document.querySelector('#ttsStatus').textContent),undefined,{timeout:240000});
  const aiTimed=await p.evaluate(()=>({status:document.querySelector('#ttsStatus').textContent,played:window.__aiPlayed,pauses:window.__pauses}));
  assert.ok(aiTimed.status.includes('읽기 완료')&&!aiTimed.status.includes('대체'),aiTimed.status);
  assert.equal(aiTimed.played.length,6);
  assert.equal(aiTimed.played[1].text,'기술요소/구성요소');
  assert.equal(aiTimed.played.slice(2).map(x=>x.text).join(''),topics[2].technicalComponents);
  assert.deepEqual(aiTimed.pauses.map(x=>x.ms),expectedWaits);
  for(let j=0;j<expectedWaits.length;j++){
    assert.ok(aiTimed.pauses[j].end-aiTimed.pauses[j].start>=expectedWaits[j]-25);
    assert.ok(aiTimed.played[j+1].start-aiTimed.played[j].end>=expectedWaits[j]-25);
  }
  assert.equal(modelGets,count);
  console.log('SMART_PAUSE_SUPERTONIC_PASS',JSON.stringify(aiTimed.played.slice(1).map(x=>x.text.trim())),aiTimed.pauses.map(x=>Math.round(x.end-x.start)));
  await p.locator('#freeTtsOptionsBtn').click();
  await p.locator('#freeTtsPauseItem').selectOption('800');
  await p.locator('#freeTtsClose').click();
  await p.reload({waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__ready&&window.peStudyNoteTTS);
  assert.equal(await p.locator('#freeTtsVoice').inputValue(),'M1');
  assert.equal(await p.locator('#freeTtsPauseItem').inputValue(),'800');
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
