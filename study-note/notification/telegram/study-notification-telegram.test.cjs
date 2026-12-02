'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const core=require('../study-notification-core.js'),legacy=require('../study-notification-service.js'),tg=require('./study-notification-telegram.js'),{build}=require('./build-telegram-gas.cjs');
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS '+name);}
const copy=v=>JSON.parse(JSON.stringify(v));
function memory(){
 const state=new Map();let locked=false;
 return {state,isLocked:()=>locked,exclusive(fn){assert.equal(locked,false);locked=true;try{return fn({get:k=>state.has(k)?copy(state.get(k)):null,list:p=>[...state].filter(([k])=>k.startsWith(p)).map(([key,value])=>({key,value:copy(value)})),commit:changes=>changes.forEach(c=>state.set(c.key,copy(c.value)))});}finally{locked=false;}}};
}
const owner='synthetic-telegram-owner',planId='synthetic-plan',start=Date.parse('2026-12-02T08:00:00+09:00'),date='2026-12-02';
const settings={...core.DEFAULTS,enabled:true,planId,fields:['concept','keywords']};
const plan={id:planId,name:'Synthetic',start:date,end:date,rounds:3,verified:true,activeRevision:1,activeHash:'a'.repeat(64),days:[{date,round:1,ids:['T0001','T0002','T0003']}]};
const topics=new Map(plan.days[0].ids.map((id,i)=>[id,{topicId:id,topicName:'Synthetic '+i,concept:'가나다 🧪 <>& '.repeat(40),keywords:'K'}]));
const token='12345678:'+'X'.repeat(40),binding={botId:'12345678',chatId:'987654321',userId:'987654321'};
const accepted=(n=1,chat=987654321)=>({httpStatus:200,body:{ok:true,result:{message_id:n,chat:{id:chat,type:'private'}}}});
const rejected=n=>({httpStatus:n,body:{ok:false,error_code:n,parameters:{retry_after:120}}});
function fixture(over={}){
 const store=memory(),calls=[];let now=start,approved=true,state=null,reply=accepted();
 const schedule=over.batch?core.telegramSchedule():core;
 const transport=tg.createTransport({token,binding,ownerId:owner,dailyBudget:over.dailyBudget??600,monthlyBudget:18600},{
  now:()=>now,approved:()=>approved,assertLocked:store.isLocked,readState:()=>state&&copy(state),writeState:s=>{state=copy(s);},
  sleep:ms=>{now+=ms;},request:(method,payload)=>{calls.push({method,payload:copy(payload),at:now,budget:state.daily});if(reply instanceof Error)throw reply;return copy(reply);}
 },schedule);
 const service=legacy.withProfile(tg.profile,schedule);
 service.saveSettings(store,owner,0,settings);
 const deps={now:()=>now,ready:transport.ready,loadVerifiedPlan:()=>plan,isPlanCurrent:()=>true,loadTopic:(_o,id)=>topics.get(id),isTopicEligible:(_o,id)=>topics.has(id),sendSelf:transport.sendSelf,scheduleAllowed:schedule.isOperatingSchedule};
 return {store,calls,transport,service,deps,setNow:v=>{now=v;},setApproved:v=>{approved=v;},setReply:v=>{reply=v;},state:()=>state,run:()=>service.runTick(store,owner,deps)};
}
test('original Kakao remains default 200-character profile',()=>{
 const prepared=core.prepareTopic(topics.get('T0001'),settings);
 assert.ok(prepared.parts.length>1);assert.ok(prepared.parts.every(p=>p.message.length<=200));
 assert.equal(core.classifyKakaoOutcome(200,{result_code:0}),'confirmed');
 assert.equal(core.classifyKakaoOutcome(200,{ok:true,result:{message_id:1}}),'unknown');
});
test('Telegram 4096 UTF-16 limit, exact body recovery, valid surrogates and headings',()=>{
 const topic={...topics.get('T0001'),concept:'한글🚀\n<>&'.repeat(2000)};
 const p=tg.prepareTopic(topic,settings);
 assert.ok(p.parts.length>1);assert.equal(p.parts.map(x=>x.text).join(''),core.buildBody(topic,settings.fields));
 assert.ok(p.parts.every(x=>x.message.length<=4096&&!/[\uD800-\uDBFF]$/.test(x.text)&&!/^[\uDC00-\uDFFF]/.test(x.text)));
 assert.equal(p.parts[0].part,1);assert.equal(p.parts.at(-1).total,p.parts.length);
 assert.equal(tg.prepareTopic(topics.get('T0001'),settings).parts.length,1);
});
test('display list rules match current main view; authored content and notation remain intact',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../study-note.html'),'utf8').replace(/\r\n/g,'\n');
 const own=fs.readFileSync(path.join(__dirname,'study-notification-telegram.js'),'utf8').replace(/\r\n/g,'\n');
 function extract(source,name){const a=source.indexOf('function '+name+'('),b=source.indexOf('\n}',a);assert(a>=0&&b>a);return source.slice(a,b+2);}
 for(const n of ['splitStudyItemsForDisplay','splitSimpleKoreanFeatureNamesForDisplay'])assert.equal(extract(own,n),extract(html,n));
 const original={...topics.get('T0001'),domain:'AI',domainName:'인공지능',concept:'원문·유지',background:'정책 수립 · 책임 관리',necessity:'위험 분석 · 투명성 확보',features:'책임성 강화 · 기술 검증',technicalComponents:'절차요소: Input/Label(입력/라벨)(Training Sample(학습 샘플)과 정답 Class(클래스)를 입력) · Prediction(예측)(Current Weight(현재 가중치)로 Perceptron Output(퍼셉트론 출력)을 계산) · Weight/Bias Update(가중치/편향 갱신)(Error×Input에 비례해 Parameter(매개변수)를 보정)',keywords:'학습률 · 결정 경계 · 활성화 함수',mnemonic:'원문 · 유지',relatedTopics:'원문 · 유지'};
 const before=copy(original),s={...settings,fields:core.FIELDS.map(f=>f[0])},p=tg.prepareTopic(original,s);
 assert.deepEqual(original,before);
 assert.equal(p.parts[0].header,'[T0001 1/1] · AI (인공지능) · 대분류: 미등록\n');
 assert(p.body.includes('[등장배경]\n가. 정책 수립\n나. 책임 관리'));
 assert(p.body.includes('[필요성]\n가. 위험 분석\n나. 투명성 확보'));
 assert(p.body.includes('[특징]\n가. 책임성 강화\n나. 기술 검증'));
 assert(p.body.includes('절차요소:\n가. Input/Label(입력/라벨)(Training Sample(학습 샘플)과 정답 Class(클래스)를 입력)\n나. Prediction(예측)(Current Weight(현재 가중치)로 Perceptron Output(퍼셉트론 출력)을 계산)\n다. Weight/Bias Update(가중치/편향 갱신)(Error×Input에 비례해 Parameter(매개변수)를 보정)'));
 assert(p.body.includes('[키워드]\n가. 학습률\n나. 결정 경계\n다. 활성화 함수'));
 assert(p.body.includes('[개념]\n원문·유지'));assert(p.body.includes('[암기법]\n원문 · 유지'));assert(p.body.includes('[관련토픽]\n원문 · 유지'));
 assert.equal(core.buildBody(original,s.fields),core.buildBody(before,s.fields));
 for(const source of ['가. 기존 목록\n나. 기존 항목 · 내부 기호','1. 기존 항목 · 그대로\n2. 두번째 항목','① 기존 항목 · 그대로\n② 두번째 항목','- 기존 항목 · 그대로\n- 두번째 항목','책임·권한·통제','SQL(Structured Query Language, 구조화질의언어)','수식: x = a · b','x · y','정의(불완전 · 괄호','개념, 기술, 방법']){
  const v={...original,technicalComponents:source};
  assert(tg.prepareTopic(v,{...settings,fields:['technicalComponents']}).body.endsWith('\n'+source),source);
 }
 const nested={...original,technicalComponents:'정의(책임 · 권한 및 통제) · 계산(x = a · b)'};
 assert(tg.prepareTopic(nested,{...settings,fields:['technicalComponents']}).body.endsWith('가. 정의(책임 · 권한 및 통제)\n나. 계산(x = a · b)'));
 const keywords='책임성, 공정성, 투명성\n\n가. AI Governance(인공지능 거버넌스): 조직의 AI 정책·책임·위험·감사\n나. AIMS(인공지능 관리체계)';
 assert(tg.prepareTopic({...original,keywords},{...settings,fields:['keywords']}).body.endsWith(keywords));
});
test('domain code/name and every multipart header are bounded without body loss',()=>{
 for(const [domain,domainName,want] of [['AI','인공지능','AI (인공지능)'],['AI','','AI'],['','인공지능','인공지능'],['','','도메인 미등록'],['AI','AI','AI']]){
  const topic={...topics.get('T0001'),domain,domainName,concept:'가🚀'.repeat(4000)};
  const p=tg.prepareTopic(topic,settings);
  assert(p.parts.length>1);
  assert.equal(p.parts.map(x=>x.text).join(''),core.buildBody(topic,settings.fields));
  p.parts.forEach((x,i)=>{assert.equal(x.header,'[T0001 '+(i+1)+'/'+p.parts.length+'] · '+want+' · 대분류: 미등록\n');assert(x.message.length<=4096);});
 }
 const long={...topics.get('T0001'),domain:'AI',domainName:'원문도메인'.repeat(1000)};
 const p=tg.prepareTopic(long,settings);
 assert(p.body.startsWith('도메인: AI ('+long.domainName+')\n'));
 assert(p.parts.every(x=>x.header.includes('본문 참조')&&x.message.length<=4096));
 assert.equal(p.parts.map(x=>x.text).join(''),p.body);
});
test('category metadata on every part, fallback and complete original body',()=>{
 for(const [categoryCode,categoryName,want] of [['CA-02','파이프라인·명령어병렬성','CA-02 (파이프라인·명령어병렬성)'],['CA-02','','CA-02'],['','파이프라인·명령어병렬성','파이프라인·명령어병렬성'],['','','미등록'],['CA-02','CA-02','CA-02']]){
  const topic={...topics.get('T0001'),domain:'CA',domainName:'컴퓨터구조',categoryCode,categoryName,concept:'학습🚀'.repeat(2200)};
  const original=copy(topic),p=tg.prepareTopic(topic,settings);
  assert.deepEqual(topic,original);
  assert(p.parts.length>1);
  assert.equal(p.parts.map(x=>x.text).join(''),core.buildBody(topic,settings.fields));
  p.parts.forEach((x,i)=>{assert.equal(x.header,'[T0001 '+(i+1)+'/'+p.parts.length+'] · CA (컴퓨터구조) · 대분류: '+want+'\n');assert(x.message.length<=4096);});
 }
 for(const name of ['긴분류'.repeat(1000),'분류1\n분류2']){
  const topic={...topics.get('T0001'),domain:'CA',domainName:'컴퓨터구조',categoryCode:'CA-02',categoryName:name};
  const p=tg.prepareTopic(topic,settings);
  assert.equal(p.body,'대분류: CA-02 ('+name+')\n'+core.buildBody(topic,settings.fields));
  assert(p.parts.every(x=>x.header.includes('대분류: 본문 참조')&&x.message.length<=4096));
  assert.equal(p.parts.map(x=>x.text).join(''),p.body);
 }
});

