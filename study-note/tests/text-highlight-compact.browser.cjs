"use strict";
// Actual production HTML/CSS and highlight controller. No auth, real storage,
// cloud API or production writes. The isolated in-memory store is a spy.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const puppeteer=require(process.env.PE_PUPPETEER_MODULE||"../../.qa-browser/node_modules/puppeteer-core");
const root=path.resolve(__dirname,"..");
const html=fs.readFileSync(path.join(root,"study-note.html"),"utf8").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"").replace(/<link\b[^>]*>/gi,"");
const css=fs.readFileSync(path.join(root,"text-highlight.css"),"utf8");
const widths=[1280,1180,820,430,390,320];
async function mount(browser,width){
 const page=await browser.newPage();page.setDefaultTimeout(7000);
 await page.setViewport({width,height:900,deviceScaleFactor:1,isMobile:width<=430,hasTouch:width<=430});
 await page.setRequestInterception(true);page.on("request",req=>req.abort());
 await page.setContent(html,{waitUntil:"domcontentloaded"});
 await page.addStyleTag({content:css});
 await page.addScriptTag({path:path.join(root,"text-highlight-core.js")});
 await page.evaluate(()=>{
  document.getElementById("topicDetail").classList.remove("hidden");
  document.getElementById("bottomNav").classList.remove("hidden");
  const field=document.getElementById("detailConcept");field.textContent="형광펜 가독성 검수용 본문. 원문 보존 및 선택을 검사합니다.";
  // Actual main DOM. Explicitly expose detail for the isolated mobile view.
  for(let e=field;e&&e!==document.body;e=e.parentElement){e.classList.remove("hidden");e.hidden=false;if(getComputedStyle(e).display==="none")e.style.display="block";}
  const model=window.__qa={count:0,conflicts:0,saveError:"",cloudPending:false,localPending:false,syncing:false,syncs:0,opens:0,ready:true,rows:[],undo:false};
  window.StudyTextHighlightStorage={create:()=>({
   status:()=>({...model,count:model.rows.length}),
   list:()=>model.rows,
   canUndo:()=>model.undo,
   add:async(topic,anchors,color)=>{model.rows=anchors.map((a,i)=>({...a,color,key:"qa-"+i,topicId:topic,modifiedAt:"2026-12-02T00:00:00Z"}));model.undo=true;},
   recolor:async(keys,color)=>{for(const a of model.rows)if(keys.includes(a.key))a.color=color;},
   remove:async keys=>{model.rows=model.rows.filter(a=>!keys.includes(a.key));},
   undo:async()=>{model.rows=[];model.undo=false;}
  })};
 });
 await page.addScriptTag({path:path.join(root,"text-highlights.js")});
 await page.evaluate(()=>{const q=window.__qa;window.StudyTextHighlights.mount({topicId:()=>"TQA",ready:()=>q.ready,cloudState:()=>({syncing:q.syncing,ready:true}),sync:async()=>{q.syncs++;},openConflicts:()=>{q.opens++;},toast:()=>{}});});
 await page.waitForFunction(()=>document.querySelector(".text-highlight-status")?.textContent.includes("표시 0개"));
 return page;
}
function measure(page){return page.evaluate(()=>{
 const bar=document.querySelector("#textHighlightBar"),s=bar.querySelector(".text-highlight-status"),row=bar.querySelector(".text-highlight-row"),toggle=bar.querySelector(".text-highlight-dock-toggle"),nav=document.getElementById("bottomNav");
 const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
 return {bar:box(bar),nav:box(nav),status:box(s),rowHidden:row.hidden,expanded:toggle.getAttribute("aria-expanded"),docked:bar.parentElement===nav,help:!!bar.querySelector(".text-highlight-help,.text-highlight-label"),scroll:row.scrollWidth,client:row.clientWidth,live:s.getAttribute("aria-live"),role:s.getAttribute("role"),full:s.textContent===s.title,buttons:[...row.querySelectorAll("button:not([hidden])")].map(box)};
});}
(async()=>{let browser;
 try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||process.env.CHROME_BIN,args:["--no-sandbox","--disable-background-networking","--disable-extensions","--no-first-run"]});
 for(const width of widths){
  const page=await mount(browser,width);
  const closed=await measure(page);
  assert(closed.docked&&closed.rowHidden&&closed.expanded==="false","initial collapsed "+width);
  assert(closed.bar.w<=45&&closed.bar.bottom<closed.nav.y,"compact toggle above nav "+width);
  await page.click("#textHighlightBar .text-highlight-dock-toggle");
  const q=await measure(page);
  assert(q.bar.w>0&&q.docked&&!q.rowHidden&&q.expanded==="true","visible floating tools "+width);
  assert(!q.help&&q.status.w<=1,"no visible labels "+width);
  assert.equal(q.live,"polite");assert.equal(q.role,"status");assert(q.full);
  assert(q.scroll<=q.client+1,"no horizontal overflow "+width);
  assert(q.bar.x>=0&&q.bar.right<=width+1&&q.bar.bottom<q.nav.y,"within viewport and above nav "+width);
  assert(q.buttons.every(b=>b.right<=q.bar.right+1),"controls must fit");
  await page.evaluate(()=>document.getElementById("bottomNav").classList.add("nav-collapsed"));
  const foldedNav=await measure(page);
  assert(!foldedNav.rowHidden&&foldedNav.bar.bottom<foldedNav.nav.y,"independent collapse "+width);
  await page.evaluate(()=>document.getElementById("bottomNav").classList.remove("nav-collapsed"));
  await page.click("#textHighlightBar .text-highlight-dock-toggle");
  assert((await measure(page)).rowHidden);
  await page.click("#textHighlightBar .text-highlight-dock-toggle");
  // Warning, sync and conflict controls remain visible and accessible.
  await page.evaluate(()=>{window.__qa.conflicts=2;StudyTextHighlights.refresh();});
  await page.waitForFunction(()=>document.querySelector(".text-highlight-status").textContent.includes("충돌"));
  await page.evaluate(()=>{[...document.querySelectorAll("#textHighlightBar button")].find(b=>b.textContent.startsWith("충돌 확인")).click();});
  assert.equal(await page.evaluate(()=>window.__qa.opens),1);
  await page.evaluate(()=>{window.__qa.conflicts=0;window.__qa.saveError="검수용 저장 오류";StudyTextHighlights.refresh();});
  await page.waitForFunction(()=>document.querySelector(".text-highlight-status").textContent.includes("검수용 저장 오류"));
  const warning=await measure(page);assert(warning.full&&warning.scroll<=warning.client+1);
  assert.equal(await page.$eval("#textHighlightBar .text-highlight-dock-toggle",e=>e.dataset.warning),"true");
  await page.evaluate(()=>{window.__qa.saveError="";[...document.querySelectorAll("#textHighlightBar button")].find(b=>b.textContent.includes("동기화")).click();});
  await page.waitForFunction(()=>window.__qa.syncs===1);
  await page.click("#textHighlightBar .text-highlight-mode");
  assert.equal(await page.$eval("#textHighlightBar .text-highlight-mode",e=>e.getAttribute("aria-pressed")),"true");
  await page.evaluate(()=>{const field=document.getElementById("detailConcept"),r=document.createRange();r.setStart(field.firstChild,0);r.setEnd(field.firstChild,4);getSelection().removeAllRanges();getSelection().addRange(r);document.activeElement?.blur();});
  // Toolbar pointerdown explicitly captures selection, even if the popover is outside the synthetic viewport.
  await page.evaluate(()=>{const swatch=document.querySelector("#textHighlightBar [data-color]");swatch.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerType:"mouse",cancelable:true}));swatch.click();});
  await page.waitForFunction(()=>document.querySelector(".text-highlight-status").textContent.startsWith("표시 1개"));
  await page.waitForFunction(()=>[...document.querySelectorAll("#textHighlightBar button")].find(b=>b.textContent.includes("실행 취소"))?.disabled===false);
  await page.evaluate(()=>[...document.querySelectorAll("#textHighlightBar button")].find(b=>b.textContent.includes("실행 취소")).click());
  await page.waitForFunction(()=>document.querySelector(".text-highlight-status").textContent.startsWith("표시 0개"));
  assert.equal(await page.$eval("#detailConcept",e=>e.textContent),"형광펜 가독성 검수용 본문. 원문 보존 및 선택을 검사합니다.");
  await page.close();console.log("HIGHLIGHT_FLOATING_DOCK_PASS",width);
 }
 }finally{if(browser)await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});