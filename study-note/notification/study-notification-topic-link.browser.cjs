'use strict';
// Real app HTML, isolated Chromium contexts, synthetic MASTER; no live traffic or records.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
let puppeteer;if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);else try{puppeteer=require('puppeteer-core')}catch(_){puppeteer=require('../../.qa-browser/node_modules/puppeteer-core')}
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'),file=path.resolve(root,'.'+decodeURIComponent(u.pathname));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end()}
 const types={'.js':'text/javascript; charset=utf-8','.json':'application/json','.html':'text/html; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(file));
});
const headers=['통합ID','구분','도메인','도메인명','대분류','대분류코드','코드','중요도','통합토픽','개념','키워드','암기법','관련토픽','상태','원본도메인','서브노트페이지','교재페이지','원본/연결행수','다중도메인','비고','학습대상','학습제외사유','등장배경','특징','기술요소·구성요소','필요성'];
const rows=Array.from({length:3000},(_,i)=>{
 const id='T'+String(i+1).padStart(4,'0');
 return [id,'1','QA','Synthetic domain','Synthetic group','QA01',String(i+1),'상','Synthetic '+id,'Concept '+id,'Keywords '+id,'','','ACTIVE','','','','0','','',id==='T2345'?'N':'Y','','','','',''];
});
const synthetic={
 topics:{ok:true,headers,rows,schemaVersion:1,sheetName:'Synthetic'},
 attachments:{ok:true,attachments:[]},
 pdfPageLinks:{ok:true,headers:['연결ID','통합ID','출처유형','원본열','페이지토큰','페이지번호','Drive파일ID','파일명'],rows:[]},
 pdfPageFiles:{ok:true,headers:['출처유형','페이지키','페이지번호','페이지토큰','페이지Drive파일ID','페이지파일명'],rows:[]}
};
const count=(calls,action)=>calls.filter(x=>x===action).length;
(async()=>{let browser;await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+server.address().port;
 try{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking']});
  for(const width of [1280,820,390]){
   const ctx=await browser.createBrowserContext(),page=await ctx.newPage();await page.setViewport({width,height:900});await page.setBypassServiceWorker(true);
   const calls=[],writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.setRequestInterception(true);
   page.on('request',req=>{
    const url=req.url();
    if(url.startsWith(origin+'/')||url.startsWith('data:'))return req.continue();
    const u=new URL(url);
    if(u.hostname==='script.google.com'&&u.pathname.startsWith('/macros/s/')){
     if(req.method()!=='GET'){writes.push(req.method());return req.abort()}
     const action=u.searchParams.get('action');calls.push(action);
     const body=synthetic[action]||{ok:false,message:'Isolated QA: unavailable'};
     return req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(body)});
    }
    return req.abort();
   });
   const go=query=>page.goto(origin+'/study-note.html'+query,{waitUntil:'domcontentloaded'});
   const ready=()=>page.waitForFunction(()=>learningSyncReady===true,{timeout:20000});
   const expectTopic=async id=>{
    await page.waitForFunction(id=>currentTopicId===id&&pendingNotificationTopicId===null&&document.getElementById('detailTopicId').textContent===id,{timeout:25000},id);
    assert.equal(await page.$eval('#detailTitle',e=>e.textContent),'Synthetic '+id);
    assert.equal(await page.$eval('#detailConcept',e=>e.textContent),'Concept '+id);
    assert.equal(await page.$eval('#detailKeywords',e=>e.textContent),'Keywords '+id);
   };
   // Cold in-app browser must use normal validated MASTER path, not select home.
   await go('?topicId=T1234');await ready();await expectTopic('T1234');
   for(const key of Object.keys(synthetic))assert.equal(count(calls,key),1,key+' cold fetch');
   assert.equal(await page.evaluate(()=>allTopics.length),3000);
   // Warm link has a different exact ID, even a non-target record; no MASTER fetch.
   await go('?topicId=T2345');await ready();await expectTopic('T2345');
   assert.equal(count(calls,'topics'),1);assert.equal(await page.$eval('#studyTargetFilter',e=>e.value),'ALL');
   // No link must preserve ordinary last-view restoration.
   await go('');await ready();await expectTopic('T2345');assert.equal(count(calls,'topics'),1);
   // Ambiguous/malformed links cannot initiate MASTER fetch or override selection.
   await go('?topicId=T1234&topicId=T1111');await ready();await expectTopic('T2345');assert.equal(count(calls,'topics'),1);
   assert((await page.$eval('#toast',e=>e.textContent)).includes('ID가 올바르지'));
   await go('?topicId=T1234%26redirect%3Dhttps%3A%2F%2Fevil.invalid');await ready();await expectTopic('T2345');assert.equal(count(calls,'topics'),1);
   // Unknown valid ID may make one ordinary refresh, but never claim to open it.
   await go('?topicId=T9999');await ready();
   await page.waitForFunction(()=>pendingNotificationTopicId==='T9999'&&document.getElementById('toast').textContent.includes('T9999')&&document.getElementById('toast').textContent.includes('찾지 못했습니다'),{timeout:25000});
   assert.equal(count(calls,'topics'),2);assert.notEqual(await page.evaluate(()=>currentTopicId),'T9999');
   assert.equal(await page.evaluate(()=>getAllLearningStates(db).then(x=>x.length)),0);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
   console.log('TOPIC_DEEP_LINK_CHROMIUM_PASS '+width+' cold/warm/exact/N/default/duplicate/malformed/not-found; synthetic writes 0');
   await ctx.close();
  }
 }finally{if(browser)await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1});
