/* Dedicated scheduler only. Conservative rolling-24h estimate, not Google's
 * account-wide quota meter. A killed invocation retains its full reservation.
 * No properties or external calls on load. */
var StudyNotificationRuntime=(function(){
 'use strict';
 const KEY='PE_NOTIFICATION_RUNTIME_LEDGER_V1',DAY=86400000,RESERVE=362000,LIMIT=3600000,SOFT=30000;
 const must=(ok,msg)=>{if(!ok)throw Error(msg);};
 const POLL_KEY='PE_TELEGRAM_BATCH_ADMISSION_V1',BATCH_INTERVAL=1800000,BATCH_SOFT=150000;
 function create(p,now,withLock,options={}){
  const batch=options.telegramBatch===true;
  function load(at){
   const raw=p.getProperty(KEY),rows=raw?JSON.parse(raw):[];
   must(Number.isSafeInteger(at)&&at>0&&Array.isArray(rows)&&rows.length<=200,'runtime ledger invalid');
   let prev=0;
   for(const r of rows){
    must(Array.isArray(r)&&r.length===3&&Number.isSafeInteger(r[0])&&r[0]>prev&&r[0]<=at&&Number.isSafeInteger(r[1])&&r[1]>0&&r[1]<=DAY&&(r[2]===0||r[2]===1),'runtime ledger invalid or clock rollback');
    must(r[2]===1||r[1]===RESERVE,'runtime reservation invalid');
    prev=r[0];
   }
   return rows.filter(r=>r[0]+Math.max(RESERVE,r[1])+DAY>=at);
  }
  function save(rows){
   const raw=JSON.stringify(rows);must(rows.length<=200&&raw.length<=8500,'runtime ledger capacity');
   p.setProperty(KEY,raw);must(p.getProperty(KEY)===raw,'runtime ledger persistence failure');
  }
  function reserve(){return withLock(()=>{
   const at=now();
   // Existing five-minute trigger is a lightweight wake-up. Admit at most
   // one heavy invocation in each 30-minute wall-clock slot. No sheet I/O
   // and no runtime reservation for the other wake-ups.
   if(batch){
    const raw=p.getProperty(POLL_KEY);
    if(raw!==null){const prev=Number(raw);must(Number.isSafeInteger(prev)&&prev>0&&prev<=at&&String(prev)===raw,'invalid batch admission');
     const next=Math.max((Math.floor(prev/BATCH_INTERVAL)+1)*BATCH_INTERVAL,prev+BATCH_INTERVAL-30000);
     if(at<next)return {ok:false,reason:'batch-slot-held',nextEligibleAt:next};}
   }
   const rows=load(at),last=rows[rows.length-1];
   if(last&&(last[0]===at||(!last[2]&&at-last[0]<RESERVE)))return {ok:false,reason:'runtime-busy'};
   const usedMs=rows.reduce((n,r)=>n+r[1],0);
   if(usedMs+RESERVE>LIMIT||rows.length>=200)return {ok:false,reason:'runtime-budget-held',...(batch?{usedMs,remainingMs:Math.max(0,LIMIT-usedMs),nextBudgetAt:rows.length?rows[0][0]+Math.max(RESERVE,rows[0][1])+DAY+1:null}:{})};
   rows.push([at,RESERVE,0]);save(rows);
   if(batch){p.setProperty(POLL_KEY,String(at));must(p.getProperty(POLL_KEY)===String(at),'batch admission persistence failure');}
   return {ok:true,at,deadline:at+(batch?BATCH_SOFT:SOFT)};
  });}
  function finish(ticket){return withLock(()=>{
   const at=now(),rows=load(at),r=rows.find(x=>x[0]===ticket?.at);
   must(ticket?.ok===true&&r&&r[2]===0&&at>=r[0],'runtime receipt mismatch');
   // Allow for ledger/trigger overhead. A timeout never reaches this receipt.
   r[1]=Math.max(2000,at-r[0]+2000);r[2]=1;save(rows);
   return {elapsedMs:at-r[0],chargedMs:r[1],usedMs:rows.reduce((n,x)=>n+x[1],0)};
  });}
  return Object.freeze({reserve,finish});
 }
 function gas(p,options){
  return create(p,()=>Date.now(),fn=>{
   const lock=LockService.getScriptLock();must(lock.tryLock(1000),'runtime lock busy');
   try{return fn();}finally{lock.releaseLock();}
  },options);
 }
 return Object.freeze({create,gas,LIMIT,RESERVE,SOFT,DAY});
})();
if(typeof module==='object'&&module.exports)module.exports=StudyNotificationRuntime;
