'use strict';
// Real isolated Chromium; synthetic plans, no production API or user browser.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
let puppeteer;
if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);
else try{puppeteer=require('puppeteer-core');}catch(_){puppeteer=require('../../.qa-browser/node_modules/puppeteer-core');}
const root=path.resolve(__dirname,'..');
const bundled={id:'pe141-100d-2026',name:'Synthetic 5 rounds',rounds:5,start:'2026-11-28',end:'2026-12-02',groups:{G01:'Test'},days:Array.from({length:5},(_,i)=>({date:new Date(Date.UTC(2026,10,28+i)).toISOString().slice(0,10),round:i+1,ids:['T0001'],groups:['G01']}))};
const shell='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div class="learning-view-tabs"><button data-learning-view="today">Today</button></div><div id="learningList"></div><div id="learningPager"></div><script>let learningView="plan",learningPage=1,allTopics=[{topicId:"T0001",topicName:"One"},{topicId:"T0002",topicName:"Two"}];function renderLearningDashboard(){return StudyPlanner.render()}</script><script src="/study-planner-sync.js"></script><script src="/study-planner.js"></script>';
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(shell)}
 if(url.pathname==='/study-plans/pe141-100days.json'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(bundled))}
 if(/^\/study-planner(?:-sync|-sync-ux|-migration|-migration-ui)?\.js$/.test(url.pathname)){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(fs.readFileSync(path.join(root,url.pathname.slice(1))))}
 res.writeHead(404);res.end();
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;try{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking']});
  const origin='http://127.0.0.1:'+server.address().port;
  for(const [width,ready] of [[820,true],[390,false]]){
   const context=await browser.createBrowserContext(),page=await context.newPage();
   await page.setViewport({width,height:900});
   await page.setRequestInterception(true);
   page.on('request',req=>req.url().startsWith(origin+'/')?req.continue():req.abort());
   await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.StudyPlanner&&document.getElementById('plannerSelect'));
   await page.evaluate(()=>StudyPlanner.render());
   await page.waitForFunction(()=>document.querySelectorAll('#plannerSelect option').length===1);
   const result=await page.evaluate(async ready=>{
    const C=window.PEPlannerSyncClient,eq=(a,b,m)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(m+': '+JSON.stringify(a)+' != '+JSON.stringify(b))};
    const db=await new Promise((ok,no)=>{const r=indexedDB.open('pe-study-planner-v1',2);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
    const all=s=>new Promise((ok,no)=>{const r=db.transaction(s).objectStore(s).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
    const put=(s,v)=>new Promise((ok,no)=>{const t=db.transaction(s,'readwrite');t.objectStore(s).put(v);t.oncomplete=ok;t.onerror=()=>no(t.error)});
    const five=(await all('plans'))[0],three={id:'synthetic-three',name:'Synthetic 3 rounds',start:'2026-11-28',end:'2026-11-30',rounds:3,groups:{G01:'Test'},days:[1,2,3].map((round,i)=>({date:'2026-11-'+(28+i),round,ids:['T0002'],groups:['G01']})),entries:3};
    const f=await C.planChunks(five),t=await C.planChunks(three),byId=new Map([[five.id,f],[three.id,t]]);
    const summaries=[f,t].map(p=>({...p.meta,activeRevision:1,activeHash:p.snapshotHash}));
    let failProgress=ready,posts=0,gets=0;
    const transport={get:async(action,data={})=>{
     gets++;
     if(action==='studyPlans')return {ok:true,plannerSyncVersion:1,plans:summaries};
     if(action==='studyPlanSchedule'){const p=byId.get(data.planId);return {ok:true,revision:1,hash:p.snapshotHash,chunks:p.chunks,hasMore:false}}
     if(action==='studyProgress'){if(failProgress)throw Error('synthetic progress transport failure');return {ok:true,events:[],hasMore:false,highWatermark:0}}
     throw Error('unexpected GET '+action)
    },post:async()=>{posts++;throw Error('unexpected remote write')}};
    window.PE_PLANNER_SYNC_TEST_ENABLED=true;window.PE_PLANNER_SYNC_TEST_TRANSPORT=transport;
    if(ready){
     await put('syncMeta',{key:'migration',state:'ready'});
     let rejected=false;try{await StudyPlanner.sync()}catch(e){rejected=e.message.includes('synthetic progress transport failure')}
     eq(rejected,true,'error still reported');
     eq(document.getElementById('plannerSyncStatus').textContent.includes('실패'),true,'error status not hidden');
     eq(getComputedStyle(document.getElementById('plannerFirstSyncAction')).display,'none','integrated device does not show migration action');
     const local=(await all('plans')).find(p=>p.id===three.id);
     eq(await C.sha256(C.canonicalPlan(local)),t.snapshotHash,'download committed before error');
     eq([...document.querySelectorAll('#plannerSelect option')].map(o=>o.value).sort(),[five.id,three.id].sort(),'both plans visible despite progress failure');
     failProgress=false;eq((await StudyPlanner.sync()).state,'synced','retry succeeds');
    }else{
     eq((await StudyPlanner.sync()).state,'migration-required','first migration gate');
     eq(gets,0,'no remote reads from unapproved sync');
     eq((await all('plans')).length,1,'no first-migration bypass');
     eq(document.getElementById('plannerFirstSyncAction').hidden,false,'first migration action visible');
     document.getElementById('plannerFirstSyncAction').click();
     eq(document.getElementById('plannerManagement').open,true,'existing wizard exposed');
     for(let i=0;i<100&&!window.PEPlannerMigration;i++)await new Promise(r=>setTimeout(r,20));
     const M=window.PEPlannerMigration;
     const backup=await M.backup(db),snap=await M.storeBackup(db,backup);
     await M.confirmBackup(db,snap.id,backup);await M.compare(db,snap.id,transport);
     const result=await M.apply(db,snap.id,{uploadPlans:false,downloadPlans:true,uploadProgress:false,downloadProgress:true},transport,true);
     eq(result.ready,true,'approved migration ready');
     await StudyPlanner.render();
    }
    eq([...document.querySelectorAll('#plannerSelect option')].map(o=>o.value).sort(),[five.id,three.id].sort(),'both selectable');
    const select=document.getElementById('plannerSelect');select.value=three.id;select.dispatchEvent(new Event('change'));
    await StudyPlanner.render();
    eq(select.value,three.id,'three selected');
    eq(document.querySelector('.planner-topic').dataset.planTopic,'T0002','three schedule displayed');
    eq((await all('plans')).length,2,'exact two plans');eq(posts,0,'no remote writes');
    const downloaded=(await all('plans')).find(p=>p.id===three.id);
    eq(await C.sha256(C.canonicalPlan(downloaded)),t.snapshotHash,'plan hash retained');
    db.close();return {width:innerWidth,ready,options:[...select.options].map(o=>o.value),threeSchedule:true,posts};
   },ready);
   console.log('COMBO_CHROMIUM_PASS',JSON.stringify(result));await context.close();
  }
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1});
