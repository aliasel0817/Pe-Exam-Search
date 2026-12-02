'use strict';
// Full isolated signed bridge -> Kakao/Telegram GAS dispatch -> private journals.
// ALL Google services, provider calls and clock are synthetic; no real I/O.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const base=require('../build-notification-gas.cjs'),tgBuild=require('./build-telegram-gas.cjs'),relay=require('../study-notification-relay.js'),core=require('../study-notification-core.js');
const client=require('../study-notification-client.js'),copy=x=>JSON.parse(JSON.stringify(x)),sha=s=>crypto.createHash('sha256').update(s).digest('hex'),mac=(s,k)=>crypto.createHmac('sha256',k).update(s).digest('hex');
const date='2026-12-02',start=Date.parse(date+'T00:00:00+09:00'),owner='synthetic-owner',master='synthetic-master-000000000000',kid='synthetic-kakao-store-00000000',tid='synthetic-telegram-store-00000',kscript='synthetic-kakao-script-0000000',tscript='synthetic-telegram-script-0000';
const ksecret='a'.repeat(64),tsecret='b'.repeat(64),token='12345678:'+'X'.repeat(40),planId='synthetic-plan',planName='제141회 정보관리 기술사 - 3회독 스케쥴링';
let now=start+7*3600000+30*60000,groups=0,masterWrites=0,kCalls=[],tCalls=[];
class Clock extends Date{static now(){return now;}}
const headers=['transactionId','index','count','key','payloadJson','sha256'];
const ph=['planId','name','start','end','rounds','activeRevision','nextRevision','activeHash','dayCount','slotCount','groupCount','progressSeq','status','createdAt','updatedAt','schemaVersion'];
const ch=['planId','revision','chunkKey','kind','date','round','partIndex','partCount','payloadJson','chunkHash','stageId','createdAt'];
const th=['통합ID','구분','도메인','도메인명','대분류','대분류코드','코드','중요도','통합토픽','개념','키워드','암기법','관련토픽','상태','원본도메인','서브노트페이지','교재페이지','원본/연결행수','다중도메인','비고','학습대상','학습제외사유','등장배경','특징','기술요소·구성요소','필요성'];
const ids=['T0001','T0002','T0003','T0004'];
const canonical={id:planId,name:planName,start:date,end:date,rounds:3,groups:[['A','Group A']],days:[{date,round:1,entries:ids.map(id=>[id,'A'])}]};
const prow=[planId,planName,date,date,3,1,2,sha(JSON.stringify(canonical)),1,ids.length,1,0,'ACTIVE','','',1];
const chunk=(kind,dt,round,entries)=>{const payload=JSON.stringify(entries);return [planId,1,(kind==='GROUPS'?'GROUPS:':'DAY:'+dt+':')+'000',kind,dt,round,0,1,payload,sha(payload),'synthetic',''];};
const topicRows=ids.map(id=>{const row=Array(26).fill('');row[0]=id;row[8]='Synthetic '+id;row[9]='한국어🚀 <>& '.repeat(50);row[10]='키워드';row[20]=id==='T0004'?'N':'Y';return row;});
function sheet(rows,writable=false){
 let max=1000;
 return {getLastColumn:()=>rows[0]?.length||0,getLastRow:()=>rows.length,getMaxRows:()=>max,insertRowsAfter(_n,k){assert.equal(writable,true);max+=k;},
 getRange(r,c,n=1,w=1){
  return {getValues:()=>copy(rows.slice(r-1,r-1+n).map(x=>x.slice(c-1,c-1+w))),
   setValues(v){if(!writable){masterWrites++;throw Error('MASTER write forbidden');}v.forEach((x,i)=>{const row=rows[r-1+i]||[];x.forEach((y,j)=>row[c-1+j]=y);rows[r-1+i]=row;});},
   createTextFinder(q){const api={matchEntireCell:()=>api,matchCase:()=>api,useRegularExpression:()=>api,findAll:()=>rows.slice(r-1,r-1+n).map((x,i)=>x[c-1]===q?{getRow:()=>r+i}:null).filter(Boolean)};return api;}
  };
 },data:()=>copy(rows)};
}
const kRows=[headers.slice()],tRows=[headers.slice()],ks=sheet(kRows,true),ts=sheet(tRows,true),ps=sheet([ph,prow]),cs=sheet([ch,chunk('GROUPS','',null,canonical.groups),chunk('DAY',date,1,canonical.days[0].entries)]),as=sheet([th,...topicRows]);
const masterBook={getName:()=> 'topic_study_data',getSheetByName:n=>({'학습계획':ps,'학습계획일정':cs,'암기장':as}[n]||null),getSpreadsheetTimeZone:()=> 'Asia/Seoul'};
const book=(name,sh)=>({getName:()=>name,getSheets:()=>[sh],getSheetByName:n=>n==='NotificationJournal'?sh:null});
const books=new Map([[master,masterBook],[kid,book('PeExamStudyNotificationPrivate',ks)],[tid,book('PeExamTelegramNotificationPrivate',ts)]]);
const initialMaster=JSON.stringify([ps.data(),cs.data(),as.data()]);
function props(map){return {getProperty:k=>map.get(k)??null,setProperty:(k,v)=>{map.set(k,String(v));},deleteProperty:k=>{map.delete(k);}};}
const content={MimeType:{JSON:'json'},createTextOutput:text=>({text,setMimeType(){return this;}})};
function response(status,body){return {getResponseCode:()=>status,getContentText:()=>JSON.stringify(body),getHeaders:()=>({})};}
const utils={DigestAlgorithm:{SHA_256:'sha'},Charset:{UTF_8:'utf8'},computeDigest:(_a,s)=>[...Buffer.from(sha(s),'hex')],computeHmacSha256Signature:(s,k)=>[...Buffer.from(mac(s,k),'hex')],getUuid:()=>crypto.randomUUID(),newBlob:s=>({getBytes:()=>[...Buffer.from(s)]}),sleep:ms=>{now+=ms;}};
function gas(map,scriptId,fetch){
 let locked=false;
 return vm.createContext({Date:Clock,PropertiesService:{getScriptProperties:()=>props(map)},ScriptApp:{getScriptId:()=>scriptId},
  SpreadsheetApp:{openById:id=>{assert(books.has(id));return books.get(id);},flush(){}},Utilities:utils,ContentService:content,
  LockService:{getScriptLock:()=>({tryLock(){if(locked)return false;locked=true;return true;},releaseLock(){locked=false;}})},
  UrlFetchApp:{fetch},console:{log(){}}});
}
function set(m,p,v){for(const [k,x] of Object.entries(v))m.set(p+k,x);}
const kp=new Map(),tp=new Map(),mp=new Map();
set(kp,'PE_NOTIFICATION_',{PROJECT_MODE:'DEDICATED_NOTIFICATION',EXPECTED_SCRIPT_ID:kscript,MASTER_ID:master,PRIVATE_STORE_ID:kid,OWNER_ID:owner,TARGET_PLAN_ID:planId,RELAY_SECRET:ksecret,STATE_SECRET:'c'.repeat(64),
 KAKAO_CLIENT_ID:'synthetic-client',KAKAO_CLIENT_SECRET:sha('fixture-only-kakao-client'),KAKAO_APP_ID:'12345',KAKAO_REDIRECT_URI:'https://aliasel0817.github.io/Pe-Exam-Search/study-note/notification/kakao-callback.html',
 LINK_URL:'https://aliasel0817.github.io/Pe-Exam-Search/study-note/study-note.html',DAILY_BUDGET:'600',MONTHLY_BUDGET:'18600',HTTP_APPROVED:'YES',RELEASE_APPROVED:'NO',SCHEDULER_APPROVED:'NO',TEST_APPROVED:'NO'});
