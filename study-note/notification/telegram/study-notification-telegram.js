/* Server-only Telegram message profile and transport. No network on load. */
(function(root,factory){
 'use strict';
 if(typeof module==='object'&&module.exports)module.exports=factory(require('../study-notification-core.js'));
 else root.StudyNotificationTelegram=factory(root.StudyNotificationCore);
})(typeof globalThis!=='undefined'?globalThis:this,function(core){
 'use strict';
 const MAX=4096,LINK='https://aliasel0817.github.io/Pe-Exam-Search/study-note/study-note.html';
 const must=(v,m)=>{if(!v)throw Error(m);};
 const id=v=>Number.isSafeInteger(v)&&v>0?String(v):typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))?v:null;
 const tokenBotId=t=>typeof t==='string'&&/^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,200}$/.test(t)?id(t.split(':')[0]):null;
// Display-only list rules copied exactly from the main study view. Parity
// regression checks detect changes to either copy. No DOM or network dependency.
function splitStudyItemsForDisplay(value) {
  const source = String(value == null ? '' : value).trim();
  if (!source || source === '-') return null;
  // Existing numbered paragraphs stay unchanged; do not mistake 1) for an unmatched bracket.
  if (/^\s*(?:\d{1,3}(?:\.(?!\d)|\))|[가-하][\).]|[①-㊿])\s*/m.test(source)) return null;
  // Already-bulleted multi-line content has authored structure; do not number again.
  if (/^\s*[-•]\s+/m.test(source) && source.includes('\n')) return null;
  const matching = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set([')', ']', '}']);
  const stack = [];
  const items = [];
  let part = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (matching[ch]) stack.push(matching[ch]);
    else if (closers.has(ch) && stack.pop() !== ch) return null;
    if (ch === '·' && !stack.length && /\s/.test(source[i - 1] || '') && /\s/.test(source[i + 1] || '')) {
      // A multiplication dot inside an explicit equation is not a list delimiter.
      // Only protect clear single-letter/numeric operands; ambiguous prose
      // and ordinary X/Y bullets retain the existing fail-closed behavior.
      const beforeIsEquationOperand = /[=＝][^;:\n]{0,120}(?:[A-Za-z]|\d+(?:\.\d+)?)\s*$/.test(part);
      const afterIsEquationOperand = /^\s*(?:[A-Za-z]|\d+(?:\.\d+)?)(?=\s*(?:[+\-*/×^=)·]|$))/.test(source.slice(i + 1));
      if (beforeIsEquationOperand && afterIsEquationOperand) {
        part += ch;
        continue;
      }
      items.push(part.trim());
      part = '';
      continue;
    }
    if (ch === '\n' && !stack.length) {
      items.push(part.trim());
      part = '';
      continue;
    }
    part += ch;
  }
  if (stack.length) return null;
  items.push(part.trim());
  if (items.length < 2 || items.some(item => item.length < 3)) return null;
  // Preserve short dot-product/multiplication expressions.
  if (!/[가-힣]/.test(source) && /^(?:[A-Za-z]+\([^)]*\)|[A-Za-z0-9]+)\s+·\s+(?:[A-Za-z]+\([^)]*\)|[A-Za-z0-9]+)$/.test(source)) return null;
  return items;
}
function splitSimpleKoreanFeatureNamesForDisplay(value) {
  const source = String(value == null ? '' : value).trim();
  if (source.length > 160 || /[(){}\[\]<>:：\n\r\dA-Za-z;·|/]/.test(source)) return null;
  const items = source.split(/\s*,\s*/);
  if (items.length < 3 || items.length > 10) return null;
  if (items.some(item => item.length < 3 || item.length > 18 ||
      !/^[가-힣]+(?:[ -][가-힣]+){0,4}$/.test(item))) return null;
  // Fail closed on predicates/sentence fragments: only clear noun-phrase
  // labels with nominal endings qualify (never assume a comma means a list).
  const predicate = /(?:하므로|하고|하여|해서|하며|한다|하는|하던|하도록|생기고|커짐|커지는|이므로|된다|되고|되어|이다|있다|없다|때문|더라도)/;
  const nounEnding = /(?:성|도|율|력|인증|생성|관리|설계|분석|검증|처리|수립|구조|기능|지원|대응|통제|제어|평가|확장|구축|구현|분류|정렬|전략|목적|원리|절차|기준|효과|활용|연계|기술|영역|요소|체계|모델|모형|시스템|프로세스|정책|보안|환경|방식|조건|수준|역할|변환|배치|유형)$/;
  if (items.some(item => predicate.test(item) || !nounEnding.test(item))) return null;
  return items;
}
 const READABLE_FIELDS=new Set(['background','necessity','features','technicalComponents','keywords']);
 const HANGUL=Array.from('가나다라마바사아자차카타파하');
 function listNumber(i){
  let n=i+1,label='';
  do{n--;label=HANGUL[n%HANGUL.length]+label;n=Math.floor(n/HANGUL.length);}while(n>0);
  return label+'. ';
 }
 function formatStudyField(source,kind){
  if(typeof source!=='string'||!READABLE_FIELDS.has(kind))return source;
  // Keywords with authored line breaks or plain comma lists retain their
  // original structure. Only an explicit, spaced middle-dot list qualifies.
  if(kind==='keywords'&&(!/\s·\s/.test(source)||/[\r\n]/.test(source)))return source;
  let items=splitStudyItemsForDisplay(source);
  if(!items&&kind==='features')items=splitSimpleKoreanFeatureNamesForDisplay(source);
  if(!items)return source;
  // Preserve every technical label, nested description, formula and English
  // term; only replace list separators and expose the existing heading.
  let heading='';
  if(kind==='technicalComponents'){
   const match=items[0].match(/^([^:：(){}\[\]\n]{2,28}[:：])\s*(.+)$/);
   if(match){heading=match[1]+'\n';items[0]=match[2];}
  }
  return heading+items.map((item,i)=>listNumber(i)+item).join('\n');
 }
 function domainLabel(topic){
  const code=typeof topic.domain==='string'?topic.domain.trim():'';
  const name=typeof topic.domainName==='string'?topic.domainName.trim():'';
  return code&&name&&code!==name?code+' ('+name+')':name||code||'도메인 미등록';
 }
 function categoryLabel(topic){
  const code=typeof topic.categoryCode==='string'?topic.categoryCode.trim():'';
  const name=typeof topic.categoryName==='string'?topic.categoryName.trim():'';
  return code&&name&&code!==name?code+' ('+name+')':name||code||'미등록';
 }
 function prepareTopic(topic,settings){
  const s=core.cleanSettings(settings);
  // Validate the original fields before display-only conversion.
  core.buildBody(topic,s.fields);
  const formatted={...topic};for(const k of s.fields)formatted[k]=formatStudyField(topic[k],k);
  let body=core.buildBody(formatted,s.fields);
  const domain=domainLabel(topic);
  // Oversized or multiline metadata remains complete in the body; reserve
  // ample room for message data and keep every part's header unambiguous.
  const inline=domain.length<=180&&!/[\r\n]/.test(domain);
  if(!inline)body='도메인: '+domain+'\n'+body;
  const category=categoryLabel(topic);
  const categoryInline=category.length<=180&&!/[\r\n]/.test(category);
  if(!categoryInline)body='대분류: '+category+'\n'+body;
  const suffix=' · '+(inline?domain:'도메인: 본문 참조')+' · 대분류: '+(categoryInline?category:'본문 참조'),chunks=[];
  // Conservative UTF-16 bound; never split surrogate pairs or remove original text.
  const digits=String(body.length).length;
  const header=(part,total)=> '['+topic.topicId+' '+part+'/'+total+']'+suffix+'\n';
  const capacity=MAX-header('9'.repeat(digits),'9'.repeat(digits)).length;
  let chunk='';
  for(const cp of body){
   if(chunk.length+cp.length>capacity){chunks.push(chunk);chunk='';}
   chunk+=cp;
  }
  if(chunk)chunks.push(chunk);
  const parts=chunks.map((text,i)=>{
   const h=header(i+1,chunks.length);
   return {part:i+1,total:chunks.length,header:h,text,message:h+text};
  });
  must(parts.length>0&&parts.every(p=>p.message.length<=MAX),'telegram message length invalid');
  return {topicId:topic.topicId,body,parts,exceedsSlotCap:parts.length>s.maxMessagesPerSlot};
 }
 function classifyOutcome(status,body){
  if(status===200&&body?.ok===true&&id(body.result?.message_id))return 'confirmed';
  if([400,401,403,404,429].includes(status)&&body?.ok===false&&body.error_code===status)return 'rejected';
  return 'unknown';
 }
 function verifiedBot(token,body){
  const botId=tokenBotId(token);
  must(botId&&body?.ok===true&&body.result?.is_bot===true&&id(body.result.id)===botId,'bot identity not verified');
  return botId;
 }
 function pairingCandidate(body,challenge,now){
  must(challenge&&/^[a-f0-9]{32}$/i.test(challenge.code)&&Number.isSafeInteger(challenge.createdAt)&&Number.isSafeInteger(now)&&now>=challenge.createdAt&&now<=challenge.createdAt+600000,'pairing challenge expired');
  must(body?.ok===true&&Array.isArray(body.result)&&body.result.length<=100,'invalid update response');
  const matches=new Map();
  for(const u of body.result){
   const m=u?.message,chat=id(m?.chat?.id),user=id(m?.from?.id);
   if(!chat||chat!==user||m.chat.type!=='private'||m.from.is_bot!==false||m.text!=='/start '+challenge.code||!Number.isSafeInteger(m.date)||m.date*1000+999<challenge.createdAt||m.date*1000>now+1000)continue;
   matches.set(chat,{chatId:chat,userId:user});
  }
  must(matches.size===1,'no unique fresh private pairing response');
  return [...matches.values()][0];
 }
 function validateBinding(b,token){
  return !!(b&&id(b.botId)===tokenBotId(token)&&id(b.chatId)&&id(b.chatId)===id(b.userId));
 }
 function makePayload(binding,message,topicId){
  must(binding&&id(binding.chatId)&&id(binding.chatId)===id(binding.userId)&&typeof message==='string'&&message.length>0&&message.length<=MAX&&/^T\d{4}$/.test(topicId),'invalid telegram destination or message');
  return {chat_id:binding.chatId,text:message,link_preview_options:{is_disabled:true},allow_paid_broadcast:false,
    reply_markup:{inline_keyboard:[[{text:'토픽 상세 확인',url:LINK+'?topicId='+encodeURIComponent(topicId)}]]}};
 }
 function createTransport(config,deps,scheduleCore=core){
  must(config&&validateBinding(config.binding,config.token)&&typeof config.ownerId==='string'&&config.ownerId.length>0,'telegram binding required');
  const daily=config.dailyBudget,monthly=config.monthlyBudget;
  must(Number.isSafeInteger(daily)&&daily>=1&&daily<=600&&Number.isSafeInteger(monthly)&&monthly>=daily&&monthly<=18600,'invalid local free budget');
  for(const k of ['now','approved','assertLocked','readState','writeState','request','sleep'])must(typeof deps?.[k]==='function','missing telegram transport dependency');
  const binding=Object.freeze({...config.binding});
  function clock(){const n=deps.now();must(Number.isSafeInteger(n)&&n>0,'invalid trusted clock');return n;}
  function state(n){
   must(deps.assertLocked()===true,'exclusive lock required');
   const date=core.kst(n).date,month=date.slice(0,7),old=deps.readState();
   if(old!==null){
    must(old&&old.version===1&&/^\d{4}-\d{2}-\d{2}$/.test(old.date)&&old.month===old.date.slice(0,7)&&date>=old.date&&month>=old.month&&
     ['daily','monthly','lastAt','cooldownUntil'].every(k=>Number.isSafeInteger(old[k])&&old[k]>=0)&&old.lastAt<=n&&typeof old.blocked==='boolean','invalid telegram budget state');
   }
   return {version:1,date,month,daily:old?.date===date?old.daily:0,monthly:old?.month===month?old.monthly:0,lastAt:old?.lastAt||0,cooldownUntil:old?.cooldownUntil||0,blocked:old?.blocked===true};
  }
  function eligible(target,n,s){return target===config.ownerId&&deps.approved(target)===true&&scheduleCore.slotAt(n,scheduleCore.DEFAULTS.intervalMinutes).inWindow&&!s.blocked&&n>=s.cooldownUntil&&s.daily<daily&&s.monthly<monthly;}
  function ready(target){const n=clock();return eligible(target,n,state(n));}
  function sendSelf(target,message,deadline,guard,topicId,finalOnly=false){
   must(Number.isSafeInteger(deadline)&&typeof guard==='function','send guard required');
   const payload=makePayload(binding,message,topicId),skip={notAttempted:true};
   const n=clock(),s=state(n),wait=Math.max(0,1200-(n-s.lastAt));
   if(!eligible(target,n,s)||n+wait>=deadline||(!finalOnly&&guard()!==true))return skip;
   if(wait)deps.sleep(wait);
   const at=clock(),fresh=state(at);
   if(!eligible(target,at,fresh)||at>=deadline||(!finalOnly&&guard()!==true))return skip;
   // Persist quota before I/O; never refund an uncertain request.
   fresh.daily++;fresh.monthly++;fresh.lastAt=at;deps.writeState(fresh);
   if(!eligibleAfterDebit(target,deadline,guard))return skip;
   let reply;
   try{reply=deps.request('sendMessage',payload);}catch(_){return {httpStatus:0,body:null};}
   const status=reply?.httpStatus||0,body=reply?.body;
   if(status===200&&body?.ok===true&&id(body.result?.message_id)&&id(body.result?.chat?.id)===binding.chatId&&body.result.chat.type==='private'){
    return {httpStatus:200,body:{ok:true,result:{message_id:body.result.message_id}}};
   }
   if([401,403,404,429].includes(status)){
    if(status===429){
     const seconds=body?.parameters?.retry_after;
     fresh.cooldownUntil=clock()+1000*(Number.isSafeInteger(seconds)&&seconds>0&&seconds<=86400?seconds:300);
    }else fresh.blocked=true;
    deps.writeState(fresh);
   }
   // Never return provider descriptions, destination IDs, or token.
   return {httpStatus:status,body:body?.ok===false&&body.error_code===status?{ok:false,error_code:status}:null};
  }
  function eligibleAfterDebit(target,deadline,guard){
   const readyNow=()=>{if(target!==config.ownerId||deps.approved(target)!==true)return false;const at=clock();return at<deadline&&scheduleCore.slotAt(at,scheduleCore.DEFAULTS.intervalMinutes).inWindow;};
   // The source/eligibility guard may perform slow Sheets reads. Recheck the
   // hard time boundary and release flags AFTER it, immediately before I/O.
   return readyNow()&&guard()===true&&readyNow();
  }
  return Object.freeze({ready,sendSelf});
 }
 const profile=Object.freeze({maxMessageLength:MAX,prepareTopic,classifyOutcome,completeClaimWithinRuntime:true,stableCadence:true,efficientAutomatic:true});
 return Object.freeze({MAX,LINK,profile,prepareTopic,classifyOutcome,tokenBotId,verifiedBot,pairingCandidate,validateBinding,makePayload,createTransport});
});
