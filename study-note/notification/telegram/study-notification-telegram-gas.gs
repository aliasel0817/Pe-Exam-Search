/* Explicit server-only GAS adapter. Token is never returned or logged. */
var StudyNotificationTelegramGas=(function(){
 'use strict';
 const must=(v,m)=>{if(!v)throw Error(m);};
 const TOKEN='PE_TELEGRAM_BOT_TOKEN',BINDING='PE_TELEGRAM_BINDING_V1',PAIR='PE_TELEGRAM_PAIRING_V1',CODE='PE_TELEGRAM_PAIRING_CODE',BUDGET='PE_TELEGRAM_BUDGET_V1';
 const allowed=['getMe','getUpdates','sendMessage'];
 const sha=v=>Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,v,Utilities.Charset.UTF_8).map(n=>('0'+(n&255).toString(16)).slice(-2)).join('');
 const read=(p,k)=>{const v=p.getProperty(k);return v?JSON.parse(v):null;};
 function write(p,k,v){const s=JSON.stringify(v);p.setProperty(k,s);must(p.getProperty(k)===s,'telegram state write failed');}
 function token(p){const t=p.getProperty(TOKEN);must(StudyNotificationTelegram.tokenBotId(t),'telegram token missing/invalid');return t;}
 function request(t,method,body){
  must(allowed.includes(method)&&StudyNotificationTelegram.tokenBotId(t),'telegram method denied');
  try{
   const res=UrlFetchApp.fetch('https://api.telegram.org/bot'+t+'/'+method,{method:'post',contentType:'application/json',payload:JSON.stringify(body||{}),muteHttpExceptions:true,followRedirects:false,validateHttpsCertificates:true});
   const status=res.getResponseCode(),raw=res.getContentText();let parsed=null;
   if(raw.length<=1000000){try{parsed=JSON.parse(raw);}catch(_){}}
   return {httpStatus:status,body:parsed};
  }catch(_){return {httpStatus:0,body:null};}
 }
 function flagsOff(p){return ['RELEASE_APPROVED','SCHEDULER_APPROVED','TEST_APPROVED'].every(k=>p.getProperty('PE_TELEGRAM_'+k)==='NO');}
 function binding(p,t){
  const b=read(p,BINDING);
  return StudyNotificationTelegram.validateBinding(b,t)&&b.tokenHash===sha(t)?b:null;
 }
 function beginPairing(p,session=null){
  must(flagsOff(p)&&!p.getProperty(BINDING),'disable sends and use an unbound bot');
  const t=token(p),reply=request(t,'getMe',{});
  must(reply.httpStatus===200,'telegram bot verification failed');
  const botId=StudyNotificationTelegram.verifiedBot(t,reply.body);
  const code=Utilities.getUuid().replace(/-/g,'').toLowerCase();
  must(/^[a-f0-9]{32}$/.test(code),'challenge creation failed');
  must(session===null||/^[a-f0-9]{64}$/.test(session),"invalid pairing session");
  write(p,PAIR,{code,createdAt:Date.now(),botId,tokenHash:sha(t),sessionHash:session===null?null:sha(session)});
  p.setProperty(CODE,code);must(p.getProperty(CODE)===code,'challenge display unavailable');
  return {ok:true,challengeCreated:true,expiresInSeconds:600,...(session===null?{}:{code})};
 }
 function finishPairing(p,session=null){
  must(flagsOff(p)&&!p.getProperty(BINDING),'disable sends and use an unbound bot');
  const t=token(p),pair=read(p,PAIR);
  must((session===null||/^[a-f0-9]{64}$/.test(session))&&pair&&(pair.sessionHash??null)===(session===null?null:sha(session))&&pair.botId===StudyNotificationTelegram.tokenBotId(t)&&pair.tokenHash===sha(t)&&Date.now()>=pair.createdAt&&Date.now()<=pair.createdAt+600000,'pairing challenge expired or changed');
  const r=request(t,'getUpdates',{limit:100,timeout:0,allowed_updates:['message']});
  must(r.httpStatus===200,'telegram updates unavailable');
  const dest=StudyNotificationTelegram.pairingCandidate(r.body,pair,Date.now());
  write(p,BINDING,{...dest,botId:pair.botId,tokenHash:pair.tokenHash});
  p.deleteProperty(PAIR);p.deleteProperty(CODE);
  return {ok:true,connected:true,sendingEnabled:false};
 }
 function create(p,owner,assertLocked,approved,scheduleCore){
  const t=token(p),b=binding(p,t);
  must(b,'telegram destination not bound');
  const transport=StudyNotificationTelegram.createTransport({token:t,binding:b,ownerId:owner,dailyBudget:Number(p.getProperty('PE_TELEGRAM_DAILY_BUDGET')),monthlyBudget:Number(p.getProperty('PE_TELEGRAM_MONTHLY_BUDGET'))},{
   now:()=>Date.now(),assertLocked,
   approved:id=>approved(id)===true&&p.getProperty(TOKEN)===t&&p.getProperty(BINDING)===JSON.stringify(b),
   readState:()=>read(p,BUDGET),writeState:s=>write(p,BUDGET,s),
   request:(method,body)=>request(t,method,body),sleep:ms=>Utilities.sleep(ms)
  },scheduleCore);
  return transport;
 }
 return Object.freeze({flagsOff,beginPairing,finishPairing,connected:p=>{try{return !!binding(p,token(p));}catch(_){return false;}},create});
})();
