/* Isolated Telegram editor/trigger candidate. No HTTP routes or trigger installation.
 * Do not put this bundle in the existing Kakao or main Apps Script project. */
var PN4Telegram=(function(){
 'use strict';
 const core=StudyNotificationCore,telegram=StudyNotificationTelegram,OWNER='telegram-single-owner-v1';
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
 function release(c){return flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'SCHEDULER_APPROVED')==='YES'&&flag(c.p,'TEST_APPROVED')==='NO';}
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
  const found=reader.listVerifiedPlans(OWNER).filter(v=>v.name===TARGET);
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
 function pair(which){
  const c=cfg();allOff(c);
  return withLock(c,()=>{allOff(c);return which==='begin'?StudyNotificationTelegramGas.beginPairing(c.p):StudyNotificationTelegramGas.finishPairing(c.p);});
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
  must(StudyNotificationTelegramGas.connected(c.p),'telegram private binding required');
  const old=service.readSettings(c.store,OWNER);
  must(old.settings&&!old.settings.enabled&&core.isOperatingSchedule(old.settings),'prepare disabled settings first');
  const reader=StudyNotificationPlanReader.createGasReader(c.master);
  verifiedPlan(c,reader,old.settings.planId);
  must(flag(c.p,'RELEASE_APPROVED')==='YES'&&flag(c.p,'SCHEDULER_APPROVED')==='NO'&&flag(c.p,'TEST_APPROVED')==='NO','activation changed');
  const r=service.saveSettings(c.store,OWNER,old.version,{...old.settings,enabled:true});
  return {ok:r.ok===true,settingsVersion:r.version,enabled:r.ok===true,schedulerEnabled:false};
 }
 function pause(){
  const c=cfg();must(flag(c.p,'SCHEDULER_APPROVED')==='NO','set Telegram scheduler flag NO first');
  const old=service.readSettings(c.store,OWNER);
  if(!old.settings||!old.settings.enabled)return {ok:true,enabled:false};
  const r=service.saveSettings(c.store,OWNER,old.version,{...old.settings,enabled:false});
  return {ok:r.ok===true,enabled:false,settingsVersion:r.version};
 }
 function test(){
  const c=cfg();must(testGate(c),'explicit isolated test approval required');
  const reader=StudyNotificationPlanReader.createGasReader(c.master);
  return withLock(c,(tx,locked)=>{
   const saved=tx.get('settings|'+encodeURIComponent(OWNER)+'|');
   must(saved?.settings?.enabled===false,'disabled saved settings required');
   const plan=verifiedPlan(c,reader,saved.settings.planId),now=Date.now(),date=core.kst(now).date,window=core.windowBounds(date);
   must(now>=window.start&&now<window.end,'test outside operating window');
   const day=plan.days.find(d=>d.date===date);
   const topic=day?.ids.find(id=>reader.loadTopic(OWNER,id)?.topicId===id&&reader.isTopicEligible(OWNER,id)===true);
   must(topic,'no eligible assigned test topic');
   const k='test|'+encodeURIComponent(OWNER)+'|'+date,old=tx.get(k);
   must(!old||old.state==='not-attempted','test already attempted; do not retry uncertain sends');
   const deadline=Math.min(now+30000,window.end);
   const guard=()=>testGate(c)&&Date.now()<deadline&&reader.isPlanCurrent(OWNER,plan)&&reader.isTopicEligible(OWNER,topic)===true;
   const transport=StudyNotificationTelegramGas.create(c.p,OWNER,locked,id=>id===OWNER&&testGate(c));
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
  if(!core.slotAt(Date.now(),core.DEFAULTS.intervalMinutes).inWindow)return {reason:'outside-window'};
  const c=cfg();if(!release(c))return {reason:'disabled'};
  let runtime,ticket;
  try{runtime=StudyNotificationRuntime.gas(c.p);ticket=runtime.reserve();}catch(_){return {reason:'runtime-ledger-held'};}
  if(!ticket.ok)return {reason:ticket.reason};
  let result;
  try{
   const reader=StudyNotificationPlanReader.createGasReader(c.master);
   let active=false,transport=null;
   const store={exclusive(fn){return withLock(c,(tx,locked)=>{active=true;try{
    transport=StudyNotificationTelegramGas.create(c.p,OWNER,()=>active&&locked(),id=>id===OWNER&&release(c));
    return fn(tx);
   }finally{active=false;transport=null;}});}};
   result=service.runTick(store,OWNER,{now:()=>Date.now(),executionDeadline:ticket.deadline,scheduleAllowed:core.isOperatingSchedule,
    ready:id=>transport.ready(id),loadVerifiedPlan:(id,p)=>id===OWNER?reader.loadVerifiedPlan(id,p):null,
    isPlanCurrent:(id,p)=>id===OWNER&&reader.isPlanCurrent(id,p),
    loadTopic:(id,t)=>id===OWNER?reader.loadTopic(id,t):null,
    isTopicEligible:(id,t)=>id===OWNER&&reader.isTopicEligible(id,t)===true,
    sendSelf:(id,msg,end,guard,t)=>transport.sendSelf(id,msg,end,guard,t)});
  }catch(_){result={reason:'tick-held'};}
  try{return {...result,runtime:runtime.finish(ticket)};}catch(_){return {...result,runtimeReceipt:'held'};}
 }
 function status(){
  const c=cfg(),record=service.readSettings(c.store,OWNER),date=core.kst(Date.now()).date;
  if(!record.settings)return {configured:false,connected:StudyNotificationTelegramGas.connected(c.p)};
  const reader=StudyNotificationPlanReader.createGasReader(c.master),plan=verifiedPlan(c,reader,record.settings.planId);
  const day=plan.days.find(d=>d.date===date),stats=service.status(c.store,OWNER,date,day||{ids:[],round:null});
  return {configured:true,connected:StudyNotificationTelegramGas.connected(c.p),enabled:record.settings.enabled,releaseReady:release(c),planName:plan.name,assigned:day?.ids.length||0,date,settingsVersion:record.version,confirmed:stats.confirmed,pending:stats.pending,rejected:stats.rejected,unknown:stats.unknown};
 }
 return Object.freeze({preflight,pair,prepare,arm,pause,test,tick,status});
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
