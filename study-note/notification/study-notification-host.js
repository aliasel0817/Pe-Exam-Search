/* Stage 3 single-owner host candidate. No HTTP routes, timers or deployment.
 * A real host MUST supply a verifier that performs the existing ACTIVE/HMAC/
 * nonce checks and owner/session mapping. Never pass client JSON as auth context.
 */
(function(root,factory){
 'use strict';
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-notification-core.js'),require('./study-notification-service.js'));
 else root.StudyNotificationHostFactory=factory;
})(typeof globalThis!=='undefined'?globalThis:this,function(core,service){
 'use strict';
 const NAME='제141회 정보관리 기술사 - 3회독 스케쥴링';
 const must=(v,m)=>{if(!v)throw Error(m);};
 function create(config,deps){
  must(config&&typeof config.ownerId==='string'&&config.ownerId.length>0&&typeof config.targetPlanId==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{1,79}$/.test(config.targetPlanId),'explicit owner and target plan required');
  for(const name of ['verifySignedRequest','now','releaseApproved','createProvider'])must(typeof deps?.[name]==='function','trusted host dependency required: '+name);
  must(deps.store&&typeof deps.store.exclusive==='function'&&deps.reader,'trusted store/reader required');
  const owner=config.ownerId,defaultId=config.targetPlanId;
  must(typeof deps.reader.listVerifiedPlans==='function','verified plan catalog required');
  let activeTx=null;const cachedPlans=new Map();
  // One outer script lock for all journal and private vault actions.
  // Nested service calls reuse the current transaction; never acquire it again.
  const store={exclusive(work){
   if(activeTx)return work(activeTx);
   return deps.store.exclusive(tx=>{
    activeTx=tx;cachedPlans.clear();
    try{return work(tx);}finally{activeTx=null;cachedPlans.clear();}
   });
  }};
  function selectedId(){return service.readSettings(store,owner).settings?.planId||defaultId;}
  function plan(id=selectedId()){
   if(!cachedPlans.has(id)){
    let p=null;try{p=deps.reader.loadVerifiedPlan(owner,id);}catch(_){/* fail closed */}
    cachedPlans.set(id,p?.verified===true&&p.id===id&&Number.isInteger(p.rounds)&&p.rounds>=1&&p.rounds<=30?p:null);
   }
   return cachedPlans.get(id);
  }
  function current(p){return !!p&&deps.reader.isPlanCurrent(owner,p)===true;}
  function approved(target){
   const p=plan();
   return target===owner&&deps.releaseApproved(owner)===true&&current(p);
  }
  function testApproved(target){return target===owner&&typeof deps.testApproved==='function'&&deps.testApproved(owner)===true&&current(plan());}
  const provider=deps.createProvider({assertLocked:()=>activeTx!==null,approved,testApproved,manualApproved:target=>target===owner&&typeof deps.manualApproved==='function'&&deps.manualApproved(target)===true});
  const testKey=date=>'test|'+encodeURIComponent(owner)+'|'+date;
  function testTopic(p,date){
   if(!current(p))return null;
   const day=p.days.find(d=>d.date===date);
   // Test uses one actual assigned eligible topic, no client-supplied URL or text.
   // The fixed test message itself contains no learning content.
   return day?.ids.find(id=>deps.reader.loadTopic(owner,id)?.topicId===id&&deps.reader.isTopicEligible(owner,id)===true)||null;
  }
  function auth(request){
   const ctx=deps.verifySignedRequest(request);
   must(ctx&&ctx.verified===true&&ctx.ownerId===owner&&typeof ctx.sessionBinding==='string'&&ctx.sessionBinding.length>0,'authenticated owner required');
   return ctx;
  }
  function snapshot(ctx){
   const r=service.readSettings(store,owner),p=plan(),account=provider.status(ctx),date=core.kst(deps.now()).date;
   const plans=deps.reader.listVerifiedPlans(owner),selectedPlanReady=current(p);
   const day=p?.days.find(d=>d.date===date),stats=service.status(store,owner,date,day||{round:null,ids:[]});
   const ready=deps.releaseApproved(owner)===true&&account.connected&&!account.refreshExpired&&plans.length>0;
   const now=deps.now(),{start,end}=core.windowBounds(date);
   const candidate=Math.max(now,start,service.nextEligible(store,owner)||0);
   const schedulePolicyReady=!r.settings||core.isOperatingSchedule(r.settings);
   const nextCheckAt=ready&&selectedPlanReady&&schedulePolicyReady&&account.armed===true&&r.settings?.enabled===true&&day?.ids.length>stats.confirmed&&candidate<end?candidate:null;
   const lastTest=activeTx.get(testKey(date));
   const testReady=testApproved(owner)&&account.connected&&!account.refreshExpired&&now>=start&&now<end&&(!lastTest||lastTest.state==='not-attempted')&&!!testTopic(p,date);
   return {date,nextCheckAt,testReady,schedulePolicyReady,settingsVersion:r.version,settings:r.settings,defaultPlanId:defaultId,selectedPlanReady,plans,
    account,releaseReady:ready,
    stats:p&&selectedPlanReady&&r.settings?.planId===p.id?{assigned:day?.ids.length||0,confirmed:stats.confirmed,pending:stats.pending,unknown:stats.unknown,rejected:stats.rejected}:null};
  }
  function save(ctx,data){
   must(data&&Number.isSafeInteger(data.expectedVersion),'expected settings version required');
   const s=core.cleanSettings(data.settings),old=service.readSettings(store,owner);
   if(old.version!==data.expectedVersion)return {ok:false,reason:'settings-conflict',version:old.version};
   const requested=plan(s.planId);
   // An invalid or deleted selection can always be paused; choosing a different
   // plan requires a fresh exact verified ACTIVE snapshot, even when disabled.
   must(current(requested)||(!s.enabled&&s.planId===old.settings?.planId),'verified plan required');
   if(s.enabled){
    must(core.isOperatingSchedule(s),'current five-minute two-topic schedule required');
    const status=provider.status(ctx);
    must(deps.releaseApproved(owner)===true&&current(requested)&&status.connected&&!status.refreshExpired,'enable gate not ready');
   }
   // Disarm before changing settings. A failed save cannot leave the prior
   // transport armed against a partially changed configuration.
   provider.arm(ctx,false);
   const result=service.saveSettings(store,owner,data.expectedVersion,s);
   if(result.ok&&s.enabled){
    try{provider.arm(ctx,true);}catch(_){
     // Both gates must agree before sends. A failed arm must not be claimed as success.
     provider.arm(ctx,false);return {ok:false,reason:'activation-held',version:result.version};
    }
   }
   return result;
  }
  function preview(data){
   const s=core.cleanSettings(data),p=plan(s.planId);
   must(current(p),'verified plan required');
   const today=core.kst(deps.now()).date,day=p.days.find(d=>d.date===today);
   if(!day?.ids.length)return {parts:[],reason:'no-scheduled-topic'};
   const tid=day.ids[0],topic=deps.reader.loadTopic(owner,tid);
   must(topic&&topic.topicId===tid&&deps.reader.isTopicEligible(owner,tid)===true,'topic unavailable');
   return {parts:core.prepareTopic(topic,s).parts.map(x=>x.message)};
  }
  function test(ctx,data){
   must(data?.confirm===true&&Number.isSafeInteger(data.expectedVersion),'explicit test confirmation required');
   const version=service.readSettings(store,owner).version;
   if(version!==data.expectedVersion)return {ok:false,reason:'settings-conflict'};
   const n=deps.now(),local=core.kst(n),deadline=core.windowBounds(local.date).end;
   must(testApproved(owner)&&core.slotAt(n,core.DEFAULTS.intervalMinutes).inWindow,'test gate not ready');
   const account=provider.status(ctx);
   must(account.connected&&!account.refreshExpired&&typeof provider.sendTest==='function','test account not ready');
   const key=testKey(local.date),prev=activeTx.get(key);
   if(prev&&prev.state!=='not-attempted')return {ok:false,reason:'test-already-attempted',confirmed:prev.state==='confirmed',unknown:['sending','unknown'].includes(prev.state)};
   const p=plan(),topicId=testTopic(p,local.date);
   must(topicId,'eligible assigned test topic required');
   activeTx.commit([{key,value:{state:'sending',at:n,topicId}}]);
   let state='unknown';
   try{
    const reply=provider.sendTest(ctx,deadline,()=>testApproved(owner)&&current(p)&&deps.reader.isTopicEligible(owner,topicId)===true&&core.kst(deps.now()).date===local.date&&deps.now()<deadline,topicId);
    state=reply?.notAttempted===true?'not-attempted':core.classifyKakaoOutcome(reply?.httpStatus,reply?.body);
   }catch(_){}
   activeTx.commit([{key,value:{state,at:n,topicId}}]);
   return {ok:state==='confirmed',confirmed:state==='confirmed',unknown:state==='unknown',reason:state,topicId};
  }
  // Separate journal namespace. One manual send per topic/day; ambiguous/partial
  // sends held for review. No automatic slot or learning-progress mutation.
  function manualReady(ctx){
   const a=provider.status(ctx);
   return typeof deps.manualApproved==='function'&&deps.manualApproved(owner)===true&&typeof deps.hash==='function'&&typeof provider.sendManual==='function'&&a.connected===true&&!a.refreshExpired&&!a.armed&&service.readSettings(store,owner).settings?.enabled!==true;
  }
  function manualPrepared(data){
   must(/^T\d{4}$/.test(data?.topicId||'')&&Array.isArray(data.fields),'manual topic and field selection required');
   const fields=core.cleanSettings({...core.DEFAULTS,planId:defaultId,fields:data.fields}).fields;
   const topic=deps.reader.loadTopic(owner,data.topicId);
   must(topic?.topicId===data.topicId&&deps.reader.isTopicEligible(owner,data.topicId)===true,'manual topic unavailable');
   const body=core.buildBody(topic,fields),parts=core.splitBody(body,topic);
   must(parts.length<=20,'manual message too long; select fewer fields, original preserved');
   return {topicId:topic.topicId,fields,parts:parts.map(x=>x.message),hash:deps.hash(JSON.stringify([topic.topicId,fields,body]))};
  }
  function manualKey(topicId,date){return 'manual|'+encodeURIComponent(owner)+'|'+date+'|'+topicId;}
  function manualPreview(ctx,data){
   must(manualReady(ctx),'manual send gate not ready');
   const p=manualPrepared(data),date=core.kst(deps.now()).date;
   const prev=activeTx.get(manualKey(p.topicId,date));
   return {...p,canSend:!prev,previousState:prev?.state||null};
  }
  function manualSend(ctx,data){
   must(data?.confirm===true&&manualReady(ctx)&&/^[a-f0-9]{64}$/.test(data.hash||''),'explicit manual confirmation required');
   const p=manualPrepared(data);
   must(p.hash===data.hash,'topic changed; preview again');
   const n=deps.now(),date=core.kst(n).date,key=manualKey(p.topicId,date),prev=activeTx.get(key);
   if(prev)return {ok:false,reason:'manual-already-attempted',confirmedParts:prev.confirmedParts||0,total:prev.total,unknown:['sending','unknown'].includes(prev.state)};
   const deadline=n+30000;
   const allow=()=>manualReady(ctx)&&core.kst(deps.now()).date===date&&deps.now()<deadline&&deps.reader.isTopicEligible(owner,p.topicId)===true;
   if(!allow())return {ok:false,reason:'not-ready'};
   let record={topicId:p.topicId,at:n,hash:p.hash,total:p.parts.length,confirmedParts:0,state:'sending'};
   activeTx.commit([{key,value:record}]);
   for(const message of p.parts){
    if(!allow()){record={...record,state:'partial-held'};break;}
    let state='unknown';
    try{const r=provider.sendManual(ctx,message,deadline,allow,p.topicId);state=r?.notAttempted===true?'partial-held':core.classifyKakaoOutcome(r?.httpStatus,r?.body);}catch(_){}
    if(state!=='confirmed'){record={...record,state};break;}
    record={...record,confirmedParts:record.confirmedParts+1,state:record.confirmedParts+1===record.total?'confirmed':'sending'};
    activeTx.commit([{key,value:record}]);
   }
   activeTx.commit([{key,value:record}]);
   return {ok:record.state==='confirmed',reason:record.state,confirmedParts:record.confirmedParts,total:record.total,unknown:record.state==='unknown'};
  }
  function disconnect(ctx){
   // provider disconnect erases local credentials and disarms before any unlink I/O.
   const result=provider.disconnect(ctx),old=service.readSettings(store,owner);
   if(old.settings?.enabled)service.saveSettings(store,owner,old.version,{...old.settings,enabled:false});
   return result;
  }
  // Only an already authenticated server router may call dispatch. The actual
  // production verifier/route adapter and redirect landing are NOT installed.
  function dispatch(action,request,data){
   const ctx=auth(request);
   return store.exclusive(()=>{
    switch(action){
     case 'snapshot':return snapshot(ctx);
     case 'save':return save(ctx,data);
     case 'preview':return preview(data);
     case 'begin':return provider.begin(ctx);
     case 'finish':return provider.finish(ctx,data);
     case 'confirm':return provider.confirm(ctx,data);
     case 'disconnect':return disconnect(ctx);
     case 'history':{
      if(data?.scope==='unconfirmed-today'){
       const today=core.kst(deps.now()).date,p=plan();
       must(data.date===today&&current(p),'verified current day required');
       return service.unconfirmedToday(store,owner,p,today,data.offset??0,data.limit??20,tid=>deps.reader.loadTopic(owner,tid));
      }
      must(!data?.scope,'unknown history scope');
      return service.history(store,owner,data?.date,data?.offset??0,data?.limit??20);
     }
     case 'test':return test(ctx,data);
     case 'manualpreview':return manualPreview(ctx,data);
     case 'manualsend':return manualSend(ctx,data);
     default:throw Error('unknown notification action');
    }
   });
  }
  // No client route maps to tick. Only a future explicitly activated trusted
  // scheduler may call this method. No manual arbitrary-message endpoint.
  function tick(executionDeadline){
   return service.runTick(store,owner,{now:deps.now,executionDeadline,scheduleAllowed:core.isOperatingSchedule,ready:target=>approved(target)&&provider.ready(target),
    loadVerifiedPlan:(target,planId)=>target===owner&&planId===selectedId()?plan(planId):null,
    isPlanCurrent:(target,p)=>target===owner&&current(p),
    loadTopic:(target,tid)=>target===owner?deps.reader.loadTopic(owner,tid):null,
    isTopicEligible:(target,tid)=>target===owner&&deps.reader.isTopicEligible(owner,tid)===true,
    sendSelf:(target,message,deadline,guard,topicId)=>provider.sendSelf(target,message,deadline,guard,topicId)});
  }
  return Object.freeze({dispatch,tick});
 }
 return Object.freeze({create,NAME});
});
