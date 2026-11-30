'use strict';
// Actual Chromium, isolated local preview; no live API, OAuth, or sends.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
let puppeteer;if(process.env.PE_PUPPETEER_MODULE)puppeteer=require(process.env.PE_PUPPETEER_MODULE);else try{puppeteer=require('puppeteer-core')}catch(_){puppeteer=require('../../.qa-browser/node_modules/puppeteer-core')}
const allowed=new Set(['study-notification-preview.html','study-notification-core.js','study-notification-panel.js']);
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://127.0.0.1').pathname.slice(1);if(!allowed.has(name)){res.writeHead(404);return res.end()}res.writeHead(200,{'Content-Type':name.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store'});res.end(fs.readFileSync(path.join(__dirname,name)))});
(async()=>{let browser;await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const base='http://127.0.0.1:'+server.address().port;
try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/chromium'),args:['--no-first-run','--disable-background-networking']});
 for(const width of [1280,820,390]){
 const ctx=await browser.createBrowserContext(),page=await ctx.newPage();await page.setViewport({width,height:900});
 const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));await page.setRequestInterception(true);
 page.on('request',req=>{if(req.url().startsWith(base+'/')||req.url().startsWith('data:'))req.continue();else{external.push(req.url());req.abort()}});
 await page.goto(base+'/study-notification-preview.html?qa=1',{waitUntil:'networkidle0'});
 await page.waitForFunction(()=>document.getElementById('qa-result').textContent!=='QA not run');
 const result=await page.$eval('#qa-result',x=>x.textContent);
 assert(result.startsWith('PASS_BROWSER_QA'),result);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('NOTIFICATION_PANEL_CHROMIUM_PASS '+width+' '+result);await ctx.close();
 }
}finally{if(browser)await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1});