kp.set('PE_NOTIFICATION_PRIVATE_VAULT_'+sha(owner),JSON.stringify({schema:1,boundId:'987654321',armed:false,pending:null,token:{accessToken:'synthetic-k-access',accessUntil:now+12*3600000,refreshToken:'synthetic-k-refresh',refreshUntil:now+86400000},budget:null}));
set(tp,'PE_TELEGRAM_',{PROJECT_MODE:'DEDICATED_TELEGRAM',EXPECTED_SCRIPT_ID:tscript,MASTER_ID:master,PRIVATE_STORE_ID:tid,OWNER_ID:owner,RELAY_SECRET:tsecret,BOT_TOKEN:token,DAILY_BUDGET:'600',MONTHLY_BUDGET:'18600',
 HTTP_APPROVED:'NO',RELEASE_APPROVED:'NO',SCHEDULER_APPROVED:'NO',TEST_APPROVED:'NO',CUTOVER_APPROVED:'NO',NOT_BEFORE_DATE:date});
set(mp,'PE_NOTIFICATION_',{BRIDGE_ENABLED:'YES',OWNER_ID:owner,OWNER_GOOGLE_SUB:'synthetic-sub',RELAY_SECRET:ksecret,RELAY_URL:'https://script.google.com/macros/s/KAKAO/exec'});
set(mp,'PE_TELEGRAM_',{BRIDGE_ENABLED:'YES',OWNER_ID:owner,RELAY_SECRET:tsecret,RELAY_URL:'https://script.google.com/macros/s/TELEGRAM/exec'});
mp.set('device-A','synthetic-device-key-A');mp.set('device-B','synthetic-device-key-B');
const kg=gas(kp,kscript,(url,o)=>{
 assert.equal(url,'https://kapi.kakao.com/v2/api/talk/memo/default/send');assert.equal(o.headers.Authorization,'Bearer synthetic-k-access');
 const template=JSON.parse(new URLSearchParams(o.payload).get('template_object'));
 assert.equal(template.object_type,'text');assert.ok(template.text.length<=200);assert.ok(/\?topicId=T\d{4}$/.test(template.link.web_url));
 kCalls.push(copy(template));return response(200,{result_code:0});
});
vm.runInContext(base.combine(base.dedicated),kg);
const tg=gas(tp,tscript,(url,o)=>{
 assert.ok(url.startsWith('https://api.telegram.org/bot'+token+'/'));assert.equal(o.followRedirects,false);
 const method=url.split('/').at(-1),payload=JSON.parse(o.payload);
 tCalls.push({method,payload:copy(payload)});
 if(method==='getMe')return response(200,{ok:true,result:{id:12345678,is_bot:true}});
 if(method==='getUpdates')return response(200,{ok:true,result:[{message:{chat:{id:987654321,type:'private'},from:{id:987654321,is_bot:false},date:Math.floor(now/1000),text:'/start '+tp.get('PE_TELEGRAM_PAIRING_CODE')}}]});
 assert.equal(method,'sendMessage');assert.equal(payload.chat_id,'987654321');assert.equal(payload.allow_paid_broadcast,false);assert.ok(payload.text.length<=4096);
 return response(200,{ok:true,result:{message_id:tCalls.length,chat:{id:987654321,type:'private'}}});
});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'pe-tg-m11-test-'));
try{const out=path.join(temp,'build');tgBuild.build(out);vm.runInContext(fs.readFileSync(path.join(out,'Code.gs'),'utf8'),tg);}finally{fs.rmSync(temp,{recursive:true,force:true});}
const post=(g,r)=>JSON.parse(g.doPost({postData:{contents:JSON.stringify(r)}}).text);
let mainLock=false,bridgeCalls=0,returned=null;
const mg=vm.createContext({Date:Clock,PropertiesService:{getScriptProperties:()=>props(mp)},Utilities:utils,securityDeviceKeyPropertyName_:id=>'device-'+id,
 LockService:{getScriptLock:()=>({tryLock(){if(mainLock)return false;mainLock=true;return true;},releaseLock(){mainLock=false;}})},
 UrlFetchApp:{fetch(url,o){bridgeCalls++;if(url.startsWith('https://script.google.com/')){const g=url.includes('/TELEGRAM/')?tg:kg;returned=post(g,JSON.parse(o.payload));return {getResponseCode:()=>302,getHeaders:()=>({Location:'https://script.googleusercontent.com/macros/echo?synthetic'})};}
 assert.equal(o.method,'get');return response(200,returned);}}});
