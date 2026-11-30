/* Editor-only workload estimate. Uses the exact existing core splitter.
 * No HTTP, provider, journal mutation, properties, secrets or source text in results. */
(function(root,factory){
 'use strict';
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-notification-core.js'));
 else root.StudyNotificationWorkload=factory(root.StudyNotificationCore);
})(typeof globalThis!=='undefined'?globalThis:this,function(core){
 'use strict';
 const must=(v,m)=>{if(!v)throw Error(m);};
 const profiles=[['title',[]],...core.FIELDS.map(([key])=>[key,[key]]),['default',core.DEFAULTS.fields],['all',core.FIELDS.map(f=>f[0])]];
 function ideal(plan,day,settings,counts){
  // Model the existing service: pending parts first, then core-proposed jobs.
  // All ticks occur exactly on time and all I/O is instantaneous/confirmed.
  // No historical claims, real network, quota or execution-time guarantee.
  const ownerId='workload-estimate',jobs=new Map(),records=[];
  const total=core.slotAt(core.windowBounds(day.date).start,settings.intervalMinutes).total;
  let sent=0,completed=0,used=0;
  for(let i=0;i<total;i++){
   const now=core.windowBounds(day.date).start+i*settings.intervalMinutes*60000;
   const proposal=core.proposeSlot({settings,now,ownerId,plan,records,claimedSlotKeys:[]});
   if(!['ready','nothing-to-send'].includes(proposal.reason))break;
   let pendingVisited=0,newReserved=0,parts=0;
   function deliver(job){
    const n=Math.min(job.left,settings.maxMessagesPerSlot-parts);
    job.left-=n;parts+=n;sent+=n;if(!job.left)completed++;
   }
   for(const job of jobs.values()){
    if(pendingVisited>=settings.maxMessagesPerSlot||parts>=settings.maxMessagesPerSlot)break;
    if(job.left){pendingVisited++;deliver(job);}
   }
   for(const candidate of proposal.candidates){
    if(newReserved>=settings.maxTopicsPerSlot||parts>=settings.maxMessagesPerSlot)break;
    const n=counts.get(candidate.topicId);
    if(!n||jobs.has(candidate.topicId))continue;
    const job={left:n};jobs.set(candidate.topicId,job);records.push(candidate);newReserved++;deliver(job);
   }
   if(parts)used++;
   if(completed===counts.size)break;
  }
  return {slots:total,usedSlots:used,confirmedParts:sent,completedTopics:completed,
   remainingTopics:counts.size-completed,complete:completed===counts.size};
 }
 function analyzeDay(plan,date,loadTopic,options={}){
  must(plan?.verified===true&&Number.isInteger(plan.rounds)&&plan.rounds>=1&&plan.rounds<=30&&/^[a-f0-9]{64}$/.test(plan.activeHash||'')&&
   Number.isSafeInteger(plan.activeRevision)&&plan.activeRevision>0&&Array.isArray(plan.days),'verified active plan required');
  must(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&
   Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date,'date required');
  must(typeof loadTopic==='function','read-only topic loader required');
  const days=plan.days.filter(d=>d.date===date);must(days.length<=1,'duplicate schedule date');
  const day=days[0]||{date,round:null,ids:[]};
  must(Array.isArray(day.ids)&&day.ids.every(id=>/^T\d{4}$/.test(id))&&new Set(day.ids).size===day.ids.length&&
   (!day.ids.length||(Number.isInteger(day.round)&&day.round>=1&&day.round<=plan.rounds)),'invalid daily assignment');
  const base=core.cleanSettings({...core.DEFAULTS,...options,planId:plan.id,enabled:true,fields:[]});
  const slots=core.slotAt(core.windowBounds(date).start,base.intervalMinutes).total;
  const result={readOnly:true,date,round:day.round,assigned:day.ids.length,eligible:0,unavailable:0,
   intervalMinutes:base.intervalMinutes,maxTopicsPerSlot:base.maxTopicsPerSlot,maxMessagesPerSlot:base.maxMessagesPerSlot,
   slots,partCapacity:slots*base.maxMessagesPerSlot,newTopicCapacity:slots*base.maxTopicsPerSlot,profiles:{}};
  const topics=new Map();
  for(const id of day.ids){
   const t=loadTopic(id);
   if(!t||t.topicId!==id||typeof t.topicName!=='string'||!t.topicName.trim()){result.unavailable++;continue;}
   topics.set(id,t);
  }
  result.eligible=topics.size;
  for(const [key,fields] of profiles){
   const settings=core.cleanSettings({...base,fields}),counts=new Map();
   let parts=0,maxParts=0,overSlotCap=0,missingFields=0;
   for(const [id,t] of topics){
    const p=core.prepareTopic(t,settings);
    counts.set(id,p.parts.length);parts+=p.parts.length;maxParts=Math.max(maxParts,p.parts.length);
    if(p.exceedsSlotCap)overSlotCap++;
    for(const k of fields)if(t[k]===null||t[k]===undefined||t[k]==='')missingFields++;
   }
   const p={messages:parts,maxPartsPerTopic:maxParts,topicsOverSlotCap:overSlotCap,missingFields,
    withinPartCapacity:parts<=result.partCapacity};
   if(key==='default'||key==='all'){
    p.idealSchedule=day.ids.length?ideal(plan,day,settings,counts):{slots,usedSlots:0,confirmedParts:0,completedTopics:0,remainingTopics:0,complete:true};
    // Missing/excluded source records are never claimed as complete.
    p.idealSchedule.complete=p.idealSchedule.complete&&result.unavailable===0;
   }
   result.profiles[key]=p;
  }
  return result;
 }
 return Object.freeze({analyzeDay});
});
