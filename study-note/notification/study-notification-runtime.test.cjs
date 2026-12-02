'use strict';
const assert=require('node:assert/strict'),R=require('./study-notification-runtime.gs');
let time=1700000000000,locked=false,m=new Map();
const p={getProperty:k=>m.get(k)||null,setProperty:(k,v)=>m.set(k,v)};
const budget=R.create(p,()=>time,fn=>{assert(!locked);locked=true;try{return fn()}finally{locked=false}});
const t=budget.reserve();assert(t.ok);assert.equal(t.deadline-time,30000);
assert.equal(budget.reserve().reason,'runtime-busy');
time+=5000;assert.equal(budget.finish(t).chargedMs,7000);
assert.throws(()=>budget.finish(t),/receipt/);
time+=1000;const crash=budget.reserve();assert(crash.ok);time+=R.RESERVE+1;
const next=budget.reserve();assert(next.ok);time+=5000;
assert.equal(budget.finish(next).usedMs,7000+R.RESERVE+7000);
for(let i=0;i<20;i++){time+=300000;const t=budget.reserve();if(!t.ok){assert.equal(t.reason,'runtime-budget-held');break;}time+=180000;budget.finish(t);}
assert.equal(budget.reserve().reason,'runtime-budget-held');
time+=R.DAY+2*R.RESERVE;const fresh=budget.reserve();assert(fresh.ok);time+=1000;assert.equal(budget.finish(fresh).usedMs,3000);
const good=[...m];time-=2000;assert.throws(()=>budget.reserve(),/clock rollback/);time+=2000;
m.set(good[0][0],'corrupt');assert.throws(()=>budget.reserve());m=new Map(good);
// A legacy ledger is retained; light polls do not reserve runtime or alter it.
{
 const props=new Map();let clock=Date.parse('2026-12-02T08:00:10+09:00');
 const p={getProperty:k=>props.get(k)??null,setProperty:(k,v)=>props.set(k,v)};
 const old=R.create(p,()=>clock,fn=>fn());const first=old.reserve();clock+=10000;old.finish(first);
 clock+=300000;
 const batch=R.create(p,()=>clock,fn=>fn(),{telegramBatch:true}),t=batch.reserve();assert.equal(t.ok,true);
 assert.equal(t.deadline-t.at,150000);clock+=70000;const receipt=batch.finish(t);
 const ledger=props.get('PE_NOTIFICATION_RUNTIME_LEDGER_V1');assert.equal(receipt.usedMs,84000);
 for(let i=1;i<=4;i++){clock=t.at+i*300000;assert.equal(batch.reserve().reason,'batch-slot-held');assert.equal(props.get('PE_NOTIFICATION_RUNTIME_LEDGER_V1'),ledger);}
 clock=t.at+1800000;assert.equal(batch.reserve().ok,true);
}
console.log('PASS: rolling runtime budget, overlap, timeout reservation, conservative charges, expiration, corrupt state/clock rollback, Telegram 30-minute admission and old ledger preservation');