vm.runInContext(base.combine(base.bridge),mg);
function call(action,data={},device='A',sub='synthetic-sub',status='ACTIVE',nonce=crypto.randomBytes(16).toString('hex')){
 const result=mg.PN4_verifiedNotificationPost_(action,{auth:{deviceId:device,googleSub:sub,status},data},{auth:{deviceId:device,timestamp:String(now),nonce}});
 assert.equal(result.notificationVersion,1);if(result.notificationResult.reason==='notification-request-failed')throw Error('signed server failure');return copy(result.notificationResult);
}
function check(label,fn){fn();groups++;console.log('PASS '+label);}
const settings={...core.DEFAULTS,planId,enabled:false,fields:['concept','keywords']};
const sendCount=()=>tCalls.filter(x=>x.method==='sendMessage').length;
check('authenticated namespace, disabled HTTP, owner and browser nonce replay',()=>{
 assert.throws(()=>call('telegramsnapshot'));assert.throws(()=>call('telegramsnapshot',{},'A','other'));assert.throws(()=>call('telegramsnapshot',{},'A','synthetic-sub','PENDING'));
 tp.set('PE_TELEGRAM_HTTP_APPROVED','YES');
 let n='unique-replay-nonce-00001',s=call('telegramsnapshot',{},'A','synthetic-sub','ACTIVE',n);
 assert.equal(s.defaultPlanId,planId);assert.equal(s.releaseReady,false);assert.equal(s.account.connected,false);
 assert.throws(()=>call('telegramsnapshot',{},'A','synthetic-sub','ACTIVE',n));
 assert.equal(tCalls.length,0);
 const sender=relay.create({owner,now:()=>now,nonce:()=>sha(crypto.randomUUID()),mac:v=>mac(v,ksecret),consume:()=>false});
 assert.deepEqual(post(tg,sender.request('telegramsnapshot',sha('binding'),{})),{ok:false});
 mp.set('PE_TELEGRAM_RELAY_SECRET',ksecret);assert.throws(()=>call('telegramsnapshot'));mp.set('PE_TELEGRAM_RELAY_SECRET',tsecret);
});
let kakaoRowsBeforeMigration;
check('Kakao existing account/settings retained; removed manual actions not routed',()=>{
 assert.equal(mg.PN4_isNotificationPost_('notificationmanualpreview'),false);
 assert.equal(mg.PN4_isNotificationPost_('notificationmanualsend'),false);
 assert.throws(()=>call('notificationmanualpreview',{topicId:'T0001',fields:settings.fields}));
 assert.throws(()=>call('notificationmanualsend',{topicId:'T0001',confirm:true}));
 const s=call('notificationsnapshot');
 assert.equal(s.account.connected,true);assert.equal(s.settings,null);
 assert.equal(call('notificationsave',{expectedVersion:0,settings}).version,1);
 const saved=call('notificationsnapshot');assert.equal(saved.account.connected,true);assert.equal(saved.settings.enabled,false);
 kakaoRowsBeforeMigration=copy(kRows);
 assert.equal(kCalls.length,0);
});
check('Kakao migration marker independently blocks test and automatic send',()=>{
 now=start+8*3600000+60000;
 kp.set('PE_NOTIFICATION_TEST_APPROVED','YES');
 // Test was ready under the original code; migration must suppress it.
 assert.equal(call('notificationsnapshot').testReady,true);
 mp.set('PE_NOTIFICATION_AUTOMATIC_CHANNEL','TELEGRAM');
 assert.equal(call('notificationsnapshot').testReady,false);
 assert.throws(()=>call('notificationtest',{expectedVersion:1,confirm:true}));
 mp.delete('PE_NOTIFICATION_AUTOMATIC_CHANNEL');
 kp.set('PE_NOTIFICATION_AUTOMATIC_CHANNEL','TELEGRAM');
 assert.equal(call('notificationsnapshot').testReady,false);
 assert.throws(()=>call('notificationtest',{expectedVersion:1,confirm:true}));
 kp.set('PE_NOTIFICATION_RELEASE_APPROVED','YES');kp.set('PE_NOTIFICATION_SCHEDULER_APPROVED','YES');
 assert.equal(kg.notificationScheduledTick().reason,'disabled');
 assert.throws(()=>call('notificationsave',{expectedVersion:1,settings:{...settings,enabled:true}}));
 kp.set('PE_NOTIFICATION_RELEASE_APPROVED','NO');kp.set('PE_NOTIFICATION_SCHEDULER_APPROVED','NO');kp.set('PE_NOTIFICATION_TEST_APPROVED','NO');
 assert.equal(call('notificationhistory',{date,offset:0,limit:20}).total,0);
 assert.deepEqual(kRows,kakaoRowsBeforeMigration);assert.equal(kCalls.length,0);
});
check('pairing challenge same authenticated session; no token or recipient in response',()=>{
 now=start+8*3600000+60000;
 const r=call('telegrambegin');assert.equal(r.ok,true);assert.match(r.code,/^[a-f0-9]{32}$/);assert.equal(JSON.stringify(r).includes(token),false);
 assert.throws(()=>call('telegramfinish',{},'B'));assert.equal(tp.has('PE_TELEGRAM_BINDING_V1'),false);
 const p=call('telegramfinish');assert.equal(p.connected,true);assert.equal(tp.has('PE_TELEGRAM_PAIRING_CODE'),false);
 assert.equal(JSON.stringify(p).includes('987654321'),false);assert.equal(sendCount(),0);
 assert.throws(()=>call('telegramfinish'));
});
check('Telegram settings CAS, current plan preview, history and no implicit enabling',()=>{
 const r=call('telegramsave',{expectedVersion:0,settings});assert.equal(r.version,1);
 assert.equal(call('telegramsave',{expectedVersion:0,settings}).reason,'settings-conflict');
 assert.throws(()=>call('telegramsave',{expectedVersion:1,settings:{...settings,enabled:true}}));
 const s=call('telegramsnapshot');assert.equal(s.settings.enabled,false);assert.equal(s.settings.intervalMinutes,30);assert.equal(s.settings.maxTopicsPerSlot,12);assert.equal(s.stats.assigned,4);assert.equal(s.account.connected,true);
 const p=call('telegrampreview',settings);assert.equal(p.parts.length,1);assert.ok(p.parts[0].length>200);
 const h=call('telegramhistory',{scope:'unconfirmed-today',date,offset:0,limit:20});assert.equal(h.total,4);assert.equal(sendCount(),0);
});
check('separate explicit test, one attempt per day, no automatic reservations',()=>{
 tp.set('PE_TELEGRAM_TEST_APPROVED','YES');assert.equal(call('telegramsnapshot').testReady,true);
 assert.throws(()=>call('telegramtest',{expectedVersion:1,confirm:false}));
 const r=call('telegramtest',{expectedVersion:1,confirm:true});assert.equal(r.state,'confirmed');assert.equal(sendCount(),1);
 assert.throws(()=>call('telegramtest',{expectedVersion:1,confirm:true}));
 assert.equal(call('telegramsnapshot').stats.confirmed,0);tp.set('PE_TELEGRAM_TEST_APPROVED','NO');
});
check('explicit cutover + main channel arbitration, actual tick, pause and independent history',()=>{
 tp.set('PE_TELEGRAM_RELEASE_APPROVED','YES');tp.set('PE_TELEGRAM_CUTOVER_APPROVED','YES');tp.set('PE_TELEGRAM_NOT_BEFORE_DATE','2026-12-03');
 assert.throws(()=>call('telegramsave',{expectedVersion:1,settings:{...settings,enabled:true}}));
 mp.set('PE_NOTIFICATION_AUTOMATIC_CHANNEL','TELEGRAM');
 const suspended=call('notificationsnapshot');assert.equal(suspended.automaticChannel,'TELEGRAM');assert.equal(suspended.testReady,false);assert.equal(suspended.releaseReady,false);
 assert.equal(suspended.account.connected,true);assert.equal(suspended.settings.enabled,false);
 assert.throws(()=>call('notificationsave',{expectedVersion:1,settings:{...settings,enabled:true}}));
 assert.equal(call('telegramsave',{expectedVersion:1,settings:{...settings,enabled:true}}).version,2);
 tp.set('PE_TELEGRAM_SCHEDULER_APPROVED','YES');
 assert.equal(tg.telegramScheduledTick().reason,'disabled');assert.equal(sendCount(),1);
 tp.set('PE_TELEGRAM_NOT_BEFORE_DATE',date);now=start+8*3600000+5*60000;
 const result=tg.telegramScheduledTick();assert.equal(result.confirmedParts,3,JSON.stringify(result));assert.equal(result.held,1);assert.equal(result.timing.topicBatchReadCalls,1);
 assert.equal(sendCount(),4);const s=call('telegramsnapshot');assert.equal(s.stats.confirmed,3);
 assert.equal(call('telegramhistory',{date,offset:0,limit:20}).total,3);
 assert.equal(kg.notificationScheduledTick().reason,'disabled');
 kp.set('PE_NOTIFICATION_AUTOMATIC_CHANNEL','TELEGRAM');kp.set('PE_NOTIFICATION_RELEASE_APPROVED','YES');kp.set('PE_NOTIFICATION_SCHEDULER_APPROVED','YES');
 assert.equal(kg.notificationScheduledTick().reason,'disabled');kp.set('PE_NOTIFICATION_SCHEDULER_APPROVED','NO');
 const directK=relay.create({owner,now:()=>now,nonce:()=>sha(crypto.randomUUID()),mac:v=>mac(v,ksecret),consume:()=>false});
 const directReq=directK.request('save',sha('synthetic-binding'),{expectedVersion:1,settings:{...settings,enabled:true}});
 assert.equal(directK.verifyResponse(directReq,post(kg,directReq)).reason,'notification-request-failed');
 const directTest=directK.request('test',sha('synthetic-binding'),{expectedVersion:1,confirm:true});
 assert.equal(directK.verifyResponse(directTest,post(kg,directTest)).reason,'notification-request-failed');
 assert.equal(kCalls.length,0);
 assert.equal(call('telegramsave',{expectedVersion:2,settings}).version,3);
 now+=5*60000;assert.equal(tg.telegramScheduledTick().reason,'batch-slot-held');assert.equal(sendCount(),4);
 now+=30*60000;assert.equal(tg.telegramScheduledTick().reason,'disabled');assert.equal(sendCount(),4);
 assert.equal(call('telegramsnapshot').settings.enabled,false);
});
check('actual journals separate, no MASTER mutation, no cross-channel key copies',()=>{
 const k=kg.StudyNotificationGasStore.replay(kRows.slice(1)),t=tg.StudyNotificationGasStore.replay(tRows.slice(1));
 assert.deepEqual(kRows,kakaoRowsBeforeMigration);assert.equal(kCalls.length,0);assert.deepEqual([...k.keys()].filter(k=>k.startsWith('job|')||k.startsWith('test|')||k.startsWith('manual|')),[]);
 assert([...t.keys()].some(k=>k.startsWith('job|')));assert([...t.keys()].every(k=>!k.startsWith('manual|')));
 assert.equal(masterWrites,0);assert.equal(JSON.stringify([ps.data(),cs.data(),as.data()]),initialMaster);
 assert.equal(kp.get('PE_NOTIFICATION_RELAY_NONCES')!==undefined,true);assert.equal(tp.get('PE_TELEGRAM_RELAY_NONCES')!==undefined,true);
 assert.equal(tp.has('PE_NOTIFICATION_RELAY_NONCES'),false);
});
(async()=>{
 let active=false,calls=[];const endpoint='https://script.google.com/macros/s/SYNTHETIC/exec';
 const location={origin:client.ORIGIN,pathname:client.PATH};
 const host={location:()=>location,getApiUrl:()=>endpoint,defaultApiUrl:endpoint,ensureActive:async()=>active,sendSecureMutation:async(_u,a,d)=>{calls.push({a,d});return {notificationVersion:1,notificationResult:{ok:true}};}};
 const t=client.createTransport(host);
 await assert.rejects(t.telegramSnapshot());assert.equal(calls.length,0);active=true;
 assert.equal(typeof t.manualSend,'undefined');assert.equal(typeof t.manualPreview,'undefined');
 await t.telegramSnapshot();await t.telegramPreview(settings);
 assert.deepEqual(calls.map(c=>c.a),['telegramSnapshot','telegramPreview']);
 location.origin='https://evil.invalid';await assert.rejects(t.telegramSnapshot());assert.equal(calls.length,2);
 groups++;console.log('PASS browser signed transport origin / ACTIVE / exact actions');
 console.log('M11_INTEGRATION_TEST_GROUPS='+groups);
})().catch(e=>{console.error(e);process.exitCode=1;});
