'use strict';
// Actual Chrome, actual candidate PWA and UI modules, isolated browser contexts.
// Every page request is intercepted and fulfilled locally or aborted. No live auth,
// MASTER, provider or deployed app request is allowed.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
let puppeteer;if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);else try{puppeteer=require('puppeteer-core')}catch(_){puppeteer=require('../../../.qa-browser/node_modules/puppeteer-core')}
const root=path.resolve(__dirname,'../..'),origin='https://aliasel0817.github.io',base=origin+'/Pe-Exam-Search/study-note/';
const headers=['통합ID','구분','도메인','도메인명','대분류','대분류코드','코드','중요도','통합토픽','개념','키워드','암기법','관련토픽','상태','원본도메인','서브노트페이지','교재페이지','원본/연결행수','다중도메인','비고','학습대상','학습제외사유','등장배경','특징','기술요소·구성요소','필요성'];
const rows=Array.from({length:3000},(_,i)=>{const id='T'+String(i+1).padStart(4,'0');return [id,'1','QA','Synthetic domain','Synthetic group','QA01',String(i+1),'상','Synthetic '+id,'Concept '+id,'Keywords '+id,'','','ACTIVE','','','','0','','','Y','','','','',''];});
const synthetic={topics:{ok:true,headers,rows,schemaVersion:1,sheetName:'Synthetic'},attachments:{ok:true,attachments:[]},pdfPageLinks:{ok:true,headers:['연결ID','통합ID','출처유형','원본열','페이지토큰','페이지번호','Drive파일ID','파일명'],rows:[]},pdfPageFiles:{ok:true,headers:['출처유형','페이지키','페이지번호','페이지토큰','페이지Drive파일ID','페이지파일명'],rows:[]}};
const types={'.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2'};
async function button(page,root,text){const handle=await page.evaluateHandle((root,text)=>Array.from(document.querySelectorAll(root+' button')).find(b=>b.textContent===text)||null,root,text);assert(await handle.asElement(),root+' '+text);return handle.asElement();}
async function click(page,root,text){const b=await button(page,root,text);assert.equal(await b.evaluate(e=>e.disabled),false,text+' disabled');await b.evaluate(e=>e.scrollIntoView({block:'center',inline:'center',behavior:'instant'}));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const hit=await b.evaluate(e=>{const r=e.getBoundingClientRect(),n=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return n===e||e.contains(n);});assert(hit,text+' not pointer reachable');await b.click();await b.dispose();}
async function status(page,root,part){try{await page.waitForFunction((r,p)=>document.querySelector(r)?.textContent.includes(p),{timeout:10000},root,part);}catch(e){console.error('QA_STATUS_DIAG',part,JSON.stringify(await page.evaluate(r=>({text:document.querySelector(r)?.textContent?.slice(-1200),calls:window.__migrationQa?.calls.slice(-4)}),root)));throw e;}}
async function checkOverflow(page,selector){const r=await page.$eval(selector,e=>({width:e.clientWidth,scroll:e.scrollWidth}));assert(r.width>0&&r.scroll<=r.width+2,selector+' overflow '+JSON.stringify(r));}
(async()=>{
 let browser;
 try{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking','--disable-default-apps']});
  for(const width of [1280,820,390]){
   const ctx=await browser.createBrowserContext(),page=await ctx.newPage();
   await page.setViewport({width,height:900});await page.setBypassServiceWorker(true);
   await page.evaluateOnNewDocument(()=>{if(navigator.serviceWorker){Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>{throw Error('QA service worker disabled');},configurable:true});}});
   const errors=[],liveWrites=[];page.on('pageerror',e=>errors.push(e.message));await page.setRequestInterception(true);
   page.on('request',req=>{
    const url=req.url();
    if(url.startsWith('data:')||url.startsWith('blob:'))return req.continue();
    if(url.startsWith(base)&&req.method()==='GET'){
     const u=new URL(url),file=path.resolve(root,decodeURIComponent(u.pathname.slice(new URL(base).pathname.length)));
     if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return req.respond({status:200,contentType:types[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file),headers:{'Cache-Control':'no-store'}});
     return req.respond({status:404,body:'not found'});
    }
    const u=new URL(url);
    if(u.hostname==='script.google.com'&&u.pathname.startsWith('/macros/s/')){
     if(req.method()!=='GET'){liveWrites.push(req.method());return req.abort();}
     return req.respond({status:200,contentType:'application/json; charset=utf-8',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(synthetic[u.searchParams.get('action')]||{ok:false,message:'Isolated QA unavailable'})});
    }
    return req.abort();
   });
   await page.goto(base+'study-note.html?topicId=T0001',{waitUntil:'domcontentloaded'});
   try{await page.waitForFunction(()=>learningSyncReady===true&&currentTopicId==='T0001',{timeout:25000});}catch(e){console.error('QA_BOOT_DIAG',JSON.stringify({errors,info:await page.evaluate(()=>({ready:typeof learningSyncReady==='undefined'?null:learningSyncReady,topic:typeof currentTopicId==='undefined'?null:currentTopicId,count:typeof allTopics==='undefined'?null:allTopics.length,toast:document.getElementById('toast')?.textContent,location:location.href,body:document.body?.innerText.slice(0,300)}))}));throw e;}
   // Explicitly replace ONLY the already-authenticated host and signed response
   // boundary in this disposable context; backend HMAC is tested separately.
   await page.evaluate(()=>{
    const q=window.__migrationQa={calls:[],active:true,confirm:false,connected:false,release:false,version:1,enabled:false,fields:['concept','keywords'],failOnce:false};
    const plan={id:'synthetic-plan',name:'제141회 정보관리 기술사 - 3회독 스케쥴링',rounds:3,start:'2026-12-02',end:'2027-01-28',verified:true};
    const settings=()=>({enabled:q.enabled,planId:plan.id,intervalMinutes:5,selectionOrder:'schedule',fields:q.fields.slice(),maxTopicsPerSlot:2,maxMessagesPerSlot:20});
    const snapshot=telegram=>({date:'2026-12-02',settingsVersion:q.version,settings:settings(),defaultPlanId:plan.id,plans:[plan],selectedPlanReady:true,schedulePolicyReady:true,
     account:{connected:telegram?q.connected:true,armed:telegram?q.enabled:false,refreshExpired:false},
     releaseReady:telegram?q.release:false,schedulerReady:false,pairingReady:telegram&&!q.connected,testReady:telegram&&q.connected&&!q.enabled,
     cutoverDate:'2026-12-02',automaticChannel:telegram?undefined:'TELEGRAM',stats:{assigned:204,confirmed:0,pending:0,rejected:0,unknown:0}});
    window.confirm=()=>q.confirm;
    ensureActiveSecuritySession=async()=>q.active;
    sendSecureMutation=async(url,action,data)=>{
     if(url!==normalizeApiUrl(DEFAULT_API_URL)||!q.active)throw Error('unexpected host');
     q.calls.push({action,data:JSON.parse(JSON.stringify(data))});let result;
     switch(action){
      case 'notificationManualPreview':result={topicId:data.topicId,fields:data.fields,parts:['Synthetic current topic <>&'],hash:'a'.repeat(64),canSend:true};break;
      case 'notificationManualSend':result={ok:true,confirmedParts:1,total:1};break;
      case 'notificationSnapshot':result=snapshot(false);break;
      case 'telegramSnapshot':result=snapshot(true);break;
      case 'telegramBegin':result={ok:true,code:'a'.repeat(32),expiresInSeconds:600};break;
      case 'telegramFinish':q.connected=true;result={ok:true,connected:true};break;
      case 'telegramPreview':result={parts:['가'.repeat(300)+' <>&']};break;
      case 'telegramSave':
       if(q.failOnce||data.expectedVersion!==q.version){q.failOnce=false;result={ok:false,reason:'settings-conflict',version:q.version};break;}
       q.enabled=data.settings.enabled;q.fields=data.settings.fields.slice();q.version++;result={ok:true,version:q.version};break;
      case 'telegramTest':result={ok:true,state:'confirmed'};break;
      case 'telegramHistory':result={date:data.date,total:1,rows:[{topicId:'T0001',topicName:'Synthetic',status:'unreserved',partCount:0}],nextOffset:null};break;
      default:throw Error('Unexpected QA action '+action);
     }
     return {notificationVersion:1,notificationResult:result};
    };
   });
   const calls=()=>page.evaluate(()=>window.__migrationQa.calls);
   assert.deepEqual(await calls(),[]);
   const manual='#studyKakaoManualHost',tg='#studyTelegramPanelHost',kakao='#studyNotificationPanelHost';
   await page.click('#studyKakaoManualBtn');await page.waitForSelector(manual+' .pe-manual-notification',{visible:true});
   assert.equal(await (await button(page,manual,'카카오톡 전송')).evaluate(e=>e.disabled),true);
   await checkOverflow(page,manual+' .pe-manual-notification');
   await click(page,manual,'메시지 미리보기');await status(page,manual,'서버 원문 확인 완료');
   assert.equal((await calls()).at(-1).data.topicId,'T0001');
   await page.click(manual+' input[value="background"]');assert.equal(await (await button(page,manual,'카카오톡 전송')).evaluate(e=>e.disabled),true);
   await click(page,manual,'메시지 미리보기');await status(page,manual,'서버 원문 확인 완료');
   const before=(await calls()).length;
   await click(page,manual,'카카오톡 전송');assert.equal((await calls()).length,before);
   await page.evaluate(()=>window.__migrationQa.confirm=true);
   await click(page,manual,'카카오톡 전송');await status(page,manual,'카카오 API 수락');
   const sent=(await calls()).at(-1);assert.equal(sent.action,'notificationManualSend');assert.equal(sent.data.topicId,'T0001');assert.equal(sent.data.confirm,true);assert.ok(sent.data.fields.includes('background'));
   assert.equal(await (await button(page,manual,'카카오톡 전송')).evaluate(e=>e.disabled),true);
   await page.evaluate(()=>showTopicById('T0002'));await page.waitForFunction(()=>document.getElementById('studyKakaoManualHost').hidden);
   assert.equal(await page.$eval('#detailTitle',e=>e.textContent),'Synthetic T0002');
   await page.evaluate(()=>{window.__migrationQa.active=false;});await page.click('#studyKakaoManualBtn');await status(page,'#studyKakaoManualStatus','ACTIVE');
   assert.equal(await page.$eval(manual,e=>e.hidden),true);
   await page.evaluate(()=>{window.__migrationQa.active=true;openSettings();});
   await page.click('#studyTelegramOpenBtn');await status(page,tg,'텔레그램 계정: 미연동');
   await checkOverflow(page,tg+' .pe-notification-panel');
   assert.equal(await page.$$eval(tg+' fieldset input[type="checkbox"]',a=>a.length),8);
   const auto=tg+' input[type="checkbox"]:not(fieldset input)';
   assert.equal(await page.$eval(auto,e=>e.disabled),true);
   await click(page,tg,'텔레그램 봇 연결');await status(page,tg,'/start '+ 'a'.repeat(32));
   await click(page,tg,'텔레그램 연결 확인');await status(page,tg,'텔레그램 계정: 연결됨');
   assert(!((await page.$eval(tg,e=>e.textContent)).includes('/start '+'a'.repeat(32))));
   await click(page,tg,'메시지 미리보기');await status(page,tg,'가'.repeat(300));
   await page.click(tg+' input[value="necessity"]');await click(page,tg,'설정 저장');await status(page,tg,'설정 저장 확인 완료');
   assert.ok((await calls()).filter(c=>c.action==='telegramSave').at(-1).data.settings.fields.includes('necessity'));
   await page.evaluate(()=>window.__migrationQa.confirm=false);
   let n=(await calls()).filter(c=>c.action==='telegramTest').length;
   await click(page,tg,'테스트 발송');assert.equal((await calls()).filter(c=>c.action==='telegramTest').length,n);
   await page.evaluate(()=>window.__migrationQa.confirm=true);await click(page,tg,'테스트 발송');await status(page,tg,'테스트 메시지 API 성공');
   assert.equal((await calls()).filter(c=>c.action==='telegramTest').length,n+1);
   await page.evaluate(()=>window.__migrationQa.release=true);await click(page,tg,'최신 설정 조회');await page.waitForFunction(sel=>!document.querySelector(sel).disabled,{},auto);
   await page.click(auto);await page.evaluate(()=>window.__migrationQa.failOnce=true);
   await click(page,tg,'설정 저장');await status(page,tg,'다른 기기에서 설정이 변경');
   await click(page,tg,'최신 설정 조회');await page.waitForFunction(sel=>!document.querySelector(sel).checked&&!document.querySelector(sel).disabled,{},auto);
   await page.click(auto);await click(page,tg,'설정 저장');await status(page,tg,'설정 저장 확인 완료');assert.equal(await page.$eval(auto,e=>e.checked),true);
   await click(page,tg,'자동 발송 중지');await status(page,tg,'자동 발송 중지 설정 저장 확인');assert.equal(await page.$eval(auto,e=>e.checked),false);
   await page.$eval(tg+' details',e=>e.open=true);await click(page,tg,'오늘 미발송·확인 필요');await status(page,tg,'T0001 Synthetic');
   await checkOverflow(page,tg+' .pe-notification-panel');
   await page.click('#studyNotificationOpenBtn');try{await status(page,kakao,'카카오 계정: 연결됨');}catch(e){console.error('QA_KAKAO_DIAG',JSON.stringify({errors,info:await page.evaluate(()=>({entry:document.getElementById('studyNotificationEntryStatus')?.textContent,button:document.getElementById('studyNotificationOpenBtn')?.outerHTML,hidden:document.getElementById('studyNotificationPanelHost')?.hidden,body:document.getElementById('studyNotificationPanelHost')?.textContent?.slice(-800),calls:window.__migrationQa.calls.slice(-5),active:window.__migrationQa.active,origin:location.origin,apiMatches:getApiUrl()===normalizeApiUrl(DEFAULT_API_URL)}))}));throw e;}
   assert.equal(await page.$eval(kakao+' input[type="checkbox"]:not(fieldset input)',e=>e.disabled),true);
   assert.equal(await page.$$eval(kakao+' fieldset input[type="checkbox"]',a=>a.length),8);
   await checkOverflow(page,kakao+' .pe-notification-panel');
   await page.evaluate(()=>closeSettings());assert.equal(await page.$eval(tg,e=>e.hidden),true);assert.equal(await page.$eval(kakao,e=>e.hidden),true);
   assert.equal(await page.evaluate(()=>getAllLearningStates(db).then(x=>x.length)),0);
   assert.deepEqual(liveWrites,[]);assert.deepEqual(errors,[]);
   console.log('M11_PWA_CHROMIUM_PASS '+width+' actual PWA, manual preview/confirm/hold/topic change, ACTIVE, Telegram pairing/save/CAS/preview/test/pause/history, Kakao preserved, no live writes');
   await ctx.close();
  }
 }finally{if(browser)await browser.close();}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