test('reader carries exact source domain and category without extra source reads; automatic and preview use same formatter',()=>{
 const reader=require('../study-notification-plan-reader.js');
 const schema='통합ID,구분,도메인,도메인명,대분류,대분류코드,코드,중요도,통합토픽,개념,키워드,암기법,관련토픽,상태,원본도메인,서브노트페이지,교재페이지,원본/연결행수,다중도메인,비고,학습대상,학습제외사유,등장배경,특징,기술요소·구성요소,필요성'.split(',');
 const row=Array(26).fill('');row[0]='T0001';row[2]='AI';row[3]='인공지능';row[4]='딥러닝·신경망';row[5]='AI-05';row[8]='Synthetic';row[20]='Y';row[24]='구성요소: 처리 기능 · 검증 기능';
 const ranges=[];
 const sh={getLastRow:()=>2,getRange:(r,c,h,w)=>{ranges.push([r,c,h,w]);return {getValues:()=>[r===1?schema.slice(0,w):row.slice(0,w)],createTextFinder:()=>({matchEntireCell(){return this},matchCase(){return this},useRegularExpression(){return this},findAll:()=>[{getRow:()=>2}]})}}};
 const old=global.SpreadsheetApp;
 try{
  global.SpreadsheetApp={openById:()=>({getName:()=> 'topic_study_data',getSheetByName:()=>sh})};
  const source=reader.createGasReader('synthetic-master-id-123456789');
  const exact=source.loadTopicExact(owner,'T0001');
  assert.equal(exact.domain,'AI');assert.equal(exact.domainName,'인공지능');assert.equal(exact.categoryName,'딥러닝·신경망');assert.equal(exact.categoryCode,'AI-05');
  assert.deepEqual(ranges,[[1,1,1,26],[2,1,1,1],[2,1,1,26]]);
  assert.deepEqual(source.loadTopic(owner,'T0001'),exact);
  const f=fixture();const x=f.service.readSettings(f.store,owner);
  const settings2={...settings,fields:['technicalComponents']};
  assert(f.service.saveSettings(f.store,owner,x.version,settings2).ok);
  f.deps.loadTopic=(_o,id)=>({...exact,topicId:id});
  const preview=tg.prepareTopic(exact,settings2);
  assert.equal(preview.parts[0].header,'[T0001 1/1] · AI (인공지능) · 대분류: AI-05 (딥러닝·신경망)\n');
  assert.equal(f.run().confirmedParts,2);
  assert.equal(f.calls[0].payload.text,preview.parts[0].message);
  assert.equal(core.prepareTopic(exact,settings2).body,core.buildBody(exact,settings2.fields));
 }finally{if(old===undefined)delete global.SpreadsheetApp;else global.SpreadsheetApp=old;}
});

