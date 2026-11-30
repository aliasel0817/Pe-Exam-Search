'use strict';
const assert=require('node:assert/strict'),core=require('./study-notification-core.js'),svc=require('./study-notification-service.js'),workload=require('./study-notification-workload.js');
const owner='synthetic-owner',id='synthetic-plan',date='2026-11-30',{start,end}=core.windowBounds(date);
const settings={...core.DEFAULTS,planId:id,enabled:true};
assert.equal(start,Date.parse(date+'T08:00:00+09:00'));assert.equal(end,Date.parse(date+'T18:00:00+09:00'));
assert.equal(core.WINDOW_LABEL,'08:00~18:00');assert.equal(core.slotAt(start-1,5).inWindow,false);
assert.equal(core.slotAt(start,5).total,120);assert.equal(core.slotAt(end-1,5).index,119);
assert.equal(core.slotAt(end,5).inWindow,false);
assert.deepEqual(settings.fields,['concept','keywords']);assert.equal(settings.maxTopicsPerSlot,2);
const source={topicId:'T9999',topicName:'Synthetic selection',concept:'concept-only',keywords:'keyword-only',technicalComponents:'tech-only'};
const defaultBody=core.prepareTopic(source,settings).body;
assert(defaultBody.includes('토픽: Synthetic selection')&&defaultBody.includes('concept-only')&&defaultBody.includes('keyword-only')&&!defaultBody.includes('tech-only'));
assert(core.prepareTopic(source,{...settings,fields:['technicalComponents']}).body.includes('tech-only'));
assert(core.isOperatingSchedule(settings));assert(!core.isOperatingSchedule({...settings,intervalMinutes:10}));
assert(!core.isOperatingSchedule({...settings,maxTopicsPerSlot:5}));assert(!core.isOperatingSchedule({...settings,maxMessagesPerSlot:21}));
const copy=x=>JSON.parse(JSON.stringify(x));
function store(){const m=new Map();return {m,exclusive:f=>f({get:k=>m.has(k)?copy(m.get(k)):null,list:p=>[...m].filter(([k])=>k.startsWith(p)).map(([key,value])=>({key,value:copy(value)})),commit:cs=>cs.forEach(c=>m.set(c.key,copy(c.value)))})}}
function fixture(ids,overrides={}){
 const plan={id,rounds:3,verified:true,activeRevision:1,activeHash:'a'.repeat(64),days:[{date,round:1,ids}]};
 const topics=new Map(ids.map(tid=>[tid,{topicId:tid,topicName:'Synthetic',concept:'C',keywords:'K',technicalComponents:'T',...overrides[tid]}]));
 const s=store(),sent=[],linkedIds=[];let now=start;
 const deps={now:()=>now,ready:()=>true,scheduleAllowed:core.isOperatingSchedule,loadVerifiedPlan:()=>plan,isPlanCurrent:()=>true,loadTopic:(_o,tid)=>topics.get(tid),isTopicEligible:(_o,tid)=>topics.has(tid),sendSelf:(_o,msg,deadline,guard,topicId)=>{assert(now<deadline&&deadline<=end);assert(guard());assert(topics.has(topicId));assert(msg.startsWith('['+topicId+' '));linkedIds.push(topicId);sent.push(msg);return {httpStatus:200,body:{result_code:0}};}};
 svc.saveSettings(s,owner,0,settings);
 return {s,plan,topics,sent,linkedIds,deps,setNow:n=>now=n,tick:()=>svc.runTick(s,owner,deps)};
}
const ids=Array.from({length:215},(_,i)=>'T'+String(i+1).padStart(4,'0')),f=fixture(ids);
f.setNow(start-1);assert.equal(f.tick().reason,'outside-window');
let reserved=0;
for(let i=0;i<120;i++){
 f.setNow(start+i*300000);const result=f.tick();
 if(i<107)assert.equal(result.reserved,2);
 else if(i===107)assert.equal(result.reserved,1);
 else assert.equal(result.reserved,0);
 reserved+=result.reserved;assert(result.attempted<=20);
 if(i<108)assert.equal(f.tick().reason,'rate-held');
}
assert.equal(reserved,215);assert.equal(f.sent.length,215);
assert.equal(svc.status(f.s,owner,date).confirmed,215);
assert.equal(new Set(f.sent).size,215);f.setNow(end);assert.equal(f.tick().reason,'outside-window');
const long=fixture(['T0001','T0002','T0003'],{T0001:{keywords:'X'.repeat(3500)}});
const firstParts=core.prepareTopic(long.topics.get('T0001'),settings).parts;
assert(firstParts.length>20&&firstParts.length<38);
assert.equal(long.tick().attempted,20);
assert.equal(svc.status(long.s,owner,date).pending,1);
long.setNow(start+300000);const second=long.tick();
assert.equal(second.reserved,2);assert.equal(second.attempted,firstParts.length-20+2);
assert.equal(svc.status(long.s,owner,date).confirmed,3);
assert.deepEqual(long.sent.slice(0,firstParts.length),firstParts.map(p=>p.message));
assert(long.linkedIds.slice(0,firstParts.length).every(id=>id==='T0001'));
assert.deepEqual(long.linkedIds.slice(firstParts.length),['T0002','T0003']);
const legacy=fixture(['T0001']);svc.saveSettings(legacy.s,owner,1,{...settings,maxTopicsPerSlot:5});
const before=JSON.stringify([...legacy.s.m]);assert.equal(legacy.tick().reason,'schedule-settings-required');
assert.equal(JSON.stringify([...legacy.s.m]),before);assert.equal(legacy.sent.length,0);
const ideal=workload.analyzeDay(long.plan,date,tid=>long.topics.get(tid));
assert.equal(ideal.newTopicCapacity,240);assert.equal(ideal.profiles.default.idealSchedule.usedSlots,2);
assert.equal(ideal.profiles.default.idealSchedule.confirmedParts,long.sent.length);
assert.equal(ideal.profiles.default.idealSchedule.complete,true);
console.log('PASS: 08:00/18:00 KST boundaries, 215 topics in 108 slots, two new allocations, pending continuation, old configuration hold, ideal workload parity');
