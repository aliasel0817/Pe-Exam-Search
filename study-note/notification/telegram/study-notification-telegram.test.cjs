'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const core=require('../study-notification-core.js'),legacy=require('../study-notification-service.js'),tg=require('./study-notification-telegram.js'),{build}=require('./build-telegram-gas.cjs');
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS '+name);}
const copy=v=>JSON.parse(JSON.stringify(v));
function memory(){
 const state=new Map();let locked=false;
 return {state,isLocked:()=>locked,exclusive(fn){assert.equal(locked,false);locked=true;try{return fn({get:k=>state.has(k)?copy(state.get(k)):null,list:p=>[...state].filter(([k])=>k.startsWith(p)).map(([key,value])=>({key,value:copy(value)})),commit:changes=>changes.forEach(c=>state.set(c.key,copy(c.value)))});}finally{locked=false;}}};
}
const owner='synthetic-telegram-owner',planId='synthetic-plan',start=Date.parse('2026-12-02T08:00:00+09:00'),date='2026-12-02';
const settings={...core.DEFAULTS,enabled:true,planId,fields:['concept','keywords']};
const plan={id:planId,name:'Synthetic',start:date,end:date,rounds:3,verified:true,activeRevision:1,activeHash:'a'.repeat(64),days:[{date,round:1,ids:['T0001','T0002','T0003']}]};
const topics=new Map(plan.days[0].ids.map((id,i)=>[id,{topicId:id,topicName:'Synthetic '+i,concept:'가나다 🧪 <>& '.repeat(40),keywords:'K'}]));
const token='12345678:'+'X'.repeat(40),binding={botId:'12345678',chatId:'987654321',userId:'987654321'};
const accepted=(n=1,chat=987654321)=>({httpStatus:200,body:{ok:true,result:{message_id:n,chat:{id:chat,type:'private'}}}});
const rejected=n=>({httpStatus:n,body:{ok:false,error_code:n,parameters:{retry_after:120}}});
function fixture(over={}){
 const store=memory(),calls=[];let now=start,approved=true,state=null,reply=accepted();
 const transport=tg.createTransport({token,binding,ownerId:owner,dailyBudget:over.dailyBudget??600,monthlyBudget:18600},{
  now:()=>now,approved:()=>approved,assertLocked:store.isLocked,readState:()=>state&&copy(state),writeState:s=>{state=copy(s);},
  sleep:ms=>{now+=ms;},request:(method,payload)=>{calls.push({method,payload:copy(payload),at:now,budget:state.daily});if(reply instanceof Error)throw reply;return copy(reply);}
 });
 const service=legacy.withProfile(tg.profile);
 service.saveSettings(store,owner,0,settings);
 const deps={now:()=>now,ready:transport.ready,loadVerifiedPlan:()=>plan,isPlanCurrent:()=>true,loadTopic:(_o,id)=>topics.get(id),isTopicEligible:(_o,id)=>topics.has(id),sendSelf:transport.sendSelf,scheduleAllowed:core.isOperatingSchedule};
 return {store,calls,transport,service,deps,setNow:v=>{now=v;},setApproved:v=>{approved=v;},setReply:v=>{reply=v;},state:()=>state,run:()=>service.runTick(store,owner,deps)};
}
test('original Kakao remains default 200-character profile',()=>{
 const prepared=core.prepareTopic(topics.get('T0001'),settings);
 assert.ok(prepared.parts.length>1);assert.ok(prepared.parts.every(p=>p.message.length<=200));
 assert.equal(core.classifyKakaoOutcome(200,{result_code:0}),'confirmed');
 assert.equal(core.classifyKakaoOutcome(200,{ok:true,result:{message_id:1}}),'unknown');
});
test('Telegram 4096 UTF-16 limit, exact body recovery, valid surrogates and headings',()=>{
 const topic={...topics.get('T0001'),concept:'한글🚀\n<>&'.repeat(2000)};
 const p=tg.prepareTopic(topic,settings);
 assert.ok(p.parts.length>1);assert.equal(p.parts.map(x=>x.text).join(''),core.buildBody(topic,settings.fields));
 assert.ok(p.parts.every(x=>x.message.length<=4096&&!/[\uD800-\uDBFF]$/.test(x.text)&&!/^[\uDC00-\uDFFF]/.test(x.text)));
 assert.equal(p.parts[0].part,1);assert.equal(p.parts.at(-1).total,p.parts.length);
 assert.equal(tg.prepareTopic(topics.get('T0001'),settings).parts.length,1);
});
test('strict Telegram response classifications',()=>{
 assert.equal(tg.classifyOutcome(200,{ok:true,result:{message_id:1}}),'confirmed');
 for(const n of [400,401,403,404,429])assert.equal(tg.classifyOutcome(n,{ok:false,error_code:n}),'rejected');
 for(const [n,b] of [[0,null],[500,{ok:false,error_code:500}],[200,{ok:true}],[200,{result_code:0}],[403,{ok:true}],[200,{ok:true,result:{message_id:0}}]])assert.equal(tg.classifyOutcome(n,b),'unknown');
});
test('token and bot identity exact, private destination required',()=>{
 assert.equal(tg.verifiedBot(token,{ok:true,result:{is_bot:true,id:12345678}}),'12345678');
 assert.throws(()=>tg.verifiedBot(token,{ok:true,result:{is_bot:true,id:12}}));
 assert.equal(tg.validateBinding(binding,token),true);
 assert.equal(tg.validateBinding({...binding,chatId:'42'},token),false);
 assert.equal(tg.validateBinding(binding,'bad-token'),false);
});
test('pairing exact fresh challenge, unique private user, no first-chat auto-binding',()=>{
 const c={code:'b'.repeat(32),createdAt:start},m={from:{id:987654321,is_bot:false},chat:{id:987654321,type:'private'},date:start/1000,text:'/start '+c.code};
 const body=rows=>({ok:true,result:rows.map(message=>({message}))});
 assert.deepEqual(tg.pairingCandidate(body([m,m]),c,start+1000),{chatId:binding.chatId,userId:binding.userId});
 for(const x of [{...m,text:'/start'},{...m,date:start/1000-1},{...m,chat:{...m.chat,type:'group'}},{...m,from:{...m.from,is_bot:true}},{...m,from:{...m.from,id:12}}])assert.throws(()=>tg.pairingCandidate(body([x]),c,start+1000));
 assert.throws(()=>tg.pairingCandidate(body([m,{...m,from:{...m.from,id:12},chat:{...m.chat,id:12}}]),c,start+1000));
 assert.throws(()=>tg.pairingCandidate(body([m]),c,start+600001));
});
test('message destination and fixed topic URL, no paid broadcast, no parse mode',()=>{
 const p=tg.makePayload(binding,'<>& original','T0001');
 assert.equal(p.chat_id,binding.chatId);assert.equal(p.text,'<>& original');assert.equal(p.allow_paid_broadcast,false);
 assert.equal(p.reply_markup.inline_keyboard[0][0].url,tg.LINK+'?topicId=T0001');assert.equal(p.parse_mode,undefined);
 assert.throws(()=>tg.makePayload(binding,'x','https://evil.invalid'));
});
test('scheduler sends two topics, accounts before request, no same-slot duplicate',()=>{
 const f=fixture();const r=f.run();assert.equal(r.confirmedParts,2);assert.equal(f.calls.length,2);
 assert.ok(f.calls[1].at-f.calls[0].at>=1200);assert.deepEqual(f.calls.map(c=>c.budget),[1,2]);
 assert.equal(f.run().reason,'rate-held');f.setNow(start+300000);assert.equal(f.run().confirmedParts,1);
 assert.equal(f.service.status(f.store,owner,date).confirmed,3);f.setNow(start+600000);assert.equal(f.run().reason,'nothing-to-send');assert.equal(f.calls.length,3);
});
// Reproduce the observed 15:44:45 trigger, reservation and guard crossing 15:45.
function delayAfterSendingMarker(f,when){
 const exclusive=f.store.exclusive.bind(f.store);let delayed=false;
 f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
  tx.commit(changes);
  if(!delayed&&changes.some(c=>c.value.state==='sending')){delayed=true;f.setNow(when);}
 }}));
}
test('late Telegram slot completes within the existing runtime deadline; old behavior reproduces pending',()=>{
 const t=Date.parse(date+'T15:44:47.834+09:00');
 const old=fixture();old.setNow(t);old.deps.executionDeadline=t+30000;delayAfterSendingMarker(old,t+14000);
 const strict=legacy.withProfile({...tg.profile,completeClaimWithinRuntime:false});
 const blocked=strict.runTick(old.store,owner,old.deps);
 assert.equal(blocked.reserved,1);assert.equal(blocked.attempted,0);assert.equal(old.calls.length,0);
 assert.equal(strict.status(old.store,owner,date).pending,1);
 const f=fixture();f.setNow(t);f.deps.executionDeadline=t+30000;delayAfterSendingMarker(f,t+14000);
 const sent=f.run();assert.equal(sent.reserved,2);assert.equal(sent.attempted,2);assert.equal(sent.confirmedParts,2);
 assert.equal(f.calls.length,2);assert.ok(f.calls[0].at>Date.parse(date+'T15:45:00+09:00'));
 assert.equal(f.run().reason,'rate-held');
 f.setNow(t+300000);f.deps.executionDeadline=t+330000;
 assert.equal(f.run().confirmedParts,1);assert.equal(f.calls.length,3);
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
 // The already-persisted pending job produced by the old version is resumable.
 old.setNow(t+300000);old.deps.executionDeadline=t+330000;
 const resumed=old.run();assert.equal(resumed.confirmedParts,3);assert.equal(resumed.reserved,2);
 assert.equal(old.calls.length,3);assert.equal(new Set(old.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});
test('late plan verification does not waste a Telegram slot if runtime and day still valid',()=>{
 const f=fixture(),t=Date.parse(date+'T15:44:59+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;
 const load=f.deps.loadVerifiedPlan;f.deps.loadVerifiedPlan=(...a)=>{f.setNow(t+3000);return load(...a);};
 assert.equal(f.run().confirmedParts,2);assert.equal(f.calls.length,2);
});
test('cross-slot completion never bypasses 18:00 or the runtime deadline',()=>{
 for(const [time,delay,reason] of [['17:59:50',11000,'outside-window'],['15:44:47',31000,'runtime-deadline']]){
  const f=fixture(),t=Date.parse(date+'T'+time+'+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;delayAfterSendingMarker(f,t+delay);
  const r=f.run();assert.equal(r.reserved,1);assert.equal(r.attempted,0);assert.equal(r.deferredReason,reason);assert.equal(f.calls.length,0);
  assert.equal(f.service.status(f.store,owner,date).pending,1);
 }
});
test('approval or plan revocation still stops a claimed Telegram message before network I/O',()=>{
 for(const reason of ['not-ready','plan-changed']){
  const f=fixture(),t=Date.parse(date+'T15:44:47+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;
  const exclusive=f.store.exclusive.bind(f.store);let changed=false;
  f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
   tx.commit(changes);
   if(!changed&&changes.some(c=>c.value.state==='sending')){changed=true;if(reason==='not-ready')f.setApproved(false);else f.deps.isPlanCurrent=()=>false;}
  }}));
  const r=f.run();assert.equal(r.reserved,1);assert.equal(r.attempted,0);assert.equal(r.deferredReason,reason);assert.equal(f.calls.length,0);
 }
});

test('disabled gate and end window prevent network',()=>{
 const f=fixture();f.setApproved(false);assert.equal(f.run().reason,'not-ready');assert.equal(f.calls.length,0);
 f.setApproved(true);f.setNow(Date.parse(date+'T18:00:00+09:00'));assert.equal(f.run().reason,'outside-window');assert.equal(f.calls.length,0);
});
test('durable unknown outcome held, never blindly retried',()=>{
 const f=fixture();f.setReply(new Error('synthetic uncertain'));f.run();assert.equal(f.calls.length,1);assert.equal(f.service.status(f.store,owner,date).unknown,1);
 f.setReply(accepted());f.setNow(start+300000);f.run();
 const urls=f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url);
 assert.equal(urls.filter(x=>x.endsWith('T0001')).length,1);assert.equal(f.service.status(f.store,owner,date).unknown,1);
});
test('mismatched provider chat is unknown, no false success',()=>{
 const f=fixture();f.setReply(accepted(1,12));f.run();assert.equal(f.service.status(f.store,owner,date).unknown,1);assert.equal(f.service.status(f.store,owner,date).confirmed,0);
});
test('429 hold and 403 fail closed',()=>{
 const f=fixture();f.setReply(rejected(429));f.run();assert.equal(f.calls.length,1);assert.equal(f.service.status(f.store,owner,date).rejected,1);assert.ok(f.state().cooldownUntil>=start+120000);
 f.store.exclusive(()=>assert.equal(f.transport.ready(owner),false));
 const g=fixture();g.setReply(rejected(403));g.run();assert.equal(g.state().blocked,true);g.setNow(start+300000);assert.equal(g.run().reason,'not-ready');assert.equal(g.calls.length,1);
});
test('daily local budget and durable debit protect free usage',()=>{
 const f=fixture({dailyBudget:1});assert.equal(f.run().confirmedParts,1);assert.equal(f.calls.length,1);f.setNow(start+300000);assert.equal(f.run().reason,'not-ready');assert.equal(f.state().daily,1);
});
test('trusted lock and deadline guard enforced',()=>{
 const f=fixture();assert.throws(()=>f.transport.ready(owner));
 f.store.exclusive(()=>{assert.equal(f.transport.sendSelf(owner,'x',start,()=>true,'T0001').notAttempted,true);assert.equal(f.transport.sendSelf(owner,'x',start+10000,()=>false,'T0001').notAttempted,true);});
 assert.equal(f.calls.length,0);
});
test('final source guard cannot cross the hard window or runtime deadline before API I/O',()=>{
 for(const [startAt,endAt] of [[date+'T17:59:59+09:00',date+'T18:00:00+09:00'],[date+'T15:44:59+09:00',date+'T15:45:00+09:00']]){
  const f=fixture(),end=Date.parse(endAt);f.setNow(Date.parse(startAt));
  let checks=0;
  f.store.exclusive(()=>assert.equal(f.transport.sendSelf(owner,'synthetic',end,()=>{if(++checks===3)f.setNow(end);return true;},'T0001').notAttempted,true));
  assert.equal(checks,3);assert.equal(f.calls.length,0);
 }
});