test('strict Telegram response classifications',()=>{
 assert.equal(tg.classifyOutcome(200,{ok:true,result:{message_id:1}}),'confirmed');
 for(const n of [400,401,403,404,429])assert.equal(tg.classifyOutcome(n,{ok:false,error_code:n}),'rejected');
 for(const [n,b] of [[0,null],[500,{ok:false,error_code:500}],[200,{ok:true}],[200,{result_code:0}],[403,{ok:true}],[200,{ok:true,result:{message_id:0}}]])assert.equal(tg.classifyOutcome(n,b),'unknown');
});
test('token and bot identity exact, private destination required',()=>{
 assert.equal(tg.verifiedBot(token,{ok:true,result:{is_bot:true,id:12345678}}),'12345678');
 assert.throws(()=>tg.verifiedBot(token,{ok:true,result:{is_bot:true,id:12}}));
 assert.equal(tg.validateBinding(binding,token),true);
 assert.equal(tg.validateBinding({...binding,chatId:'42'},token),false);
 assert.equal(tg.validateBinding(binding,'bad-token'),false);
});
test('pairing exact fresh challenge, unique private user, no first-chat auto-binding',()=>{
 const c={code:'b'.repeat(32),createdAt:start},m={from:{id:987654321,is_bot:false},chat:{id:987654321,type:'private'},date:start/1000,text:'/start '+c.code};
 const body=rows=>({ok:true,result:rows.map(message=>({message}))});
 assert.deepEqual(tg.pairingCandidate(body([m,m]),c,start+1000),{chatId:binding.chatId,userId:binding.userId});
 for(const x of [{...m,text:'/start'},{...m,date:start/1000-1},{...m,chat:{...m.chat,type:'group'}},{...m,from:{...m.from,is_bot:true}},{...m,from:{...m.from,id:12}}])assert.throws(()=>tg.pairingCandidate(body([x]),c,start+1000));
 assert.throws(()=>tg.pairingCandidate(body([m,{...m,from:{...m.from,id:12},chat:{...m.chat,id:12}}]),c,start+1000));
 assert.throws(()=>tg.pairingCandidate(body([m]),c,start+600001));
});
test('message destination and fixed topic URL, no paid broadcast, no parse mode',()=>{
 const p=tg.makePayload(binding,'<>& original','T0001');
 assert.equal(p.chat_id,binding.chatId);assert.equal(p.text,'<>& original');assert.equal(p.allow_paid_broadcast,false);
 assert.equal(p.reply_markup.inline_keyboard[0][0].url,tg.LINK+'?topicId=T0001');assert.equal(p.parse_mode,undefined);
 assert.throws(()=>tg.makePayload(binding,'x','https://evil.invalid'));
});
test('scheduler sends two topics, accounts before request, no same-slot duplicate',()=>{
 const f=fixture();const r=f.run();assert.equal(r.confirmedParts,2);assert.equal(f.calls.length,2);
 assert.ok(f.calls[1].at-f.calls[0].at>=1200);assert.deepEqual(f.calls.map(c=>c.budget),[1,2]);
 assert.equal(f.run().reason,'rate-held');f.setNow(start+300000);assert.equal(f.run().confirmedParts,1);
 assert.equal(f.service.status(f.store,owner,date).confirmed,3);f.setNow(start+600000);assert.equal(f.run().reason,'nothing-to-send');assert.equal(f.calls.length,3);
});
// Reproduce the observed 15:44:45 trigger, reservation and guard crossing 15:45.
function delayAfterSendingMarker(f,when){
 const exclusive=f.store.exclusive.bind(f.store);let delayed=false;
 f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
  tx.commit(changes);
  if(!delayed&&changes.some(c=>c.value.state==='sending')){delayed=true;f.setNow(when);}
 }}));
}
test('late Telegram slot completes within the existing runtime deadline; old behavior reproduces pending',()=>{
 const t=Date.parse(date+'T15:44:47.834+09:00');
 const old=fixture();old.setNow(t);old.deps.executionDeadline=t+30000;delayAfterSendingMarker(old,t+14000);
 const strict=legacy.withProfile({...tg.profile,completeClaimWithinRuntime:false});
 const blocked=strict.runTick(old.store,owner,old.deps);
 assert.equal(blocked.reserved,1);assert.equal(blocked.attempted,0);assert.equal(old.calls.length,0);
 assert.equal(strict.status(old.store,owner,date).pending,1);
 const f=fixture();f.setNow(t);f.deps.executionDeadline=t+30000;delayAfterSendingMarker(f,t+14000);
 const sent=f.run();assert.equal(sent.reserved,2);assert.equal(sent.attempted,2);assert.equal(sent.confirmedParts,2);
 assert.equal(f.calls.length,2);assert.ok(f.calls[0].at>Date.parse(date+'T15:45:00+09:00'));
 assert.equal(f.run().reason,'rate-held');
 f.setNow(t+300000);f.deps.executionDeadline=t+330000;
 assert.equal(f.run().confirmedParts,1);assert.equal(f.calls.length,3);
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
 // The already-persisted pending job produced by the old version is resumable.
 old.setNow(t+300000);old.deps.executionDeadline=t+330000;
 const resumed=old.run();assert.equal(resumed.confirmedParts,3);assert.equal(resumed.reserved,2);
 assert.equal(old.calls.length,3);assert.equal(new Set(old.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});
test('late plan verification does not waste a Telegram slot if runtime and day still valid',()=>{
 const f=fixture(),t=Date.parse(date+'T15:44:59+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;
 const load=f.deps.loadVerifiedPlan;f.deps.loadVerifiedPlan=(...a)=>{f.setNow(t+3000);return load(...a);};
 assert.equal(f.run().confirmedParts,2);assert.equal(f.calls.length,2);
});
test('cross-slot completion never bypasses 18:00 or the runtime deadline',()=>{
 for(const [time,delay,reason] of [['17:59:50',11000,'outside-window'],['15:44:47',31000,'runtime-deadline']]){
  const f=fixture(),t=Date.parse(date+'T'+time+'+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;delayAfterSendingMarker(f,t+delay);
  const r=f.run();assert.equal(r.reserved,1);assert.equal(r.attempted,0);assert.equal(r.deferredReason,reason);assert.equal(f.calls.length,0);
  assert.equal(f.service.status(f.store,owner,date).pending,1);
 }
});
test('approval or plan revocation still stops a claimed Telegram message before network I/O',()=>{
 for(const reason of ['not-ready','plan-changed']){
  const f=fixture(),t=Date.parse(date+'T15:44:47+09:00');f.setNow(t);f.deps.executionDeadline=t+30000;
  const exclusive=f.store.exclusive.bind(f.store);let changed=false;
  f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
   tx.commit(changes);
   if(!changed&&changes.some(c=>c.value.state==='sending')){changed=true;if(reason==='not-ready')f.setApproved(false);else f.deps.isPlanCurrent=()=>false;}
  }}));
  const r=f.run();assert.equal(r.reserved,1);assert.equal(r.attempted,0);assert.equal(r.deferredReason,reason);assert.equal(f.calls.length,0);
 }
});

