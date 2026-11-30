'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const core=require('./study-notification-core.js'),hostFactory=require('./study-notification-host.js'),service=require('./study-notification-service.js');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex'),copy=v=>JSON.parse(JSON.stringify(v)),owner='synthetic-owner',date='2026-11-30';
let now=Date.parse(date+'T08:00:00+09:00'),locked=false,armed=false,released=true,records=new Map(),sent=[];
const store={exclusive(fn){assert(!locked);locked=true;try{return fn({get:k=>records.has(k)?copy(records.get(k)):null,list:p=>[...records].filter(([k])=>k.startsWith(p)).map(([key,value])=>({key,value:copy(value)})),commit:cs=>cs.forEach(c=>records.set(c.key,copy(c.value)))})}finally{locked=false}}};
const plan=(id,name,rounds,round,ids,rev=1)=>({id,name,rounds,verified:true,activeRevision:rev,activeHash:String(rev).repeat(64),days:[{date,round,ids}]});
const a=plan('plan-three','Original 3',3,1,['T0001','T0002']),b=plan('plan-five','New 5',5,5,['T0001','T0003','T0004']);
let plans=new Map([[a.id,a],[b.id,b]]);
const reader={listVerifiedPlans:()=>[...plans.values()].filter(p=>p.verified),loadVerifiedPlan:(_o,id)=>plans.get(id)||null,isPlanCurrent:(_o,p)=>plans.get(p.id)?.activeHash===p.activeHash&&plans.get(p.id)?.verified===true,loadTopic:(_o,id)=>({topicId:id,topicName:'Synthetic '+id,concept:'C',keywords:'K'}),isTopicEligible:()=>true};
const ctx={verified:true,ownerId:owner,sessionBinding:'synthetic'};
const h=hostFactory.create({ownerId:owner,targetPlanId:a.id},{store,reader,now:()=>now,verifySignedRequest:r=>r==='verified'?ctx:null,releaseApproved:()=>released,createProvider:g=>({status:()=>({connected:true,armed,refreshExpired:false}),arm:(_ctx,on)=>{if(on)assert(g.approved(owner));armed=on;},ready:()=>armed,sendSelf:(_o,msg,deadline,guard,id)=>{assert(guard());sent.push(id);return {httpStatus:200,body:{result_code:0}}}})});
const call=(a,d)=>h.dispatch(a,'verified',d),settings=id=>({...core.DEFAULTS,planId:id,enabled:true}),save=(version,id)=>call('save',{expectedVersion:version,settings:settings(id)});
assert.equal(call('snapshot').defaultPlanId,a.id);assert.equal(call('snapshot').plans.length,2);
assert.equal(save(0,a.id).ok,true);assert.equal(h.tick().reserved,2);assert.deepEqual(sent,['T0001','T0002']);
assert.equal(save(0,b.id).reason,'settings-conflict');
assert.throws(()=>save(1,'unknown-plan'),/verified plan/);
assert.equal(call('snapshot').settings.planId,a.id);
assert.equal(save(1,b.id).ok,true);assert.equal(call('snapshot').settings.planId,b.id);
assert.equal(h.tick().reason,'rate-held');now+=300000;
assert.equal(h.tick().reserved,2);assert.deepEqual(sent,['T0001','T0002','T0003','T0004']);
assert.equal(call('history',{scope:'unconfirmed-today',date}).rows[0].status,'duplicate-held');
assert.equal(call('history',{scope:'unconfirmed-today',date}).rows[0].topicId,'T0001');
plans.set(b.id,plan(b.id,'Renamed and revised',5,5,['T0001','T0003','T0005'],2));now+=300000;
assert.equal(h.tick().reserved,1);assert.equal(sent.at(-1),'T0005');
const job=[...records.values()].find(v=>v.topicId==='T0005'&&v.planId===b.id);assert.equal(job.activeRevision,2);
plans.delete(b.id);now+=300000;assert.equal(h.tick().attempted,0);assert.equal(call('snapshot').selectedPlanReady,false);assert.equal(call('snapshot').settings.planId,b.id);
assert.equal(call('save',{expectedVersion:2,settings:{...settings(b.id),enabled:false}}).ok,true);
assert.equal(armed,false);assert.equal(h.tick().reason,'disabled');
assert.equal([...records.values()].filter(v=>v.planId===a.id&&v.status==='confirmed').length,2);
// Verify actual reader against independent synthetic sheet rows, including 7 rounds and corrupt/archived plans.
const ph=['planId','name','start','end','rounds','activeRevision','nextRevision','activeHash','dayCount','slotCount','groupCount','progressSeq','status','createdAt','updatedAt','schemaVersion'],ch=['planId','revision','chunkKey','kind','date','round','partIndex','partCount','payloadJson','chunkHash','stageId','createdAt'];
const prs=[],chs=[];
function add(id,rounds,round,status='ACTIVE',corrupt=false){
 const p={id,name:'Synthetic '+id,start:date,end:date,rounds,groups:[['A','Group']],days:[{date,round,entries:[['T0001','A']]}]};
 prs.push([id,p.name,date,date,rounds,1,2,sha(JSON.stringify(p)),1,1,1,0,status,'','',1]);
 for(const [kind,dt,r,items] of [['GROUPS','',null,p.groups],['DAY',date,round,p.days[0].entries]]){
  const payload=JSON.stringify(items);chs.push([id,1,(kind==='GROUPS'?'GROUPS:':'DAY:'+dt+':')+'000',kind,dt,r,0,1,payload,corrupt?'f'.repeat(64):sha(payload),'','']);
 }
}
add('plan3',3,3);add('plan7',7,7);add('archived',5,5,'ARCHIVED');add('corrupt',5,5,'ACTIVE',true);add('bad-round',3,4);
const sheet=(headers,rows)=>({getLastRow:()=>rows.length+1,getRange:(r,c,n,w)=>({getValues:()=>copy([headers,...rows].slice(r-1,r-1+n).map(x=>x.slice(c-1,c-1+w)))})});
const gas={SpreadsheetApp:{openById:()=>({getName:()=> 'topic_study_data',getSheetByName:n=>n==='학습계획'?sheet(ph,prs):sheet(ch,chs),getSpreadsheetTimeZone:()=> 'Asia/Seoul'})},Utilities:{DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'},computeDigest:(_a,v)=>[...Buffer.from(sha(v),'hex')]}};
vm.createContext(gas);vm.runInContext(fs.readFileSync(path.join(__dirname,'study-notification-plan-reader.js'),'utf8'),gas);
const rd=gas.StudyNotificationPlanReader.createGasReader('synthetic-master-000000000000');
assert.deepEqual(Array.from(rd.listVerifiedPlans(owner),p=>p.id),['plan3','plan7']);
const verified=rd.loadVerifiedPlan(owner,'plan7');assert.equal(verified.days[0].round,7);assert.equal(rd.isPlanCurrent(owner,verified),true);
prs[1][1]='Changed without revision';assert.equal(rd.isPlanCurrent(owner,verified),false);
assert.deepEqual(Array.from(rd.listVerifiedPlans(owner),p=>p.id),['plan3']);
console.log('PASS: active multi-round catalog, explicit save/switch, latest revision, no fallback, same-day cross-plan dedupe, old history preserved and real reader hash checks (synthetic)');