// Stable-cadence v3 automatic-only path. All clocks, source reads and I/O are
// synthetic. The legacy Kakao and direct test-send path remain unchanged.
function v3Tick(f,at,delay=0){
 f.setNow(at+delay);f.deps.invocationStartedAt=at;f.deps.executionDeadline=at+30000;f.deps.finalNetworkGuard=true;
 return f.run();
}
test('v2 stored claim migrates without loss; slightly early next timer is accepted',()=>{
 const f=fixture(),t=Date.parse(date+'T08:04:50+09:00');
 const old=legacy.withProfile({...tg.profile,stableCadence:false,efficientAutomatic:false});
 f.setNow(t);f.deps.executionDeadline=t+30000;
 assert.equal(old.runTick(f.store,owner,f.deps).confirmedParts,2);
 const next=t+295000;
 f.setNow(next);f.deps.executionDeadline=next+30000;
 assert.equal(old.runTick(f.store,owner,f.deps).reason,'rate-held');
 assert.equal(v3Tick(f,next,5000).confirmedParts,1);
 assert.equal(f.calls.length,3);
 assert.equal(v3Tick(f,next+10000).reason,'rate-held');
});
test('v3 journal receipt and slot remain readable by v2; no replay after rollback',()=>{
 const f=fixture(),t=start+285000;
 assert.equal(v3Tick(f,t,4000).confirmedParts,2);
 const old=legacy.withProfile({...tg.profile,stableCadence:false,efficientAutomatic:false});
 f.setNow(t+30000);f.deps.executionDeadline=t+60000;
 assert.equal(old.runTick(f.store,owner,f.deps).reason,'rate-held');
 f.setNow(t+300000);f.deps.executionDeadline=t+330000;
 assert.equal(old.runTick(f.store,owner,f.deps).confirmedParts,1);
 assert.equal(f.calls.length,3);
 assert.equal(v3Tick(f,t+600000).reason,'nothing-to-send');
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});

