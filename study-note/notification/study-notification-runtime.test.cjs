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
console.log('PASS: rolling runtime budget, overlap, timeout reservation, conservative charges, expiration, corrupt state/clock rollback');
