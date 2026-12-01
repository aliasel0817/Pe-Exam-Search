'use strict';
// Isolated Chromium + in-memory cloud; no real account, MASTER, messages or network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const C=require('../study-planner-sync.js'),R=require('../notification/study-notification-plan-reader.js');
let puppeteer;if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);else try{puppeteer=require('puppeteer-core')}catch(_){puppeteer=require('../../.qa-browser/node_modules/puppeteer-core')}
const root=path.resolve(__dirname,'..'),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const date=i=>new Date(Date.parse(today+'T00:00:00Z')+i*86400000).toISOString().slice(0,10);
function fixture(id,rounds,offset){
 const days=Array.from({length:rounds*2+1},(_,i)=>({date:date(offset+i),round:i===rounds*2?null:Math.floor(i/2)+1,ids:i===rounds*2?[]:[i%2?'T0002':'T0001'],groups:i===rounds*2?[]:['G01']}));
 return {id,name:'Synthetic '+rounds,start:days[0].date,end:days.at(-1).date,rounds,groups:{G01:'Synthetic'},days,entries:rounds*2};
}
const fixtures=[fixture('pe141-100d-2026',5,-4),fixture('quick-three',3,1),fixture('quick-seven',7,-12),fixture('quick-ended',3,-9),fixture('quick-five-full',5,1),fixture('quick-seven-full',7,1),fixture('quick-conflict',3,1)];
const master=[1,2,3,4,5].map(n=>({topicId:'T'+String(n).padStart(4,'0'),topicName:'Topic '+n,studyTarget:n===4?'N':'Y',domain:'SW',categoryCode:'G01'}));
const cloud=new Map(),stages=new Map(),calls=[];
async function seed(p){const c=await C.planChunks(p);cloud.set(p.id,{summary:{...c.meta,activeRevision:1,activeHash:c.snapshotHash,status:'ACTIVE'},chunks:c.chunks});}
const get=(action,data={})=>{
 calls.push({action,id:data.planId});
 if(action==='studyPlans')return {ok:true,plannerSyncVersion:1,plans:[...cloud.values()].map(x=>x.summary)};
 if(action==='studyPlanSchedule'){const x=cloud.get(data.planId);assert.equal(data.revision,x.summary.activeRevision);const from=data.offset||0,end=Math.min(from+(data.limit||100),x.chunks.length);return {ok:true,revision:x.summary.activeRevision,hash:x.summary.activeHash,chunks:x.chunks.slice(from,end),hasMore:end<x.chunks.length,nextOffset:end};}
 if(action==='studyProgress')return {ok:true,events:[],hasMore:false,highWatermark:0};
 throw Error('unexpected GET '+action);
};
async function post(action,d){
 calls.push({action,id:d.planId,base:d.baseRevision});
 if(action==='beginStudyPlanRevision'){assert.equal(d.baseRevision,cloud.get(d.planId).summary.activeRevision);stages.set(d.operationId,{...d,chunks:new Map()});return {ok:true,stageId:d.operationId};}
 const s=stages.get(d.operationId);assert(s);
 if(action==='putStudyPlanChunks'){for(const c of d.chunks)s.chunks.set(c.chunkKey,c);return {ok:true};}
 if(action==='commitStudyPlanRevision'){assert.equal(s.chunks.size,s.expectedChunks);const summary={...s.meta,activeRevision:s.baseRevision+1,activeHash:s.snapshotHash,status:'ACTIVE'},chunks=[...s.chunks.values()];assert.equal(d.snapshotHash,s.snapshotHash);const parsed=await C.parseChunks(summary,chunks);assert.equal(await C.sha256(C.canonicalPlan(parsed)),s.snapshotHash);Object.assign(summary,{dayCount:parsed.days.length,slotCount:parsed.days.reduce((n,d)=>n+d.ids.length,0),groupCount:Object.keys(parsed.groups).length});cloud.set(s.planId,{summary,chunks});return {ok:true,activeRevision:summary.activeRevision,activeHash:summary.activeHash};}
 throw Error('unexpected POST '+action);
}
const shell='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div class="learning-view-tabs"><button data-learning-view="today">Today</button></div><div id="learningList"></div><div id="learningPager"></div><script>let learningView="plan",learningPage=1,allTopics='+JSON.stringify(master)+';function renderLearningDashboard(){return StudyPlanner.render()}</script><script src="/study-planner-sync.js"></script><script src="/study-planner.js"></script>';
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');if(u.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(shell)}if(u.pathname==='/study-plans/pe141-100days.json'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(fixtures[0]))}if(/^\/study-planner(?:-sync|-sync-ux|-migration|-migration-ui)?\.js$/.test(u.pathname)){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(fs.readFileSync(path.join(root,u.pathname.slice(1))))}res.writeHead(404);res.end();});
async function run(){
 for(const p of fixtures)await seed(p);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking']});
 async function device(width){
  const ctx=await browser.createBrowserContext(),p=await ctx.newPage();await p.setViewport({width,height:900});await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(origin+'/')?r.continue():r.abort());await p.exposeFunction('qaGet',get);await p.exposeFunction('qaPost',post);await p.goto(origin+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.StudyPlanner&&document.getElementById('plannerQuickAdd'));
  await p.evaluate(async()=>{await StudyPlanner.render();window.qaDb=await new Promise((ok,no)=>{const q=indexedDB.open('pe-study-planner-v1',2);q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});window.qaAll=s=>new Promise((ok,no)=>{const q=qaDb.transaction(s).objectStore(s).getAll();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});window.qaPut=(s,v)=>new Promise((ok,no)=>{const tx=qaDb.transaction(s,'readwrite');tx.objectStore(s).put(v);tx.oncomplete=ok;tx.onerror=()=>no(tx.error)});await qaPut('syncMeta',{key:'migration',state:'ready'});window.PE_PLANNER_SYNC_TEST_ENABLED=true;window.PE_PLANNER_SYNC_TEST_TRANSPORT={get:qaGet,post:qaPost};await StudyPlanner.sync();});
  return {ctx,p};
 }
 const a=await device(1280),b=await device(390);
 for(const [id,remain] of [['quick-three',3],['pe141-100d-2026',3],['quick-seven',1],['quick-five-full',5],['quick-seven-full',7]]){
  const prior=await a.p.evaluate(async id=>{const sel=document.getElementById('plannerSelect');sel.value=id;sel.dispatchEvent(new Event('change'));await StudyPlanner.render();const p=(await qaAll('plans')).find(v=>v.id===id);await qaPut('progress',{key:id+'|'+p.days[0].date+'|T0001',planId:id,date:p.days[0].date,topicId:'T0001',status:'done'});return {p,progress:(await qaAll('progress')).filter(v=>v.planId===id)}},id);
  const preview=await a.p.evaluate(async()=>{const $=id=>document.getElementById(id);$('plannerQuickAdd').click();const text=$('plannerExtendPreview').textContent;const before=(await qaAll('pendingOps')).length;$('plannerExtendCancel').click();if($('plannerManagement').open||!$('plannerExtendApply').disabled)throw Error('cancel failed');if((await qaAll('pendingOps')).length!==before)throw Error('cancel wrote outbox');$('plannerQuickAdd').click();return {text,enabled:!$('plannerExtendApply').disabled};});
  assert(preview.enabled);assert(preview.text.includes(''+remain+'회독'));assert(preview.text.includes(''+2*remain+'건'));assert.equal(cloud.get(id).summary.activeRevision,1);
  // A MASTER update invalidates preview even when only the topic title changes.
  await a.p.evaluate(()=>{allTopics[2].topicName+=' changed';StudyPlanner.masterUpdated();if(!document.getElementById('plannerExtendApply').disabled)throw Error('stale preview accepted');document.getElementById('plannerQuickAdd').click();document.getElementById('plannerExtendApply').click();document.getElementById('plannerExtendApply').click();});
  await a.p.waitForFunction(async id=>(await qaAll('pendingOps')).some(o=>o.kind==='plan'&&o.planId===id)&&document.getElementById('plannerQuickAdd').disabled,{},id);
  const local=await a.p.evaluate(async id=>({p:(await qaAll('plans')).find(v=>v.id===id),progress:(await qaAll('progress')).filter(v=>v.planId===id),pending:(await qaAll('pendingOps')).filter(v=>v.planId===id)}),id);
  assert.equal(local.pending.length,1);assert.deepEqual(local.progress,prior.progress);assert.equal(local.p.entries,prior.p.days.reduce((n,d)=>n+d.ids.length,0)+2*remain);
  for(let i=0;i<local.p.days.length;i++){const d=local.p.days[i],old=prior.p.days[i];assert.deepEqual(d.ids.slice(0,old.ids.length),old.ids);assert.deepEqual(d.groups.slice(0,old.groups.length),old.groups);assert.equal(d.date,old.date);assert.equal(d.round,old.round);if(d.date<today||d.round===null)assert.deepEqual(d,old);assert(!d.ids.includes('T0004'));assert.equal(new Set(d.ids).size,d.ids.length)}
  for(const tid of ['T0003','T0005']){const days=local.p.days.filter(d=>d.ids.includes(tid));assert.equal(days.length,remain);assert.equal(new Set(days.map(d=>d.round)).size,remain);}
  assert.equal(cloud.get(id).summary.activeRevision,1);
  if(id==='quick-three'){const before=calls.length;const offline=await a.p.evaluate(async()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});try{return await StudyPlanner.sync()}finally{delete navigator.onLine}});assert.equal(offline.state,'offline');assert.equal(calls.length,before);assert.equal(cloud.get(id).summary.activeRevision,1);assert.equal(await a.p.evaluate(async()=>(await qaAll('pendingOps')).length),1);console.log('QUICK_ADD_OFFLINE_QUEUE_PASS');}
  const synced=await a.p.evaluate(()=>StudyPlanner.sync());assert.equal(synced.state,'synced');assert.equal(cloud.get(id).summary.activeRevision,2);
  const remote=cloud.get(id),sha=s=>crypto.createHash('sha256').update(s).digest('hex');
  const meta={id,name:remote.summary.name,start:remote.summary.start,end:remote.summary.end,rounds:remote.summary.rounds,activeRevision:2,activeHash:remote.summary.activeHash,dayCount:remote.summary.dayCount,slotCount:remote.summary.slotCount,groupCount:remote.summary.groupCount};
  const rows=remote.chunks.map(c=>[id,2,c.chunkKey,c.kind,c.date||'',c.round??'',c.partIndex,c.partCount,c.payloadJson,c.chunkHash]);
  const verified=R.verifySnapshot(meta,rows,sha);assert.equal(verified.verified,true);assert.deepEqual(verified.days.map(d=>d.ids),local.p.days.map(d=>d.ids));
  const mirror=await b.p.evaluate(async id=>{await StudyPlanner.sync();const p=(await qaAll('plans')).find(v=>v.id===id);return {hash:await PEPlannerSyncClient.sha256(PEPlannerSyncClient.canonicalPlan(p)),revision:(await qaAll('syncMeta')).find(v=>v.key==='plan:'+id).revision}},id);assert.equal(mirror.hash,remote.summary.activeHash);assert.equal(mirror.revision,2);
  console.log('QUICK_ADD_ROUND_PASS',JSON.stringify({id,rounds:prior.p.rounds,remaining:remain,added:2*remain,revision:2,notificationReader:true,mobileMirror:true}));
 }
 // Completed plan and no eligible days must not write.
 await a.p.evaluate(async()=>{const s=document.getElementById('plannerSelect');s.value='quick-ended';s.dispatchEvent(new Event('change'));await StudyPlanner.render();document.getElementById('plannerQuickAdd').click();if(!document.getElementById('plannerExtendApply').disabled)throw Error('ended plan enabled');});
 assert.equal(cloud.get('quick-ended').summary.activeRevision,1);
 // All layouts are checked at real Chromium viewport sizes (not physical devices).
 for(const width of [1280,820,390]){await b.p.setViewport({width,height:900});const result=await b.p.evaluate(async()=>{const s=document.getElementById('plannerSelect');s.value='quick-ended';s.dispatchEvent(new Event('change'));await StudyPlanner.render();document.getElementById('plannerQuickAdd').click();const e=document.getElementById('plannerQuickAdd'),r=e.getBoundingClientRect();return {width:innerWidth,right:r.right,left:r.left,buttonVisible:r.width>0,overflow:document.documentElement.scrollWidth>innerWidth};});assert(result.buttonVisible&&result.right<=width&&result.left>=0&&!result.overflow,JSON.stringify(result));console.log('QUICK_ADD_VIEWPORT_PASS',JSON.stringify(result));}
 // A different device's cloud revision must not be overwritten by a local pending extension.
 const conflictId='quick-conflict';
 await a.p.evaluate(async id=>{const s=document.getElementById('plannerSelect');s.value=id;s.dispatchEvent(new Event('change'));await StudyPlanner.render();document.getElementById('plannerQuickAdd').click();document.getElementById('plannerExtendApply').click();},conflictId);
 await a.p.waitForFunction(async id=>(await qaAll('pendingOps')).some(o=>o.kind==='plan'&&o.planId===id),{},conflictId);
 const changed={...fixtures.find(p=>p.id===conflictId),name:'Cloud independently changed'};
 await seed(changed);cloud.get(conflictId).summary.activeRevision=2;
 const remoteHash=cloud.get(conflictId).summary.activeHash,beforePosts=calls.filter(c=>c.action==='beginStudyPlanRevision').length;
 await a.p.evaluate(()=>StudyPlanner.sync());
 const held=await a.p.evaluate(async id=>({conflicts:(await qaAll('syncConflicts')).filter(c=>c.kind==='plan'&&c.key===id),pending:(await qaAll('pendingOps')).filter(c=>c.planId===id)}),conflictId);
 assert.equal(held.conflicts.length,1);assert.equal(held.pending.length,1);assert.equal(cloud.get(conflictId).summary.activeHash,remoteHash);assert.equal(calls.filter(c=>c.action==='beginStudyPlanRevision').length,beforePosts);
 console.log('QUICK_ADD_CLOUD_CONFLICT_PASS');
 console.log('QUICK_ADD_INTEGRATION_PASS',JSON.stringify({commitCount:calls.filter(c=>c.action==='commitStudyPlanRevision').length,endedPlanUnchanged:true,realWrites:0,realNotifications:0}));
 await a.ctx.close();await b.ctx.close();
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
}
run().catch(e=>{console.error(e.stack||e);process.exitCode=1});