test('stable slot uses invocation start, and blocks adjacent-boundary bursts across plans',()=>{
 const f=fixture(),t=Date.parse(date+'T08:04:45+09:00');
 assert.equal(v3Tick(f,t,18000).confirmedParts,2);
 const slot=[...f.store.state].find(([k])=>k.startsWith('slot|'))[1];
 assert.equal(JSON.parse(slot.claimedKey)[3],480);assert.equal(slot.claimedAt,t);
 const s=f.service.readSettings(f.store,owner);
 assert.equal(f.service.saveSettings(f.store,owner,s.version,{...s.settings,planId:'synthetic-other'}).ok,true);
 assert.equal(v3Tick(f,t+24000).reason,'rate-held');
 assert.equal(f.calls.length,2);
 assert.equal(f.service.saveSettings(f.store,owner,s.version+1,s.settings).ok,true);
 assert.equal(v3Tick(f,t+295000,7000).confirmedParts,1);
});
test('optimized automatic preserves fresh final source checks, deadline, private binding and receipt',()=>{
 for(const reason of ['plan-changed','topic-ineligible','not-ready','runtime-deadline','outside-window']){
  const f=fixture(),t=Date.parse(date+(reason==='outside-window'?'T17:59:50+09:00':'T08:04:45+09:00'));
  let changed=false;
  const exclusive=f.store.exclusive.bind(f.store);
  f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
   tx.commit(changes);
   if(!changed&&changes.some(c=>c.value.state==='sending')){
    changed=true;
    if(reason==='plan-changed')f.deps.isPlanCurrent=()=>false;
    if(reason==='topic-ineligible')f.deps.isTopicEligible=()=>false;
    if(reason==='not-ready')f.setApproved(false);
    if(reason==='runtime-deadline')f.setNow(t+31000);
    if(reason==='outside-window')f.setNow(t+11000);
   }
  }}));
  const r=v3Tick(f,t);assert.equal(r.reserved,1,reason);assert.equal(r.attempted,0,reason);assert.equal(f.calls.length,0,reason);
  assert.equal(r.deferredReason,reason);
  assert.equal(f.service.status(f.store,owner,date).pending,1);
 }
 const f=fixture();let planChecks=0,eligibilityChecks=0;
 f.deps.isPlanCurrent=()=>{planChecks++;return true;};
 f.deps.isTopicEligible=()=>{eligibilityChecks++;return true;};
 assert.equal(v3Tick(f,start+10000).confirmedParts,2);
 assert.equal(planChecks,5);assert.equal(eligibilityChecks,2);
 assert.equal(f.service.status(f.store,owner,date).confirmed,2);
});
test('optimized journal failure after attempted send stays uncertain, never replays blindly',()=>{
 const f=fixture(),t=start+10000,exclusive=f.store.exclusive.bind(f.store);
 let fail=true;
 f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
  if(fail&&changes.some(c=>c.value.state==='confirmed')){fail=false;throw Error('synthetic receipt storage failure');}
  tx.commit(changes);
 }}));
 assert.throws(()=>v3Tick(f,t),/receipt storage failure/);assert.equal(f.calls.length,1);
 assert.equal(f.service.status(f.store,owner,date).unknown,1);
 assert.equal(v3Tick(f,t+300000).confirmedParts,2);
 assert.equal(f.calls.length,3);assert.equal(f.service.status(f.store,owner,date).unknown,1);
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});
test('204-topic day with timer jitter and simulated slow source/storage completes without duplicates',()=>{
 const f=fixture(),ids=Array.from({length:204},(_,i)=>'T'+String(i+1).padStart(4,'0'));
 const p={...plan,days:[{date,round:1,ids}]},t0=start+285000;
 const delay=ms=>f.setNow(f.deps.now()+ms);
 f.deps.loadVerifiedPlan=()=>{delay(2400);return p;};
 f.deps.isPlanCurrent=()=>{delay(550);return true;};
 f.deps.loadTopic=(_o,id)=>{delay(950);return {...topics.get('T0001'),topicId:id,topicName:'Synthetic '+id};};
 f.deps.isTopicEligible=(_o,id)=>{delay(850);return ids.includes(id);};
 const send=f.deps.sendSelf;f.deps.sendSelf=(...a)=>{delay(300);const out=send(...a);delay(900);return out;};
 const ex=f.store.exclusive.bind(f.store);f.store.exclusive=fn=>ex(tx=>fn({...tx,commit(changes){delay(800);tx.commit(changes);}}));
 let maxMs=0,totalMs=0;
 for(let i=0;i<102;i++){
  const at=t0+i*300000+[0,-4000,6000,-2000,3000][i%5],r=v3Tick(f,at,3000+(i%3)*1800);
  assert.equal(r.confirmedParts,2,'slot '+i+' '+JSON.stringify(r));
  assert.equal(r.reserved,2);assert.equal(r.held,0);
  const elapsed=f.deps.now()-at;maxMs=Math.max(maxMs,elapsed);totalMs+=elapsed;assert(elapsed<30000);
 }
 assert.equal(f.calls.length,204);assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,204);
 assert.equal(f.service.status(f.store,owner,date).confirmed,204);
 assert.equal(v3Tick(f,t0+102*300000).reason,'nothing-to-send');
 console.log('SYNTHETIC_204_DAY maxMs='+maxMs+' meanMs='+Math.round(totalMs/102));
});

