/* Isolated Telegram editor/trigger candidate. No HTTP routes or trigger installation.
 * Do not put this bundle in the existing Kakao or main Apps Script project. */
var PN4Telegram=(function(){
 'use strict';
 const core=StudyNotificationCore.telegramSchedule(),telegram=StudyNotificationTelegram,OWNER='telegram-single-owner-v1';
 const service=StudyNotificationServiceFactory(core,telegram.profile);
 const must=(v,m)=>{if(!v)throw Error(m);};
 const TARGET='제141회 정보관리 기술사 - 3회독 스케쥴링';
 const flag=(p,k)=>p.getProperty('PE_TELEGRAM_'+k);
 function cfg(){
  const p=PropertiesService.getScriptProperties();
  const get=k=>{const v=flag(p,k);must(typeof v==='string'&&v.length>0,'telegram configuration incomplete');return v;};
  must(get('PROJECT_MODE')==='DEDICATED_TELEGRAM'&&get('EXPECTED_SCRIPT_ID')===ScriptApp.getScriptId(),'telegram project mismatch');
  const master=get('MASTER_ID'),journal=get('PRIVATE_STORE_ID');
  must(/^[A-Za-z0-9_-]{20,}$/.test(master)&&/^[A-Za-z0-9_-]{20,}$/.test(journal)&&master!==journal,'distinct explicit source and journal required');
  const store=StudyNotificationGasStore.createTelegram(journal);
  return {p,get,master,journal,store};
 }
 function allOff(c){must(StudyNotificationTelegramGas.flagsOff(c.p),'all Telegram send flags must be explicitly NO');}
 function release(c){return cutoverConfigured(c)&&core.kst(Date.now()).date>=flag(c.p,'NOT_BEFORE_DATE')&&flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'SCHEDULER_APPROVED')==='YES'&&flag(c.p,'TEST_APPROVED')==='NO';}
 function testGate(c){return flag(c.p,'RELEASE_APPROVED')==='NO'&&flag(c.p,'SCHEDULER_APPROVED')==='NO'&&flag(c.p,'TEST_APPROVED')==='YES';}
 function withLock(c,fn){return c.store.exclusive(tx=>{let active=true;try{return fn(tx,()=>active);}finally{active=false;}});}
 function verifiedPlan(c,reader,id){
  const plan=reader.loadVerifiedPlan(OWNER,id);
  must(plan?.verified===true&&reader.isPlanCurrent(OWNER,plan),'verified current study plan required');
  return plan;
 }
 function defaultPlan(c,reader){
  const id=flag(c.p,'TARGET_PLAN_ID');
  if(id)return verifiedPlan(c,reader,id);
  const found=reader.listVerifiedPlans(OWNER).filter(v=>v.name===TARGET&&v.rounds===3);
  must(found.length===1,'exact unique verified 3-round plan required');
  return verifiedPlan(c,reader,found[0].id);
 }
 function settings(c,reader,enabled){
  const plan=defaultPlan(c,reader);
  const raw=flag(c.p,'FIELDS_JSON');
  const fields=raw?JSON.parse(raw):core.DEFAULTS.fields.slice();
  return core.cleanSettings({...core.DEFAULTS,planId:plan.id,fields,enabled});
 }
 function preflight(){
  const c=cfg();allOff(c);
  const reader=StudyNotificationPlanReader.createGasReader(c.master),plan=defaultPlan(c,reader);
  const s=settings(c,reader,false),day=plan.days.find(d=>d.date===core.kst(Date.now()).date);
  const record=service.readSettings(c.store,OWNER);
  const count=c.store.exclusive(tx=>tx.list('').length);
  const daily=Number(flag(c.p,'DAILY_BUDGET')),monthly=Number(flag(c.p,'MONTHLY_BUDGET'));
  must(Number.isSafeInteger(daily)&&daily>=1&&daily<=600&&Number.isSafeInteger(monthly)&&monthly>=daily&&monthly<=18600,'invalid free budget');
  return {ok:true,projectVerified:true,sourceReadOnly:true,journalVerified:true,planVerified:true,planName:plan.name,assigned:day?.ids.length||0,fields:s.fields,recordCount:count,savedEnabled:record.settings?.enabled===true,connected:StudyNotificationTelegramGas.connected(c.p),allSendFlagsDisabled:true};
 }
 function pair(which,session=null){
  const c=cfg();allOff(c);
  return withLock(c,()=>{allOff(c);return which==='begin'?StudyNotificationTelegramGas.beginPairing(c.p,session):StudyNotificationTelegramGas.finishPairing(c.p,session);});
 }
 function prepare(){
  const c=cfg();allOff(c);const reader=StudyNotificationPlanReader.createGasReader(c.master);
  const value=settings(c,reader,false),old=service.readSettings(c.store,OWNER);
  allOff(c);const saved=service.saveSettings(c.store,OWNER,old.version,value);
  return {ok:saved.ok===true,settingsVersion:saved.version,enabled:false};
 }
 function arm(){
  const c=cfg();
  must(flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'SCHEDULER_APPROVED')==='NO'&&flag(c.p,'TEST_APPROVED')==='NO','arm requires release YES, scheduler/test NO');
  must(canEnable(c),'telegram cutover/binding required');
  const old=service.readSettings(c.store,OWNER);
  must(old.settings&&!old.settings.enabled&&core.isOperatingSchedule(core.operatingSettings(old.settings)),'prepare disabled settings first');
  const reader=StudyNotificationPlanReader.createGasReader(c.master);
  verifiedPlan(c,reader,old.settings.planId);
  must(flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'SCHEDULER_APPROVED')==='NO'&&flag(c.p,'TEST_APPROVED')==='NO','activation changed');
  const r=service.saveSettings(c.store,OWNER,old.version,{...core.operatingSettings(old.settings),enabled:true});
  return {ok:r.ok===true,settingsVersion:r.version,enabled:r.ok===true,schedulerEnabled:false};
 }
 function pause(){
  const c=cfg();must(flag(c.p,'SCHEDULER_APPROVED')==='NO','set Telegram scheduler flag NO first');
  const old=service.readSettings(c.store,OWNER);
  if(!old.settings||!old.settings.enabled)return {ok:true,enabled:false};
  const r=service.saveSettings(c.store,OWNER,old.version,{...old.settings,enabled:false});
  return {ok:r.ok===true,enabled:false,settingsVersion:r.version};
 }
 function test(expectedVersion=null){
  const c=cfg();must(testGate(c),'explicit isolated test approval required');
  const reader=StudyNotificationPlanReader.createGasReader(c.master);
  return withLock(c,(tx,locked)=>{
   const saved=tx.get('settings|'+encodeURIComponent(OWNER)+'|');
   must(saved?.settings?.enabled===false,'disabled saved settings required');
   if(expectedVersion!==null&&saved.version!==expectedVersion)return {ok:false,reason:'settings-conflict'};
   const plan=verifiedPlan(c,reader,saved.settings.planId),now=Date.now(),date=core.kst(now).date,window=core.windowBounds(date);
   must(now>=window.start&&now<window.end,'test outside operating window');
   const day=plan.days.find(d=>d.date===date);
   const topic=day?.ids.find(id=>reader.loadTopic(OWNER,id)?.topicId===id&&reader.isTopicEligible(OWNER,id)===true);
   must(topic,'no eligible assigned test topic');
   const k='test|'+encodeURIComponent(OWNER)+'|'+date,old=tx.get(k);
   must(!old||old.state==='not-attempted','test already attempted; do not retry uncertain sends');
   const deadline=Math.min(now+30000,window.end);
   const guard=()=>testGate(c)&&Date.now()<deadline&&reader.isPlanCurrent(OWNER,plan)&&reader.isTopicEligible(OWNER,topic)===true;
   const transport=StudyNotificationTelegramGas.create(c.p,OWNER,locked,id=>id===OWNER&&testGate(c),core);
   if(!guard()||!transport.ready(OWNER))return {ok:false,reason:'not-ready'};
   tx.commit([{key:k,value:{state:'sending',at:now,topicId:topic}}]);
   let outcome='unknown';
   try{
    const reply=transport.sendSelf(OWNER,'학습노트 텔레그램 연결 테스트입니다. 자동 학습 알림과 학습 진도는 변경하지 않았습니다.',deadline,guard,topic);
    outcome=reply?.notAttempted===true?'not-attempted':telegram.classifyOutcome(reply?.httpStatus,reply?.body);
   }catch(_){}
   tx.commit([{key:k,value:{state:outcome,at:now,topicId:topic}}]);
   return {ok:outcome==='confirmed',state:outcome};
  });
 }
 function tick(){
  const tickStartedAt=Date.now();
  if(!core.slotAt(tickStartedAt,core.DEFAULTS.intervalMinutes).inWindow)return {reason:'outside-window'};
  const c=cfg();if(!release(c))return {reason:'disabled'};
  let runtime,ticket;
  try{runtime=StudyNotificationRuntime.gas(c.p,{telegramBatch:true});ticket=runtime.reserve();}catch(_){return {reason:'runtime-ledger-held'};}
  if(!ticket.ok)return {reason:ticket.reason,...(ticket.nextEligibleAt?{nextEligibleAt:ticket.nextEligibleAt}:{}),...(Number.isSafeInteger(ticket.usedMs)?{usedMs:ticket.usedMs,remainingMs:ticket.remainingMs,nextBudgetAt:ticket.nextBudgetAt}:{})};
  let result;
  const timing={};
  function measure(name,work){const at=Date.now();try{return work();}finally{timing[name+'Ms']=(timing[name+'Ms']||0)+Math.max(0,Date.now()-at);timing[name+'Calls']=(timing[name+'Calls']||0)+1;}}
  try{
   const reader=StudyNotificationPlanReader.createGasReader(c.master);
   let active=false,transport=null;
   const store={exclusive(fn){return withLock(c,(tx,locked)=>{active=true;try{
    transport=StudyNotificationTelegramGas.create(c.p,OWNER,()=>active&&locked(),id=>id===OWNER&&release(c),core);
    return fn(tx);
   }finally{active=false;transport=null;}});}};
   result=service.runTick(store,OWNER,{now:()=>Date.now(),executionDeadline:ticket.deadline,scheduleAllowed:core.isOperatingSchedule,
    invocationStartedAt:ticket.at,finalNetworkGuard:true,
     ready:id=>transport.ready(id),loadVerifiedPlan:(id,p)=>id===OWNER?measure('planRead',()=>reader.loadVerifiedPlan(id,p)):null,
     isPlanCurrent:(id,p)=>id===OWNER&&measure('planCheck',()=>reader.isPlanCurrent(id,p)),
     loadTopic:(id,t)=>id===OWNER?measure('topicRead',()=>reader.loadTopicExact(id,t)):null,
     loadTopics:(id,ids)=>id===OWNER?measure('topicBatchRead',()=>reader.loadTopicsExact(id,ids)):new Map(),
     isTopicEligible:(id,t)=>id===OWNER&&measure('eligibility',()=>reader.isTopicEligible(id,t))===true,
     sendSelf:(id,msg,end,guard,t,finalOnly)=>measure('transport',()=>transport.sendSelf(id,msg,end,guard,t,finalOnly))});
  }catch(_){result={reason:'tick-held'};}
  try{return {...result,timing,runtime:runtime.finish(ticket)};}catch(_){return {...result,timing,runtimeReceipt:'held'};}
 }
 function status(){
  const c=cfg(),record=service.readSettings(c.store,OWNER),date=core.kst(Date.now()).date;
  if(!record.settings)return {configured:false,connected:StudyNotificationTelegramGas.connected(c.p)};
  const reader=StudyNotificationPlanReader.createGasReader(c.master),plan=verifiedPlan(c,reader,record.settings.planId);
  const day=plan.days.find(d=>d.date===date),stats=service.status(c.store,OWNER,date,day||{ids:[],round:null});
  return {configured:true,connected:StudyNotificationTelegramGas.connected(c.p),enabled:record.settings.enabled,releaseReady:release(c),planName:plan.name,assigned:day?.ids.length||0,date,settingsVersion:record.version,confirmed:stats.confirmed,pending:stats.pending,rejected:stats.rejected,unknown:stats.unknown};
 }
  function cutoverConfigured(c){
  const date=flag(c.p,'NOT_BEFORE_DATE');
  return flag(c.p,'CUTOVER_APPROVED')==='YES'&&typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
 }
 function canEnable(c){return cutoverConfigured(c)&&flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'TEST_APPROVED')==='NO'&&StudyNotificationTelegramGas.connected(c.p);}
 function scoped(tx){return {exclusive:fn=>fn(tx)};}
 function apiSnapshot(c){
  return withLock(c,tx=>{
   const st=scoped(tx),r=service.readSettings(st,OWNER),reader=StudyNotificationPlanReader.createGasReader(c.master);
   const plans=reader.listVerifiedPlans(OWNER);
   const fallback=flag(c.p,'TARGET_PLAN_ID')||null;
   const exact=plans.filter(v=>v.name===TARGET&&v.rounds===3);
   const defaultId=fallback?(plans.some(v=>v.id===fallback)?fallback:null):exact.length===1?exact[0].id:null;
   const selected=r.settings?.planId||defaultId;
   const p=selected&&plans.some(v=>v.id===selected)?reader.loadVerifiedPlan(OWNER,selected):null;
   const selectedPlanReady=!!p&&reader.isPlanCurrent(OWNER,p)===true;
   const now=Date.now(),date=core.kst(now).date,day=selectedPlanReady?p.days.find(d=>d.date===date):null;
   const stats=selectedPlanReady&&r.settings?.planId===p.id?service.status(st,OWNER,date,day||{ids:[],round:null}):null;
   const last=tx.get('test|'+encodeURIComponent(OWNER)+'|'+date);
   const connected=StudyNotificationTelegramGas.connected(c.p),ready=canEnable(c);
   const next=Math.max(now,core.windowBounds(date).start,service.nextEligible(st,OWNER)||0);
   return {date,settingsVersion:r.version,settings:r.settings?core.operatingSettings(r.settings):null,defaultPlanId:defaultId,selectedPlanReady,plans,
    account:{connected,armed:r.settings?.enabled===true,refreshExpired:false},
    releaseReady:ready,schedulerReady:release(c),cutoverDate:cutoverConfigured(c)?flag(c.p,'NOT_BEFORE_DATE'):null,
    pairingReady:StudyNotificationTelegramGas.flagsOff(c.p)&&!connected,
    testReady:testGate(c)&&connected&&r.settings?.enabled===false&&!!day?.ids.length&&core.slotAt(now,core.DEFAULTS.intervalMinutes).inWindow&&(!last||last.state==='not-attempted'),
    nextCheckAt:release(c)&&r.settings?.enabled===true&&day?.ids.length>(stats?.confirmed||0)&&next<core.windowBounds(date).end?next:null,
    stats:stats?{assigned:day?.ids.length||0,confirmed:stats.confirmed,pending:stats.pending,rejected:stats.rejected,unknown:stats.unknown}:null};
  });
 }
 function apiSave(c,data){
  must(data&&Number.isSafeInteger(data.expectedVersion)&&data.expectedVersion>=0,'expected version required');
  const s=core.operatingSettings(data.settings);
  return withLock(c,tx=>{
   const st=scoped(tx),old=service.readSettings(st,OWNER);
   if(old.version!==data.expectedVersion)return {ok:false,reason:'settings-conflict',version:old.version};
   // A stale/removed selection can always be paused, even if source is unavailable.
   if(!s.enabled&&old.settings?.planId===s.planId){
    if(JSON.stringify({...s,enabled:old.settings.enabled})===JSON.stringify(core.operatingSettings(old.settings)))return service.saveSettings(st,OWNER,old.version,s);
   }
   const reader=StudyNotificationPlanReader.createGasReader(c.master);
   verifiedPlan(c,reader,s.planId);
   if(s.enabled)must(core.isOperatingSchedule(s)&&canEnable(c),'Telegram enable gate held');
   return service.saveSettings(st,OWNER,old.version,s);
  });
 }
 function apiPreview(c,data){
  const s=core.operatingSettings(data);
  const reader=StudyNotificationPlanReader.createGasReader(c.master),p=verifiedPlan(c,reader,s.planId);
  const day=p.days.find(d=>d.date===core.kst(Date.now()).date);
  const id=day?.ids.find(t=>reader.loadTopic(OWNER,t)?.topicId===t&&reader.isTopicEligible(OWNER,t)===true);
  if(!id)return {parts:[],reason:'no-scheduled-topic'};
  const prepared=telegram.prepareTopic(reader.loadTopic(OWNER,id),s);
  must(prepared.parts.length<=20&&Utilities.newBlob(JSON.stringify(prepared.parts.map(x=>x.message))).getBytes().length<=45000,'preview too large; select fewer fields');
  return {parts:prepared.parts.map(x=>x.message)};
 }
 function apiHistory(c,data){
  const r=service.readSettings(c.store,OWNER);
  if(data?.scope==='unconfirmed-today'){
   const date=core.kst(Date.now()).date;
   must(data.date===date&&r.settings,'current assignment required');
   const reader=StudyNotificationPlanReader.createGasReader(c.master),p=verifiedPlan(c,reader,r.settings.planId);
   return service.unconfirmedToday(c.store,OWNER,p,date,data.offset??0,data.limit??20,id=>reader.loadTopic(OWNER,id));
  }
  must(!data?.scope,'unknown history scope');
  return service.history(c.store,OWNER,data?.date,data?.offset??0,data?.limit??20);
 }
 function post(e){
  let req=null,relay=null,verified=null;
  try{
   const c=cfg();
   must(flag(c.p,'HTTP_APPROVED')==='YES','Telegram HTTP disabled');
   const raw=e?.postData?.contents;
   must(typeof raw==='string'&&raw.length<=40000,'invalid relay envelope');
   req=JSON.parse(raw);relay=StudyNotificationRelayGas.create(c.p,true,'PE_TELEGRAM_');verified=relay.verify(req);
   const ctx=verified.ctx,d=verified.data;
   must(ctx?.verified===true&&ctx.ownerId===c.get('OWNER_ID')&&/^[a-f0-9]{64}$/.test(ctx.sessionBinding),'authenticated relay owner required');
   let value;
   switch(verified.action){
    case 'telegramsnapshot':value=apiSnapshot(c);break;
    case 'telegramsave':value=apiSave(c,d);break;
    case 'telegrampreview':value=apiPreview(c,d);break;
    case 'telegramhistory':value=apiHistory(c,d);break;
    case 'telegrambegin':value=pair('begin',ctx.sessionBinding);break;
    case 'telegramfinish':value=pair('finish',ctx.sessionBinding);break;
    case 'telegramtest':must(d.confirm===true&&Number.isSafeInteger(d.expectedVersion),'explicit test required');value=test(d.expectedVersion);break;
    default:throw Error('Telegram action denied');
   }
   return output(relay.response(req,value));
  }catch(_){return output(verified?relay.response(req,{ok:false,reason:'notification-request-failed'}):{ok:false});}
 }
 function output(v){return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);}
 return Object.freeze({preflight,pair,prepare,arm,pause,test,tick,status,post});
})();
// Fixed output only. Never log tokens, chat IDs, provider bodies or raw exceptions.
function telegramEditorResult_(fn){try{const r=fn();console.log(JSON.stringify(r));return r;}catch(_){const r={ok:false,reason:'telegram-operation-held'};console.log(JSON.stringify(r));return r;}}
function telegramPreflight(){return telegramEditorResult_(()=>PN4Telegram.preflight());}
function telegramBeginPairing(){return telegramEditorResult_(()=>PN4Telegram.pair('begin'));}
function telegramFinishPairing(){return telegramEditorResult_(()=>PN4Telegram.pair('finish'));}
function telegramPrepareSettings(){return telegramEditorResult_(()=>PN4Telegram.prepare());}
function telegramArmSchedule(){return telegramEditorResult_(()=>PN4Telegram.arm());}
function telegramPauseSchedule(){return telegramEditorResult_(()=>PN4Telegram.pause());}
function telegramTestConnection(){return telegramEditorResult_(()=>PN4Telegram.test());}
function telegramScheduledTick(){return telegramEditorResult_(()=>PN4Telegram.tick());}
function telegramStatus(){return telegramEditorResult_(()=>PN4Telegram.status());}

// Signed inter-server endpoint only. No client-supplied owner, recipient or token.
function doPost(e){return PN4Telegram.post(e);}
function doGet(){return ContentService.createTextOutput('{"ok":false}').setMimeType(ContentService.MimeType.JSON);}