test('disabled gate and end window prevent network',()=>{
 const f=fixture();f.setApproved(false);assert.equal(f.run().reason,'not-ready');assert.equal(f.calls.length,0);
 f.setApproved(true);f.setNow(Date.parse(date+'T18:00:00+09:00'));assert.equal(f.run().reason,'outside-window');assert.equal(f.calls.length,0);
});
test('durable unknown outcome held, never blindly retried',()=>{
 const f=fixture();f.setReply(new Error('synthetic uncertain'));f.run();assert.equal(f.calls.length,1);assert.equal(f.service.status(f.store,owner,date).unknown,1);
 f.setReply(accepted());f.setNow(start+300000);f.run();
 const urls=f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url);
 assert.equal(urls.filter(x=>x.endsWith('T0001')).length,1);assert.equal(f.service.status(f.store,owner,date).unknown,1);
});
test('mismatched provider chat is unknown, no false success',()=>{
 const f=fixture();f.setReply(accepted(1,12));f.run();assert.equal(f.service.status(f.store,owner,date).unknown,1);assert.equal(f.service.status(f.store,owner,date).confirmed,0);
});
test('429 hold and 403 fail closed',()=>{
 const f=fixture();f.setReply(rejected(429));f.run();assert.equal(f.calls.length,1);assert.equal(f.service.status(f.store,owner,date).rejected,1);assert.ok(f.state().cooldownUntil>=start+120000);
 f.store.exclusive(()=>assert.equal(f.transport.ready(owner),false));
 const g=fixture();g.setReply(rejected(403));g.run();assert.equal(g.state().blocked,true);g.setNow(start+300000);assert.equal(g.run().reason,'not-ready');assert.equal(g.calls.length,1);
});
test('daily local budget and durable debit protect free usage',()=>{
 const f=fixture({dailyBudget:1});assert.equal(f.run().confirmedParts,1);assert.equal(f.calls.length,1);f.setNow(start+300000);assert.equal(f.run().reason,'not-ready');assert.equal(f.state().daily,1);
});
test('trusted lock and deadline guard enforced',()=>{
 const f=fixture();assert.throws(()=>f.transport.ready(owner));
 f.store.exclusive(()=>{assert.equal(f.transport.sendSelf(owner,'x',start,()=>true,'T0001').notAttempted,true);assert.equal(f.transport.sendSelf(owner,'x',start+10000,()=>false,'T0001').notAttempted,true);});
 assert.equal(f.calls.length,0);
});
test('final source guard cannot cross the hard window or runtime deadline before API I/O',()=>{
 for(const [startAt,endAt] of [[date+'T17:59:59+09:00',date+'T18:00:00+09:00'],[date+'T15:44:59+09:00',date+'T15:45:00+09:00']]){
  const f=fixture(),end=Date.parse(endAt);f.setNow(Date.parse(startAt));
  let checks=0;
  f.store.exclusive(()=>assert.equal(f.transport.sendSelf(owner,'synthetic',end,()=>{if(++checks===3)f.setNow(end);return true;},'T0001').notAttempted,true));
  assert.equal(checks,3);assert.equal(f.calls.length,0);
 }
});


