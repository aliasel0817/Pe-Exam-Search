'use strict';
const assert=require('node:assert/strict'),core=require('./study-notification-core.js'),w=require('./study-notification-workload.js');
const date='2026-11-30',topic=(id,extra={})=>({topicId:id,topicName:'Synthetic topic',concept:'C',background:'B',necessity:'N',features:'F',technicalComponents:'T',keywords:'K',mnemonic:'M',relatedTopics:'R',...extra});
const rows=new Map([['T0001',topic('T0001',{technicalComponents:'x'.repeat(5000)})],['T0002',topic('T0002',{relatedTopics:''})],['T0003',topic('T0003')]]);
const p={id:'synthetic-plan',name:'synthetic',rounds:3,activeRevision:1,activeHash:'a'.repeat(64),verified:true,days:[{date,round:1,ids:[...rows.keys()]}]};
const r=w.analyzeDay(p,date,id=>rows.get(id));
assert.equal(r.assigned,3);assert.equal(r.eligible,3);assert.equal(r.slots,120);assert.equal(r.partCapacity,2400);
for(const [name,fields] of [['title',[]],...core.FIELDS.map(([f])=>[f,[f]]),['default',core.DEFAULTS.fields],['all',core.FIELDS.map(x=>x[0])]]){
 const expected=[...rows.values()].map(t=>core.prepareTopic(t,{...core.DEFAULTS,planId:p.id,fields}).parts.length);
 assert.equal(r.profiles[name].messages,expected.reduce((a,b)=>a+b,0));assert.equal(r.profiles[name].maxPartsPerTopic,Math.max(...expected));
}
assert.equal(r.profiles.all.topicsOverSlotCap,1);assert.equal(r.profiles.all.missingFields,1);
assert.equal(r.profiles.all.idealSchedule.complete,true);assert.equal(r.profiles.all.idealSchedule.confirmedParts,r.profiles.all.messages);
assert(r.profiles.all.idealSchedule.usedSlots>1);assert(!JSON.stringify(r).includes('Synthetic topic'));assert(!JSON.stringify(r).includes('T0001'));
const limited=w.analyzeDay(p,date,id=>rows.get(id),{intervalMinutes:60,maxMessagesPerSlot:1,maxTopicsPerSlot:1});
assert.equal(limited.slots,10);assert.equal(limited.profiles.all.idealSchedule.complete,false);
assert(limited.profiles.all.idealSchedule.remainingTopics>0);assert.equal(limited.profiles.all.withinPartCapacity,false);
const missing=w.analyzeDay(p,date,id=>id==='T0003'?null:rows.get(id));
assert.equal(missing.unavailable,1);assert.equal(missing.profiles.default.idealSchedule.complete,false);
assert.throws(()=>w.analyzeDay({...p,verified:false},date,id=>rows.get(id)),/verified/);
assert.throws(()=>w.analyzeDay({...p,days:[{date,round:1,ids:['T0001','T0001']}]},date,id=>rows.get(id)),/assignment/);
assert.throws(()=>w.analyzeDay(p,'2026-02-30',id=>rows.get(id)),/date/);
const none=w.analyzeDay(p,'2026-12-01',id=>{throw Error('should not read topic')});assert.equal(none.assigned,0);
console.log('PASS: editor-only exact core workload estimates, ideal pending continuation, bounded capacity, exclusions and redaction');