test('separate service histories and default profile',()=>{
 const f=fixture();f.run();const kakao=memory();legacy.saveSettings(kakao,owner,0,settings);
 assert.equal(legacy.status(kakao,owner,date).reserved,0);assert.equal(f.service.status(f.store,owner,date).confirmed,2);
});
test('GAS build deterministic and inert on load; signed HTTP routes and no auto trigger installation',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'telegram-candidate-test-'));
 try{
  const a=path.join(temp,'a'),b=path.join(temp,'b');
  assert.equal(build(a).sha256,build(b).sha256);
  const code=fs.readFileSync(path.join(a,'Code.gs'),'utf8'),calls=[];
  const deny=new Proxy({}, {get(_o,k){calls.push(k);throw Error('unexpected API on load');}});
  const context=vm.createContext({PropertiesService:deny,SpreadsheetApp:deny,ScriptApp:deny,UrlFetchApp:deny,LockService:deny,Utilities:deny,console:{log(){}}});
  vm.runInContext(code,context);assert.equal(calls.length,0);
  assert.equal(typeof context.doGet,'function');assert.equal(typeof context.doPost,'function');assert.equal(typeof context.telegramScheduledTick,'function');
  assert.equal(typeof context.telegramBeginPairing,'function');assert.equal(typeof context.telegramPauseSchedule,'function');
  assert.equal(JSON.parse(fs.readFileSync(path.join(a,'appsscript.json'),'utf8')).timeZone,'Asia/Seoul');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a,'appsscript.json'),'utf8')).webapp,{executeAs:'USER_DEPLOYING',access:'ANYONE_ANONYMOUS'});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('GAS journal identity prevents sharing Kakao or MASTER workbook',()=>{
 const header=['transactionId','index','count','key','payloadJson','sha256'];let name='PeExamStudyNotificationPrivate';
 const sheet={getLastColumn:()=>6,getLastRow:()=>1,getRange:()=>({getValues:()=>[header]})};
 const context=vm.createContext({SpreadsheetApp:{openById:()=>({getName:()=>name,getSheets:()=>[sheet],getSheetByName:()=>sheet})},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../study-notification-gas-store.gs'),'utf8'),context);
 const adapter=context.StudyNotificationGasStore.createTelegram('syntheticPrivateId00000000');
 assert.throws(()=>adapter.exclusive(()=>{}));name='topic_study_data';assert.throws(()=>adapter.exclusive(()=>{}));name='PeExamTelegramNotificationPrivate';
 assert.equal(adapter.exclusive(tx=>tx.list('').length),0);
});
test('GAS pairing stores private binding, logs no token, refuses replay and token change',()=>{
 const props=new Map([['PE_TELEGRAM_BOT_TOKEN',token],...['RELEASE_APPROVED','SCHEDULER_APPROVED','TEST_APPROVED'].map(k=>['PE_TELEGRAM_'+k,'NO'])]);
 const p={getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)};
 const requests=[];
 class Clock extends Date{static now(){return start;}}
 const context=vm.createContext({Date:Clock,StudyNotificationTelegram:tg,Utilities:{DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'},computeDigest:(_a,s)=>[...crypto.createHash('sha256').update(s).digest()],getUuid:()=> '12345678-1234-1234-1234-123456789abc',sleep(){}},
  UrlFetchApp:{fetch(url,opts){const method=url.split('/').at(-1);requests.push(method);assert.equal(opts.followRedirects,false);
   const body=method==='getMe'?{ok:true,result:{id:12345678,is_bot:true}}:{ok:true,result:[{message:{chat:{id:987654321,type:'private'},from:{id:987654321,is_bot:false},date:start/1000,text:'/start '+p.getProperty('PE_TELEGRAM_PAIRING_CODE')}}]};
   return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(body)};
  }}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'study-notification-telegram-gas.gs'),'utf8'),context);
 const gas=context.StudyNotificationTelegramGas;
 assert.equal(gas.beginPairing(p).ok,true);assert.equal(gas.finishPairing(p).connected,true);assert.equal(gas.connected(p),true);
 assert.deepEqual(requests,['getMe','getUpdates']);assert.equal(p.getProperty('PE_TELEGRAM_PAIRING_CODE'),null);
 assert.throws(()=>gas.finishPairing(p));p.setProperty('PE_TELEGRAM_BOT_TOKEN',token+'Y');assert.equal(gas.connected(p),false);
});
console.log('TELEGRAM_TEST_GROUPS='+passed);