// Stable-cadence v3 automatic-only path. All clocks, source reads and I/O are
// synthetic. The legacy Kakao and direct test-send path remain unchanged.
function v3Tick(f,at,delay=0){
 f.setNow(at+delay);f.deps.invocationStartedAt=at;f.deps.executionDeadline=at+30000;f.deps.finalNetworkGuard=true;
 return f.run();
}
test('v2 stored claim migrates without loss; slightly early next timer is accepted',()=>{
 const f=fixture(),t=Date.parse(date+'T08:04:50+09:00');
 const old=legacy.withProfile({...tg.profile,stableCadence:false,efficientAutomatic:false});
 f.setNow(t);f.deps.executionDeadline=t+30000;
 assert.equal(old.runTick(f.store,owner,f.deps).confirmedParts,2);
 const next=t+295000;
 f.setNow(next);f.deps.executionDeadline=next+30000;
 assert.equal(old.runTick(f.store,owner,f.deps).reason,'rate-held');
 assert.equal(v3Tick(f,next,5000).confirmedParts,1);
 assert.equal(f.calls.length,3);
 assert.equal(v3Tick(f,next+10000).reason,'rate-held');
});
test('v3 journal receipt and slot remain readable by v2; no replay after rollback',()=>{
 const f=fixture(),t=start+285000;
 assert.equal(v3Tick(f,t,4000).confirmedParts,2);
 const old=legacy.withProfile({...tg.profile,stableCadence:false,efficientAutomatic:false});
 f.setNow(t+30000);f.deps.executionDeadline=t+60000;
 assert.equal(old.runTick(f.store,owner,f.deps).reason,'rate-held');
 f.setNow(t+300000);f.deps.executionDeadline=t+330000;
 assert.equal(old.runTick(f.store,owner,f.deps).confirmedParts,1);
 assert.equal(f.calls.length,3);
 assert.equal(v3Tick(f,t+600000).reason,'nothing-to-send');
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});

