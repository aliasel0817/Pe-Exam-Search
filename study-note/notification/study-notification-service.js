/* Stage 2 candidate: server-only service. No real transport, timers or global routes. */
(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-notification-core.js'));
  else root.StudyNotificationServiceFactory=factory;
})(typeof globalThis!=='undefined'?globalThis:this,function createService(core,profile){
  'use strict';
  const must=(ok,msg)=>{if(!ok)throw Error(msg);};
  // Server-only message profile. The legacy Kakao path remains the default.
  const messageLimit=profile?profile.maxMessageLength:200;
  const prepare=profile?profile.prepareTopic:core.prepareTopic;
  const classify=profile?profile.classifyOutcome:core.classifyKakaoOutcome;
  must(Number.isSafeInteger(messageLimit)&&messageLimit>=200&&messageLimit<=4096&&
    typeof prepare==='function'&&typeof classify==='function','invalid server message profile');
  const enc=s=>encodeURIComponent(s);
  const clone=o=>JSON.parse(JSON.stringify(o));
  const scope=(kind,owner)=>kind+'|'+enc(owner)+'|';
  const settingsKey=o=>scope('settings',o);
  const batch=core.telegramBatch===true;
  const legacySlotKey=o=>scope('slot',o);
  const slotKey=o=>scope(batch?'slot-batch':'slot',o);
  const jobPrefix=o=>scope('job',o);
  const jobKey=(o,p,d,t)=>jobPrefix(o)+[p,d,t].map(enc).join('|');
  const partPrefix=j=>'part|'+j+'|';
  const partKey=(j,i)=>partPrefix(j)+String(i).padStart(8,'0');
  const isOwner=o=>typeof o==='string'&&o.length>0&&o.length<=200;
  const patch=(key,value)=>({key,value});
  function checkOwner(owner){must(isOwner(owner),'verified server owner required');}
  function saveSettings(store,owner,expectedVersion,raw){
    checkOwner(owner);
    const next=core.cleanSettings(raw);
    must(Number.isSafeInteger(expectedVersion)&&expectedVersion>=0,'expected version required');
    return store.exclusive(tx=>{
      const k=settingsKey(owner),old=tx.get(k),v=old?old.version:0;
      if(v!==expectedVersion)return {ok:false,reason:'settings-conflict',version:v};
      must(v<Number.MAX_SAFE_INTEGER,'settings version exhausted');
      const value={version:v+1,settings:next};
      tx.commit([patch(k,value)]);
      return {ok:true,...clone(value)};
    });
  }
  function readSettings(store,owner){
    checkOwner(owner);
    return store.exclusive(tx=>clone(tx.get(settingsKey(owner))||{version:0,settings:null}));
  }
  function listJobs(tx,owner){
    const rows=tx.list(jobPrefix(owner));
    for(const r of rows)must(r&&r.value&&r.value.ownerId===owner&&r.key===jobKey(owner,r.value.planId,r.value.date,r.value.topicId),'job identity mismatch');
    return rows.map(r=>({...r.value,key:r.key}));
  }
  function readParts(tx,job){
    const rows=tx.list(partPrefix(job.key)).sort((a,b)=>a.key.localeCompare(b.key));
    must(rows.length===job.partCount&&rows.every((r,i)=>r.key===partKey(job.key,i+1)&&r.value.part===i+1&&r.value.total===job.partCount&&typeof r.value.message==='string'&&r.value.message.length<=messageLimit&&['pending','sending','confirmed','rejected','unknown'].includes(r.value.state)),'persisted part set invalid');
    return rows;
  }
  function recoverJob(tx,job){
    const rows=readParts(tx,job),changes=[];
    for(const r of rows)if(r.value.state==='sending'){
      r.value={...r.value,state:'unknown'};
      changes.push(patch(r.key,r.value));
    }
    const states=rows.map(r=>r.value.state);
    const status=states.includes('unknown')?'unknown':states.includes('rejected')?'rejected':states.every(s=>s==='confirmed')?'confirmed':'pending';
    if(job.status!==status){job={...job,status};const {key,...value}=job;changes.push(patch(key,value));}
    if(changes.length)tx.commit(changes);
    return {job,rows};
  }
  function reservation(tx,candidate,prepared,settingsVersion,topicName,reservedAt){
    const key=jobKey(candidate.ownerId,candidate.planId,candidate.date,candidate.topicId);
    must(!tx.get(key),'duplicate reservation');
    must(prepared.topicId===candidate.topicId&&Array.isArray(prepared.parts)&&prepared.parts.length>0&&prepared.parts.every((p,i)=>p.part===i+1&&p.total===prepared.parts.length&&typeof p.message==="string"&&p.message.length>0&&p.message.length<=messageLimit),'message identity mismatch');
    const job={...candidate,settingsVersion,status:'pending',partCount:prepared.parts.length,topicName,reservedAt};
    const changes=[patch(key,job)];
    for(const p of prepared.parts)changes.push(patch(partKey(key,p.part),{part:p.part,total:p.total,message:p.message,state:'pending'}));
    return {job:{...job,key},changes};
  }
  function reserve(tx,candidate,prepared,settingsVersion,topicName,reservedAt){
    const r=reservation(tx,candidate,prepared,settingsVersion,topicName,reservedAt);
    tx.commit(r.changes);return r.job;
  }
  function runTick(store,owner,deps){
    checkOwner(owner);
    for(const name of ['now','ready','loadVerifiedPlan','isPlanCurrent','loadTopic','sendSelf'])must(typeof deps?.[name]==='function','trusted adapter required: '+name);
    return store.exclusive(tx=>{
      const record=tx.get(settingsKey(owner));
      const result={reason:'disabled',attempted:0,confirmedParts:0,held:0,reserved:0};
      if(!record?.settings?.enabled)return result;
      const settings=batch?core.operatingSettings(record.settings):core.cleanSettings(record.settings),now=deps.now();
      const cutoff=Number.isSafeInteger(deps.executionDeadline)?deps.executionDeadline:Infinity;
      // Server-only opt-in. A Telegram claim may finish in the next wall-clock slot,
      // but never beyond the existing finite runtime ticket or end of the day window.
      const finishClaim=profile?.completeClaimWithinRuntime===true&&Number.isSafeInteger(cutoff);
      const stable=finishClaim&&profile?.stableCadence===true;
      const fast=finishClaim&&profile?.efficientAutomatic===true&&deps.finalNetworkGuard===true;
      const intervalMs=settings.intervalMinutes*60000,jitterMs=30000;
      // Use the trigger's start rather than variable configuration/journal latency.
      const claimAt=stable&&Number.isSafeInteger(deps.invocationStartedAt)&&deps.invocationStartedAt<=now&&now-deps.invocationStartedAt<=(batch?180000:60000)?deps.invocationStartedAt:now;
      if(now>=cutoff)return {...result,reason:'runtime-deadline'};
      if(typeof deps.scheduleAllowed==='function'&&deps.scheduleAllowed(settings)!==true)return {...result,reason:'schedule-settings-required'};
      const slot=core.slotAt(claimAt,settings.intervalMinutes),actualSlot=core.slotAt(now,settings.intervalMinutes);
      if(!slot.inWindow||!actualSlot.inWindow||actualSlot.date!==slot.date)return {...result,reason:'outside-window'};
      if(stable)result.slotMinute=slot.scheduledMinute;
      if(deps.ready(owner)!==true)return {...result,reason:'not-ready'};
      const last=tx.get(slotKey(owner));
      // Retain the legacy key for rollback. The shared per-day/round job ledger
      // still deduplicates all deliveries, including the pre-migration sends.
      if(batch){
        const old=tx.get(legacySlotKey(owner));
        if(old){must(Number.isSafeInteger(old.nextEligibleAt)&&typeof old.claimedKey==='string','invalid legacy slot');if(claimAt<old.nextEligibleAt)return {...result,reason:'rate-held',nextEligibleAt:old.nextEligibleAt};}
      }
      if(last&&(!Number.isFinite(last.nextEligibleAt)||typeof last.claimedKey!=='string'))throw Error('slot state invalid');
      if(last){
        let next=last.nextEligibleAt;
        if(stable){
          // Backward-compatible v2 journal: nextEligibleAt was claim time + 5 min.
          // One global wall-clock slot across plan/settings changes, with a bounded
          // 30-second jitter allowance (never adjacent-boundary bursts).
          const k=JSON.parse(last.claimedKey);
          must(Array.isArray(k)&&k.length===4&&k[0]===owner&&typeof k[1]==='string'&&Number.isInteger(k[3])&&k[3]>=core.START&&k[3]<core.END&&(k[3]-core.START)%settings.intervalMinutes===0,'invalid prior slot');
          const prev=core.windowBounds(k[2]).start+(k[3]-core.START)*60000;
          must(last.cadenceVersion===undefined||last.cadenceVersion===2,'unsupported cadence state');
          const at=last.cadenceVersion===2?last.claimedAt:last.nextEligibleAt-intervalMs;
          must(Number.isSafeInteger(at)&&at>=prev&&at<prev+intervalMs,'invalid prior claim time');
          next=Math.max(prev+intervalMs,at+intervalMs-jitterMs);
          if(last.cadenceVersion===2)must(last.nextEligibleAt===next,'invalid cadence deadline');
        }
        if(claimAt<next)return {...result,reason:'rate-held',...(stable?{nextEligibleAt:next}:{})};
      }
      const plan=deps.loadVerifiedPlan(owner,settings.planId);
      const jobs=listJobs(tx,owner);
      const proposal=core.proposeSlot({settings,now:claimAt,ownerId:owner,plan,records:jobs,claimedSlotKeys:last?[last.claimedKey]:[]});
      if(!['ready','nothing-to-send'].includes(proposal.reason))return {...result,reason:proposal.reason};
      const day=plan.days.find(d=>d.date===slot.date);
      const end=core.windowBounds(slot.date).end;
      const deadline=Math.min(cutoff,finishClaim?end:Date.parse(slot.date+'T00:00:00+09:00')+Math.min(core.END,slot.scheduledMinute+settings.intervalMinutes)*60000);
      const validClaimSlot=n=>n.inWindow&&n.date===slot.date&&(finishClaim||n.index===slot.index);
      if(deps.isPlanCurrent(owner,plan)!==true)return {...result,reason:'plan-changed'};
      // Only current day's still-assigned pending jobs may resume.
      const due=jobs.filter(j=>j.planId===settings.planId&&j.date===slot.date&&j.round===day.round&&day.ids.includes(j.topicId)&&j.status!=='confirmed');
      const pending=[];
      for(const job of due){
        const recovered=recoverJob(tx,job);
        if(recovered.job.status==='pending')pending.push(recovered.job);
        else if(recovered.job.status!=='confirmed')result.held++;
      }
      if(!pending.length&&!proposal.candidates.length)return {...result,reason:'nothing-to-send'};
      // Claim durable slot before any external call. Crash here loses a slot, not a message.
      const fresh=core.slotAt(deps.now(),settings.intervalMinutes);
      if(deps.now()>=deadline||!validClaimSlot(fresh))return {...result,reason:'slot-expired'};
      const slotEnd=Date.parse(slot.date+'T00:00:00+09:00')+(slot.scheduledMinute+settings.intervalMinutes)*60000;
      const nextEligibleAt=stable?Math.max(slotEnd,claimAt+intervalMs-jitterMs):now+intervalMs;
      tx.commit([patch(slotKey(owner),{claimedKey:proposal.slotKey,nextEligibleAt,settingsVersion:record.version,...(stable?{cadenceVersion:2,claimedAt:claimAt}:{})})]);
      let pendingVisited=0,stop=false;
      function defer(reason){if(finishClaim&&!result.deferredReason)result.deferredReason=reason;return false;}
      function timeAllowed(){const at=deps.now();return at>=deadline?defer(at>=end?'outside-window':'runtime-deadline'):true;}
      function stillCurrent(){
        const n=core.slotAt(deps.now(),settings.intervalMinutes);
        return timeAllowed()&&(validClaimSlot(n)||defer('outside-window'))&&(deps.isPlanCurrent(owner,plan)===true||defer('plan-changed'))&&timeAllowed();
      }
      function canSend(){return (fast?(timeAllowed()&&(validClaimSlot(core.slotAt(deps.now(),settings.intervalMinutes))||defer('outside-window'))):stillCurrent())&&(deps.ready(owner)===true||defer('not-ready'));}
      function eligibleTopic(id){
        if(typeof deps.isTopicEligible==='function')return deps.isTopicEligible(owner,id)===true;
        return deps.loadTopic(owner,id)?.topicId===id;
      }
      function deliver(job,newlyLoaded=false){
        if((!fast||!newlyLoaded)&&!eligibleTopic(job.topicId)){result.held++;return;}
        const {rows}=recoverJob(tx,job);
        for(const r of rows){
          if(r.value.state==='confirmed')continue;
          if(r.value.state!=='pending'){result.held++;return;}
          if(result.attempted>=settings.maxMessagesPerSlot||!canSend()){stop=true;return;}
          if(!fast&&!eligibleTopic(job.topicId)){result.held++;return;}
          // Persist the uncertain marker before the request; on crash never resend blindly.
          tx.commit([patch(r.key,{...r.value,state:'sending'})]);
          if(!fast&&(!canSend()||!eligibleTopic(job.topicId))){
            tx.commit([patch(r.key,{...r.value,state:'pending'})]);
            stop=true;return;
          }
          let outcome='unknown',notAttempted=false,rateLimited=false;
          try{
            const guard=()=>stillCurrent()&&(eligibleTopic(job.topicId)||defer('topic-ineligible'));
            const reply=deps.sendSelf(owner,r.value.message,deadline,guard,job.topicId,fast);
            // Only the trusted transport may certify that no message request was issued.
            notAttempted=reply?.notAttempted===true;
            if(!notAttempted){outcome=classify(reply?.httpStatus,reply?.body);rateLimited=batch&&reply?.httpStatus===429&&reply?.body?.ok===false&&reply.body.error_code===429&&outcome==='rejected';}
          }catch(_){/* request may have reached Kakao; do not retry */}
          if(!['confirmed','rejected','unknown'].includes(outcome))outcome='unknown';
          if(notAttempted){
            if(fast&&timeAllowed()&&deps.ready(owner)!==true)defer('not-ready');
            tx.commit([patch(r.key,{...r.value,state:'pending'})]);defer('transport-not-attempted');stop=true;return;
          }
          result.attempted++;
          // A verified 429 means Telegram did not accept this request. Limit
          // retries; never replay unknown, sending, or existing rejected rows.
          if(rateLimited&&Number.isSafeInteger(r.value.safeRetries??0)&&(r.value.safeRetries??0)<2){
            tx.commit([patch(r.key,{...r.value,state:'pending',safeRetries:(r.value.safeRetries??0)+1})]);
            defer('telegram-rate-limited');stop=true;return;
          }
          if(fast){
            // Atomically record the receipt and the job's derived state. The
            // durable sending marker above is still written/read back before I/O.
            r.value={...r.value,state:outcome};
            const states=rows.map(row=>row.value.state);
            const status=states.includes('unknown')?'unknown':states.includes('rejected')?'rejected':states.every(x=>x==='confirmed')?'confirmed':'pending';
            const changes=[patch(r.key,r.value)];
            if(job.status!==status){const {key,...value}=job;changes.push(patch(key,{...value,status}));job={...job,status};}
            tx.commit(changes);
          }else tx.commit([patch(r.key,{...r.value,state:outcome})]);
          if(outcome==='confirmed')result.confirmedParts++;
          else {result.held++;recoverJob(tx,job);stop=true;return;}
        }
        recoverJob(tx,job);
      }
      for(const j of pending){
        // Continuations do not consume the NEW topic allocation limit, but
        // remain subject to the same total message/attempt cap and deadline.
        if(stop||pendingVisited>=(batch?settings.maxTopicsPerSlot:settings.maxMessagesPerSlot)||result.attempted>=settings.maxMessagesPerSlot)break;
        pendingVisited++;deliver(j);
      }
      if(batch){
        // Fetch the candidate set together, then reserve in one durable batch.
        // Final live plan, topic, binding and time checks remain per message.
        const count=Math.max(0,settings.maxTopicsPerSlot-pendingVisited);
        const selected=proposal.candidates.slice(0,count);
        if(!stop&&selected.length&&result.attempted<settings.maxMessagesPerSlot&&canSend()){
          const ids=selected.map(c=>c.topicId);
          const topics=typeof deps.loadTopics==='function'?deps.loadTopics(owner,ids):new Map(ids.map(id=>[id,deps.loadTopic(owner,id)]));
          if(stillCurrent()&&canSend()){
            const allocations=[];
            for(const candidate of selected){
              if(!timeAllowed())break;
              const topic=topics.get(candidate.topicId);
              if(!topic||topic.topicId!==candidate.topicId){result.held++;continue;}
              allocations.push(reservation(tx,candidate,prepare(topic,settings),record.version,topic.topicName,deps.now()));
            }
            if(allocations.length&&timeAllowed()){
              tx.commit(allocations.flatMap(a=>a.changes));result.reserved+=allocations.length;
              for(const a of allocations){if(stop||!canSend())break;deliver(a.job,true);}
            }
          }
        }
        return {...result,reason:'processed',capacityRisk:proposal.capacityRisk===true};
      }
      for(const candidate of proposal.candidates){
        if(stop||result.reserved>=settings.maxTopicsPerSlot||result.attempted>=settings.maxMessagesPerSlot||!canSend())break;
        const topic=deps.loadTopic(owner,candidate.topicId);
        if(!topic||topic.topicId!==candidate.topicId){result.held++;continue;}
        const prepared=prepare(topic,settings);
        if(!(fast?stillCurrent():canSend()))break;
        const job=reserve(tx,candidate,prepared,record.version,topic.topicName,deps.now());
        result.reserved++;
        deliver(job,true);
      }
      return {...result,reason:'processed',capacityRisk:proposal.capacityRisk===true};
    });
  }
  function status(store,owner,date,assignment){
    checkOwner(owner);
    must(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date),'date required');
    return store.exclusive(tx=>{
      const s=tx.get(settingsKey(owner)),planId=s?.settings?.planId;
      const result={settingsVersion:s?.version||0,planId:planId||null,date,reserved:0,confirmed:0,pending:0,rejected:0,unknown:0};
      const allowed=assignment?new Set(assignment.ids):null;
      for(const j of listJobs(tx,owner).filter(j=>j.planId===planId&&j.date===date&&(!allowed||(j.round===assignment.round&&allowed.has(j.topicId))))){
        const states=readParts(tx,j).map(r=>r.value.state);
        const state=states.some(x=>x==='unknown'||x==='sending')?'unknown':states.includes('rejected')?'rejected':states.every(x=>x==='confirmed')?'confirmed':'pending';
        result.reserved++;result[state]++;
      }
      return result;
    });
  }
  function history(store,owner,date,offset=0,limit=20){
    checkOwner(owner);
    must(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date,'valid date required');
    must(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=25,'invalid history page');
    return store.exclusive(tx=>{
      const planId=tx.get(settingsKey(owner))?.settings?.planId;
      const jobs=listJobs(tx,owner).filter(j=>j.planId===planId&&j.date===date).sort((a,b)=>(a.reservedAt||0)-(b.reservedAt||0)||a.topicId.localeCompare(b.topicId));
      const rows=jobs.slice(offset,offset+limit).map(j=>{
        const parts=readParts(tx,j),states=parts.map(r=>r.value.state);
        const status=states.some(s=>s==='unknown'||s==='sending')?'unknown':states.includes('rejected')?'rejected':states.every(s=>s==='confirmed')?'confirmed':'pending';
        return {topicId:j.topicId,topicName:j.topicName||j.topicId,round:j.round,date:j.date,status,partCount:j.partCount,confirmedParts:states.filter(s=>s==='confirmed').length,reservedAt:j.reservedAt||null};
      });
      return {date,total:jobs.length,rows,nextOffset:offset+rows.length<jobs.length?offset+rows.length:null};
    });
  }
  // Read-only current-day view, including never-reserved assignments. The
  // delivery ledger remains authoritative; unknown/rejected are never retried.
  function unconfirmedToday(store,owner,plan,date,offset=0,limit=20,lookup){
    checkOwner(owner);
    must(plan?.verified===true&&Number.isInteger(plan.rounds)&&plan.rounds>=1&&plan.rounds<=30&&typeof plan.id==='string','verified assignment required');
    must(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=25,'invalid history page');
    const day=plan.days.find(d=>d.date===date);
    if(!day)return {date,total:0,rows:[],nextOffset:null,scope:'unconfirmed-today'};
    must(Array.isArray(day.ids)&&new Set(day.ids).size===day.ids.length,'invalid assignment');
    return store.exclusive(tx=>{
      const prior=new Map(),current=new Map(),otherToday=new Map();
      for(const j of listJobs(tx,owner)){
        if(j.planId!==plan.id){if(j.date===date)otherToday.set(j.topicId,j);continue;}
        if(j.date===date)current.set(j.topicId,j);
        else if(j.round===day.round)prior.set(j.topicId,j);
      }
      const remaining=[];
      for(const topicId of day.ids){
        const j=current.get(topicId),old=prior.get(topicId)||otherToday.get(topicId);
        if(j&&j.round===day.round){
          const parts=readParts(tx,j),states=parts.map(r=>r.value.state);
          const status=states.some(s=>s==='unknown'||s==='sending')?'unknown':states.includes('rejected')?'rejected':states.every(s=>s==='confirmed')?'confirmed':'pending';
          if(status!=='confirmed')remaining.push({topicId,topicName:j.topicName||topicId,round:day.round,date,status,partCount:j.partCount,confirmedParts:states.filter(s=>s==='confirmed').length,reviewParts:parts.filter(r=>['sending','unknown','rejected'].includes(r.value.state)).slice(0,20).map(r=>({part:r.value.part,state:r.value.state==='sending'?'unknown':r.value.state}))});
        }else if(j||old){
          // Preserve existing day/round dedupe even after reassignment.
          const held=j||old;remaining.push({topicId,topicName:held.topicName||topicId,round:day.round,date,status:'duplicate-held',heldDate:held.date,partCount:held.partCount,confirmedParts:null});
        }else remaining.push({topicId,round:day.round,date,status:'unreserved',partCount:0,confirmedParts:0});
      }
      const rows=remaining.slice(offset,offset+limit).map(row=>{
        if(!row.topicName){
          const topic=typeof lookup==='function'?lookup(row.topicId):null;
          return {...row,topicName:topic?.topicId===row.topicId?topic.topicName:row.topicId,status:topic?'unreserved':'source-unavailable'};
        }
        return row;
      });
      return {date,total:remaining.length,rows,nextOffset:offset+rows.length<remaining.length?offset+rows.length:null,scope:'unconfirmed-today'};
    });
  }
  function nextEligible(store,owner){
    checkOwner(owner);return store.exclusive(tx=>Math.max(tx.get(slotKey(owner))?.nextEligibleAt||0,batch?tx.get(legacySlotKey(owner))?.nextEligibleAt||0:0)||null);
  }
  return Object.freeze({saveSettings,readSettings,runTick,status,history,unconfirmedToday,nextEligible,withProfile:(next,schedule=core)=>createService(schedule,next)});
});
