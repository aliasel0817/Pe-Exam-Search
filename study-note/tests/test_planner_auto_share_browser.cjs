'use strict';
// Isolated browser profiles and synthetic cloud. Never access production or user records.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const C=require('../study-planner-sync.js');
let puppeteer;if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);else try{puppeteer=require('puppeteer-core')}catch(_){puppeteer=require('../../.qa-browser/node_modules/puppeteer-core')}
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'),p=path.resolve(root,'.'+decodeURIComponent(u.pathname));
 if(!p.startsWith(root+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end()}
 const types={'.js':'text/javascript; charset=utf-8','.json':'application/json','.html':'text/html; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 res.writeHead(200,{'Content-Type':types[path.extname(p)]||'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(p))
});
const cloud=new Map(),staging=new Map(),calls=[];
function fixture(id,name='Synthetic '+id,rounds=3){return {id,name,start:'2026-11-28',end:'2026-11-30',rounds,groups:{G01:'Test'},days:[1,2,3].map((round,i)=>({date:'2026-11-'+(28+i),round,ids:['T0002'],groups:['G01']})),entries:3}}
async function seed(p){const c=await C.planChunks(p);cloud.set(p.id,{summary:{...c.meta,activeRevision:1,activeHash:c.snapshotHash,status:'ACTIVE'},chunks:c.chunks});return c.snapshotHash}
function get(device,action,data={}){
 calls.push({device,method:'GET',action,id:data.planId});
 if(action==='studyPlans')return {ok:true,plannerSyncVersion:1,plans:[...cloud.values()].map(x=>x.summary)};
 if(action==='studyPlanSchedule'){const x=cloud.get(data.planId);assert(x);const start=data.offset||0,end=Math.min(start+(data.limit||100),x.chunks.length);return {ok:true,revision:1,hash:x.summary.activeHash,chunks:x.chunks.slice(start,end),hasMore:end<x.chunks.length,nextOffset:end}}
 if(action==='studyProgress')return {ok:true,events:[],hasMore:false,highWatermark:0};
 throw Error('Unexpected GET '+action)
}
async function post(device,action,data){
 calls.push({device,method:'POST',action,id:data.planId,base:data.baseRevision});
 if(action==='beginStudyPlanRevision'){
  assert.equal(data.baseRevision,0,'new publication must use revision zero');assert(!cloud.has(data.planId),'existing cloud ID must never be overwritten');
  const existing=staging.get(data.operationId);if(existing){assert.equal(existing.device,device);return {ok:true,stageId:data.operationId}}
  staging.set(data.operationId,{...data,device,chunks:new Map()});return {ok:true,stageId:data.operationId}
 }
 const s=staging.get(data.operationId);assert(s);assert.equal(s.device,device);
 if(action==='putStudyPlanChunks'){for(const c of data.chunks)s.chunks.set(c.chunkKey,c);return {ok:true}}
 if(action==='commitStudyPlanRevision'){
  assert.equal(data.baseRevision,0);assert.equal(data.snapshotHash,s.snapshotHash);assert.equal(s.chunks.size,s.expectedChunks);
  const summary={...s.meta,activeRevision:1,activeHash:s.snapshotHash,status:'ACTIVE'};
  const chunks=[...s.chunks.values()];const p=await C.parseChunks(summary,chunks);assert.equal(await C.sha256(C.canonicalPlan(p)),s.snapshotHash);
  assert(!cloud.has(s.planId));cloud.set(s.planId,{summary,chunks});return {ok:true,activeRevision:1,activeHash:s.snapshotHash}
 }
 throw Error('Unexpected POST '+action);
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await sleep(80)}throw Error('Timeout: '+label)}
(async()=>{
 await seed(fixture('synthetic-three','Synthetic 3 rounds'));
 const bundled=JSON.parse(fs.readFileSync(path.join(root,'study-plans','pe141-100days.json'),'utf8'));
 const b=bundled;
 // Match the built-in plan exactly; no actual learning records are used.
 await seed(b);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking']});
  async function device(name,width){
   const context=await browser.createBrowserContext(),page=await context.newPage();
   await page.setViewport({width,height:900});
   await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(origin+'/')?r.continue():r.abort());
   page.on('dialog',dialog=>dialog.accept());
   await page.exposeFunction('__planGet',(a,d)=>get(name,a,d));await page.exposeFunction('__planPost',(a,d)=>post(name,a,d));
   await page.goto(origin+'/study-note.html',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>learningSyncReady&&!!window.StudyPlanner&&!!document.getElementById('plannerSelect'),{timeout:20000});
   await page.waitForFunction(()=>!learningSyncRun&&!plannerSyncRun,{timeout:20000});
   await page.evaluate(async()=>{
    if(learningSyncTimer){clearTimeout(learningSyncTimer);learningSyncTimer=null}
    if(plannerSyncTimer){clearTimeout(plannerSyncTimer);plannerSyncTimer=null}
    window.__active=true;window.__holdGeneral=false;
    ensureActiveSecuritySession=async()=>window.__active;
    fetchLearningStates=async()=>{while(window.__holdGeneral)await new Promise(r=>setTimeout(r,100));return {version:2,rows:[]}};
    sendMutation=async()=>{throw Error('No legacy mutation allowed')};
    allTopics=[{topicId:'T0001',topicName:'One',studyTarget:'Y',domain:'QA',domainName:'Test',categoryCode:'G01',categoryName:'Test'},{topicId:'T0002',topicName:'Two',studyTarget:'Y',domain:'QA',domainName:'Test',categoryCode:'G01',categoryName:'Test'}];
    window.PE_PLANNER_SYNC_TEST_ENABLED=true;window.PE_PLANNER_AUTO_SHARE_TEST_ENABLED=true;
    window.PE_PLANNER_SYNC_TEST_TRANSPORT={get:(a,d)=>window.__planGet(a,d),post:(a,d)=>window.__planPost(a,d)};
    const open=()=>new Promise((ok,no)=>{const r=indexedDB.open('pe-study-planner-v1',2);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
    window.__readPlanner=async s=>{const p=await open();try{return await new Promise((ok,no)=>{const r=p.transaction(s).objectStore(s).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}finally{p.close()}};
    window.__putPlanner=async(s,v)=>{const p=await open();try{await new Promise((ok,no)=>{const tx=p.transaction(s,'readwrite');tx.objectStore(s).put(v);tx.oncomplete=ok;tx.onerror=()=>no(tx.error)})}finally{p.close()}};
    window.__queueNew=async(p,mark)=>{const db=await open();try{return await PEPlannerSyncClient.queuePlan(db,p,undefined,{shareNew:mark})}finally{db.close()}};
    await StudyPlanner.render();
   });
   return {context,page,name}
  }
  const pc=await device('pc',1280),tablet=await device('tablet',820),phone=await device('phone',390),other=await device('other',1000);
  const open=async d=>{await d.page.evaluate(()=>{document.getElementById('learningModal').classList.add('hidden');document.getElementById('learningBtn').click()});};
  const has=async(d,id)=>d.page.evaluate(id=>[...document.querySelectorAll('#plannerSelect option')].some(o=>o.value===id),id);
  const waitPlan=(d,id)=>until(()=>has(d,id),d.name+' '+id);
  const migration=async d=>(await d.page.evaluate(()=>__readPlanner('syncMeta'))).find(x=>x.key==='migration');
  // No device has approved initial migration; the cloud plan is nevertheless added safely.
  await tablet.page.evaluate(()=>{window.__holdGeneral=true});
  await open(tablet);await waitPlan(tablet,'synthetic-three');assert.equal(await tablet.page.evaluate(()=>Boolean(learningSyncRun)),true,'plan menu must not wait for general sync');
  await tablet.page.evaluate(()=>{window.__holdGeneral=false});
  for(const dev of [pc,phone,other]){await open(dev);await waitPlan(dev,'synthetic-three');assert.notEqual((await migration(dev))?.state,'ready')}
  assert.equal(calls.filter(x=>x.method==='POST').length,0,'initial reads only');
  // Use actual plan-generation controls while offline, then reconnect automatically.
  await pc.page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});window.dispatchEvent(new Event('offline'));});
  await pc.page.evaluate(()=>{document.getElementById('plannerManagement').open=true;const put=(id,v)=>{const x=document.getElementById(id);x.value=v;x.dispatchEvent(new Event('change',{bubbles:true}))};put('plannerCreateName','Synthetic future plan');put('plannerCreateStart','2026-12-01');put('plannerCreateEnd','2026-12-05');put('plannerCreateRounds','3');put('plannerCreateScope','target');document.getElementById('plannerCreatePreviewBtn').click();if(document.getElementById('plannerCreateApply').disabled)throw Error(document.getElementById('plannerCreatePreview').textContent);document.getElementById('plannerCreateApply').click()});
  let newId;await until(async()=>{const p=(await pc.page.evaluate(()=>__readPlanner('plans'))).find(x=>x.name==='Synthetic future plan');newId=p?.id;return !!newId},'local plan creation');
  await sleep(1100);assert(!cloud.has(newId),'offline plan not published');
  await pc.page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'))});
  await until(()=>cloud.has(newId),'automatic publication on reconnect');await until(async()=>!(await pc.page.evaluate(()=>__readPlanner('pendingOps'))).some(o=>o.planId===newId),'new publication receipt');
  for(const dev of [tablet,phone,other]){await open(dev);await waitPlan(dev,newId);const p=(await dev.page.evaluate(()=>__readPlanner('plans'))).find(x=>x.id===newId);assert.equal(await C.sha256(C.canonicalPlan(p)),cloud.get(newId).summary.activeHash)}
  // On receiving devices, use the real selector and show a matching schedule.
  await phone.page.evaluate(id=>{const e=document.getElementById('plannerSelect');e.value=id;e.dispatchEvent(new Event('change'));},newId);
  await phone.page.waitForFunction(()=>document.getElementById('plannerStats').textContent.includes('Synthetic future plan'));
  // Legacy pending plan and progress may not be auto-published before approval.
  const old=fixture('legacy-local');await tablet.page.evaluate(p=>__queueNew(p,false),old);
  await tablet.page.evaluate(()=>__putPlanner('progress',{key:'legacy-local|2026-11-28|T0002',planId:'legacy-local',date:'2026-11-28',topicId:'T0002',status:'done',dirty:true}));
  await open(tablet);await until(()=>tablet.page.evaluate(()=>!plannerSyncRun),'legacy hold');
  assert(!cloud.has(old.id));assert((await tablet.page.evaluate(()=>__readPlanner('pendingOps'))).some(o=>o.planId===old.id));
  // Existing same-ID local plan and existing records are never overwritten.
  const divergent=fixture('synthetic-collision','Local original');await phone.page.evaluate(p=>__putPlanner('plans',p),divergent);
  await seed(fixture('synthetic-collision','Cloud different'));await open(phone);await until(()=>phone.page.evaluate(()=>!plannerSyncRun),'same-ID preservation');
  assert.equal((await phone.page.evaluate(()=>__readPlanner('plans'))).find(x=>x.id===divergent.id).name,divergent.name);
  // A newly registered ID already used in the cloud cannot be overwritten.
  const collision=fixture('new-id-collision','Local new ID');await seed(fixture(collision.id,'Server ID already exists'));
  await phone.page.evaluate(p=>__queueNew(p,true),collision);await open(phone);
  await until(async()=> (await phone.page.evaluate(()=>__readPlanner('syncConflicts'))).some(c=>c.key===collision.id),'new-ID collision held');
  assert.equal(cloud.get(collision.id).summary.name,'Server ID already exists');
  // Invalid schedule chunks are not stored, but another plan can still arrive.
  const bad=fixture('synthetic-bad'),good=fixture('synthetic-good');await seed(bad);await seed(good);cloud.get(bad.id).chunks[0].chunkHash='0'.repeat(64);
  await open(other);await waitPlan(other,good.id);assert(!await has(other,bad.id));
  // Auth-required device cannot make planner requests or publish.
  await phone.page.evaluate(()=>{window.__active=false;if(plannerSyncTimer){clearTimeout(plannerSyncTimer);plannerSyncTimer=null}});
  await until(()=>phone.page.evaluate(()=>!plannerSyncRun),'phone idle');const before=calls.filter(x=>x.device==='phone').length;
  await open(phone);await sleep(500);assert.equal(calls.filter(x=>x.device==='phone').length,before);
  // In-flight approved migration must not be mutated.
  await other.page.evaluate(()=>__putPlanner('syncMeta',{key:'migration',state:'pending_retry'}));
  await until(()=>other.page.evaluate(()=>!plannerSyncRun),'approved retry idle');await seed(fixture('synthetic-later'));
  await open(other);await until(()=>other.page.evaluate(()=>!plannerSyncRun),'approved retry held');assert(!await has(other,'synthetic-later'));
  const writes=calls.filter(x=>x.method==='POST');assert(writes.length>=3);assert(writes.every(x=>x.device==='pc'&&x.action!=='saveStudyProgress'));
  console.log('PLANNER_AUTO_SHARE_CHROMIUM_PASS',JSON.stringify({profiles:4,viewports:[1280,820,390,1000],initialMigrationBypassOnlyForSafePlans:true,independentGeneralLock:true,newPlanCreatedViaUi:true,offlineReconnect:true,newPlanAcrossAllDevices:true,hashMatches:true,localDivergencePreserved:true,newIdCollisionHeld:true,oldPendingHeld:true,invalidHashRejected:true,authGate:true,approvedRetryProtected:true,syntheticWrites:writes.length,liveWrites:0}));
  for(const dev of [pc,tablet,phone,other])await dev.context.close();
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1});