test('stable slot uses invocation start, and blocks adjacent-boundary bursts across plans',()=>{
 const f=fixture(),t=Date.parse(date+'T08:04:45+09:00');
 assert.equal(v3Tick(f,t,18000).confirmedParts,2);
 const slot=[...f.store.state].find(([k])=>k.startsWith('slot|'))[1];
 assert.equal(JSON.parse(slot.claimedKey)[3],480);assert.equal(slot.claimedAt,t);
 const s=f.service.readSettings(f.store,owner);
 assert.equal(f.service.saveSettings(f.store,owner,s.version,{...s.settings,planId:'synthetic-other'}).ok,true);
 assert.equal(v3Tick(f,t+24000).reason,'rate-held');
 assert.equal(f.calls.length,2);
 assert.equal(f.service.saveSettings(f.store,owner,s.version+1,s.settings).ok,true);
 assert.equal(v3Tick(f,t+295000,7000).confirmedParts,1);
});
test('optimized automatic preserves fresh final source checks, deadline, private binding and receipt',()=>{
 for(const reason of ['plan-changed','topic-ineligible','not-ready','runtime-deadline','outside-window']){
  const f=fixture(),t=Date.parse(date+(reason==='outside-window'?'T17:59:50+09:00':'T08:04:45+09:00'));
  let changed=false;
  const exclusive=f.store.exclusive.bind(f.store);
  f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
   tx.commit(changes);
   if(!changed&&changes.some(c=>c.value.state==='sending')){
    changed=true;
    if(reason==='plan-changed')f.deps.isPlanCurrent=()=>false;
    if(reason==='topic-ineligible')f.deps.isTopicEligible=()=>false;
    if(reason==='not-ready')f.setApproved(false);
    if(reason==='runtime-deadline')f.setNow(t+31000);
    if(reason==='outside-window')f.setNow(t+11000);
   }
  }}));
  const r=v3Tick(f,t);assert.equal(r.reserved,1,reason);assert.equal(r.attempted,0,reason);assert.equal(f.calls.length,0,reason);
  assert.equal(r.deferredReason,reason);
  assert.equal(f.service.status(f.store,owner,date).pending,1);
 }
 const f=fixture();let planChecks=0,eligibilityChecks=0;
 f.deps.isPlanCurrent=()=>{planChecks++;return true;};
 f.deps.isTopicEligible=()=>{eligibilityChecks++;return true;};
 assert.equal(v3Tick(f,start+10000).confirmedParts,2);
 assert.equal(planChecks,5);assert.equal(eligibilityChecks,2);
 assert.equal(f.service.status(f.store,owner,date).confirmed,2);
});
test('optimized journal failure after attempted send stays uncertain, never replays blindly',()=>{
 const f=fixture(),t=start+10000,exclusive=f.store.exclusive.bind(f.store);
 let fail=true;
 f.store.exclusive=fn=>exclusive(tx=>fn({...tx,commit(changes){
  if(fail&&changes.some(c=>c.value.state==='confirmed')){fail=false;throw Error('synthetic receipt storage failure');}
  tx.commit(changes);
 }}));
 assert.throws(()=>v3Tick(f,t),/receipt storage failure/);assert.equal(f.calls.length,1);
 assert.equal(f.service.status(f.store,owner,date).unknown,1);
 assert.equal(v3Tick(f,t+300000).confirmedParts,2);
 assert.equal(f.calls.length,3);assert.equal(f.service.status(f.store,owner,date).unknown,1);
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,3);
});
test('204-topic day with timer jitter and simulated slow source/storage completes without duplicates',()=>{
 const f=fixture(),ids=Array.from({length:204},(_,i)=>'T'+String(i+1).padStart(4,'0'));
 const p={...plan,days:[{date,round:1,ids}]},t0=start+285000;
 const delay=ms=>f.setNow(f.deps.now()+ms);
 f.deps.loadVerifiedPlan=()=>{delay(2400);return p;};
 f.deps.isPlanCurrent=()=>{delay(550);return true;};
 f.deps.loadTopic=(_o,id)=>{delay(950);return {...topics.get('T0001'),topicId:id,topicName:'Synthetic '+id};};
 f.deps.isTopicEligible=(_o,id)=>{delay(850);return ids.includes(id);};
 const send=f.deps.sendSelf;f.deps.sendSelf=(...a)=>{delay(300);const out=send(...a);delay(900);return out;};
 const ex=f.store.exclusive.bind(f.store);f.store.exclusive=fn=>ex(tx=>fn({...tx,commit(changes){delay(800);tx.commit(changes);}}));
 let maxMs=0,totalMs=0;
 for(let i=0;i<102;i++){
  const at=t0+i*300000+[0,-4000,6000,-2000,3000][i%5],r=v3Tick(f,at,3000+(i%3)*1800);
  assert.equal(r.confirmedParts,2,'slot '+i+' '+JSON.stringify(r));
  assert.equal(r.reserved,2);assert.equal(r.held,0);
  const elapsed=f.deps.now()-at;maxMs=Math.max(maxMs,elapsed);totalMs+=elapsed;assert(elapsed<30000);
 }
 assert.equal(f.calls.length,204);assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,204);
 assert.equal(f.service.status(f.store,owner,date).confirmed,204);
 assert.equal(v3Tick(f,t0+102*300000).reason,'nothing-to-send');
 console.log('SYNTHETIC_204_DAY maxMs='+maxMs+' meanMs='+Math.round(totalMs/102));
});

// Batch-specific acceptance, without network or production data.
function batchTick(f,at,delay=0){f.setNow(at+delay);f.deps.invocationStartedAt=at;f.deps.executionDeadline=at+150000;f.deps.finalNetworkGuard=true;return f.run();}
test('batch policy isolated and old settings adapted without journal rewrite',()=>{
 const b=core.telegramSchedule();assert.equal(core.END,1080);assert.equal(b.END,1200);
 assert.equal(core.DEFAULTS.intervalMinutes,5);assert.equal(b.DEFAULTS.intervalMinutes,30);
 assert.equal(b.DEFAULTS.maxTopicsPerSlot,12);assert.equal(b.operatingSettings(settings).maxTopicsPerSlot,12);
 const f=fixture({batch:true});assert.equal(f.service.readSettings(f.store,owner).settings.intervalMinutes,5);
 assert.equal(batchTick(f,start).confirmedParts,3);assert.equal(f.service.readSettings(f.store,owner).settings.intervalMinutes,5);
 assert.equal(batchTick(f,start+300000).reason,'rate-held');
 assert.equal(batchTick(f,start+1800000).reason,'nothing-to-send');
});
test('batch migration preserves legacy slot and delivered topic at non-30-minute slot',()=>{
 const f=fixture({batch:true}),old=legacy.withProfile(tg.profile);
 const t=start+17*60000;f.setNow(t);f.deps.executionDeadline=t+30000;
 assert.equal(old.runTick(f.store,owner,{...f.deps,scheduleAllowed:core.isOperatingSchedule}).confirmedParts,2);
 const legacySlot=[...f.store.state].find(([k])=>k.startsWith('slot|'));
 assert.equal(batchTick(f,t+60000).reason,'rate-held');
 assert.equal(batchTick(f,start+1800000).confirmedParts,1);
 assert.deepEqual(f.store.state.get(legacySlot[0]),legacySlot[1]);
 assert.equal(old.status(f.store,owner,date).confirmed,3);assert.equal(f.calls.length,3);
});
test('batch 20:00 cutoff and deadline after slow initial reads',()=>{
 const f=fixture({batch:true}),t=Date.parse(date+'T19:30:00+09:00');
 assert.equal(batchTick(f,t,79000).confirmedParts,3);
 const g=fixture({batch:true}),last=Date.parse(date+'T19:59:59+09:00');
 g.deps.isTopicEligible=()=>{g.setNow(last+1500);return true;};
 const r=batchTick(g,last);assert.equal(r.attempted,0);assert.equal(g.calls.length,0);
 assert.equal(batchTick(g,last+1500).reason,'outside-window');
});
test('only explicit 429 may safely retry; uncertain and permanent rejection held',()=>{
 const f=fixture({batch:true});f.setReply(rejected(429));const r=batchTick(f,start);
 assert.equal(r.attempted,1);assert.equal(r.deferredReason,'telegram-rate-limited');assert.equal(f.service.status(f.store,owner,date).pending,3);
 f.setReply(accepted());assert.equal(batchTick(f,start+1800000).confirmedParts,3);
 assert.equal(f.calls.length,4);assert.equal(f.service.status(f.store,owner,date).confirmed,3);
 const g=fixture({batch:true});g.setReply(rejected(429));
 for(let i=0;i<3;i++)batchTick(g,start+i*1800000);
 assert.equal(g.service.status(g.store,owner,date).rejected,1);
 g.setReply(accepted());assert.equal(batchTick(g,start+3*1800000).confirmedParts,2);
 const h=fixture({batch:true});h.setReply(new Error('timeout'));batchTick(h,start);
 h.setReply(accepted());assert.equal(batchTick(h,start+1800000).confirmedParts,2);
 assert.equal(h.service.status(h.store,owner,date).unknown,1);assert.equal(h.calls.length,3);
});
test('204 topics with 30-minute slots, 12-topic cap and batched source/journal commits',()=>{
 const f=fixture({batch:true}),ids=Array.from({length:204},(_,i)=>'T'+String(i+1).padStart(4,'0'));
 const p={...plan,days:[{date,round:1,ids}]};const delay=ms=>f.setNow(f.deps.now()+ms);
 let batches=0,checks=0;
 f.deps.loadVerifiedPlan=()=>{delay(8000);return p;};
 f.deps.isPlanCurrent=()=>{delay(900);return true;};
 f.deps.loadTopics=(_o,ids)=>{batches++;delay(5000);return new Map(ids.map(id=>[id,{...topics.get('T0001'),topicId:id,topicName:'Synthetic '+id}]));};
 f.deps.isTopicEligible=(_o,id)=>{checks++;delay(1100);return ids.includes(id);};
 const send=f.deps.sendSelf;f.deps.sendSelf=(...a)=>{delay(400);const r=send(...a);delay(1800);return r;};
 const ex=f.store.exclusive.bind(f.store);f.store.exclusive=fn=>ex(tx=>fn({...tx,commit(changes){delay(1100);tx.commit(changes);}}));
 let maxMs=0,totalMs=0;
 for(let i=0;i<17;i++){const at=start+i*1800000+10000;const r=batchTick(f,at,10000);
  assert.equal(r.confirmedParts,12,'slot '+i+' '+JSON.stringify(r));assert.equal(r.reserved,12);
  const elapsed=f.deps.now()-at;maxMs=Math.max(maxMs,elapsed);totalMs+=elapsed;assert(elapsed<150000);
 }
 assert.equal(batches,17);assert.equal(checks,204);assert.equal(f.calls.length,204);
 assert.equal(new Set(f.calls.map(c=>c.payload.reply_markup.inline_keyboard[0][0].url)).size,204);
 assert.equal(f.service.status(f.store,owner,date).confirmed,204);
 console.log('SYNTHETIC_BATCH_204 maxMs='+maxMs+' totalMs='+totalMs);
});
test('batch continuation and new reservations share the 12-topic cap',()=>{
 const f=fixture({batch:true}),ids=Array.from({length:30},(_,i)=>'T'+String(i+1).padStart(4,'0'));
 f.deps.loadVerifiedPlan=()=>({...plan,days:[{date,round:1,ids}]});
 f.deps.loadTopics=(_o,ids)=>new Map(ids.map(id=>[id,{...topics.get('T0001'),topicId:id,topicName:id}]));
 f.deps.isTopicEligible=(_o,id)=>ids.includes(id);f.setReply(new Error('uncertain'));
 assert.equal(batchTick(f,start).attempted,1);assert.equal(f.service.status(f.store,owner,date).pending,11);
 f.setReply(accepted());const r=batchTick(f,start+1800000);
 assert.equal(r.confirmedParts,12);assert.equal(r.reserved,1);assert.equal(f.service.status(f.store,owner,date).confirmed,12);
 assert.equal(f.service.status(f.store,owner,date).unknown,1);
});
test('separate service histories and default profile',()=>{
 const f=fixture();f.run();const kakao=memory();legacy.saveSettings(kakao,owner,0,settings);
 assert.equal(legacy.status(kakao,owner,date).reserved,0);assert.equal(f.service.status(f.store,owner,date).confirmed,2);
});
test('GAS build deterministic and inert on load; signed HTTP routes and no auto trigger installation',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'telegram-candidate-test-'));
 try{
  const a=path.join(temp,'a'),b=path.join(temp,'b');
  assert.equal(build(a).sha256,build(b).sha256);
  const code=fs.readFileSync(path.join(a,'Code.gs'),'utf8'),calls=[];
  const deny=new Proxy({}, {get(_o,k){calls.push(k);throw Error('unexpected API on load');}});
  const context=vm.createContext({PropertiesService:deny,SpreadsheetApp:deny,ScriptApp:deny,UrlFetchApp:deny,LockService:deny,Utilities:deny,console:{log(){}}});
  vm.runInContext(code,context);assert.equal(calls.length,0);
  assert.equal(typeof context.doGet,'function');assert.equal(typeof context.doPost,'function');assert.equal(typeof context.telegramScheduledTick,'function');
  assert.equal(typeof context.telegramBeginPairing,'function');assert.equal(typeof context.telegramPauseSchedule,'function');
  assert.equal(JSON.parse(fs.readFileSync(path.join(a,'appsscript.json'),'utf8')).timeZone,'Asia/Seoul');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a,'appsscript.json'),'utf8')).webapp,{executeAs:'USER_DEPLOYING',access:'ANYONE_ANONYMOUS'});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('GAS journal identity prevents sharing Kakao or MASTER workbook',()=>{
 const header=['transactionId','index','count','key','payloadJson','sha256'];let name='PeExamStudyNotificationPrivate';
 const sheet={getLastColumn:()=>6,getLastRow:()=>1,getRange:()=>({getValues:()=>[header]})};
 const context=vm.createContext({SpreadsheetApp:{openById:()=>({getName:()=>name,getSheets:()=>[sheet],getSheetByName:()=>sheet})},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../study-notification-gas-store.gs'),'utf8'),context);
 const adapter=context.StudyNotificationGasStore.createTelegram('syntheticPrivateId00000000');
 assert.throws(()=>adapter.exclusive(()=>{}));name='topic_study_data';assert.throws(()=>adapter.exclusive(()=>{}));name='PeExamTelegramNotificationPrivate';
 assert.equal(adapter.exclusive(tx=>tx.list('').length),0);
});
test('GAS pairing stores private binding, logs no token, refuses replay and token change',()=>{
 const props=new Map([['PE_TELEGRAM_BOT_TOKEN',token],...['RELEASE_APPROVED','SCHEDULER_APPROVED','TEST_APPROVED'].map(k=>['PE_TELEGRAM_'+k,'NO'])]);
 const p={getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)};
 const requests=[];
 class Clock extends Date{static now(){return start;}}
 const context=vm.createContext({Date:Clock,StudyNotificationTelegram:tg,Utilities:{DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'},computeDigest:(_a,s)=>[...crypto.createHash('sha256').update(s).digest()],getUuid:()=> '12345678-1234-1234-1234-123456789abc',sleep(){}},
  UrlFetchApp:{fetch(url,opts){const method=url.split('/').at(-1);requests.push(method);assert.equal(opts.followRedirects,false);
   const body=method==='getMe'?{ok:true,result:{id:12345678,is_bot:true}}:{ok:true,result:[{message:{chat:{id:987654321,type:'private'},from:{id:987654321,is_bot:false},date:start/1000,text:'/start '+p.getProperty('PE_TELEGRAM_PAIRING_CODE')}}]};
   return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(body)};
  }}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'study-notification-telegram-gas.gs'),'utf8'),context);
 const gas=context.StudyNotificationTelegramGas;
 assert.equal(gas.beginPairing(p).ok,true);assert.equal(gas.finishPairing(p).connected,true);assert.equal(gas.connected(p),true);
 assert.deepEqual(requests,['getMe','getUpdates']);assert.equal(p.getProperty('PE_TELEGRAM_PAIRING_CODE'),null);
 assert.throws(()=>gas.finishPairing(p));p.setProperty('PE_TELEGRAM_BOT_TOKEN',token+'Y');assert.equal(gas.connected(p),false);
});
console.log('TELEGRAM_TEST_GROUPS='+passed);
