/* Explicitly mounted UI candidate. Does not access network, localStorage, credentials
 * or the operating page on its own. Host must supply authenticated actions.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.StudyNotificationPanel=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const PLAN_NAME='제141회 정보관리 기술사 - 3회독 스케쥴링';
 function availablePlans(snapshot){
  return (Array.isArray(snapshot?.plans)?snapshot.plans:[]).filter(p=>p&&typeof p.name==='string'&&p.name.trim()&&Number.isInteger(p.rounds)&&p.rounds>=1&&p.rounds<=30&&p.verified===true&&typeof p.id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{1,79}$/.test(p.id));
 }
 function mount(container,transport,core,options={}){
  if(!container||!transport||!core)throw Error('explicit host and transport required');
  const isTelegram=options.channel==='telegram',channel=isTelegram?'텔레그램':'카카오톡',messageLimit=isTelegram?4096:200;
  const doc=container.ownerDocument, el=(tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;return n;};
  const add=(parent,tag,text)=>{const n=el(tag,text);parent.append(n);return n;};
  const row=(label,control)=>{const n=el('label');n.append(el('span',label),control);return n;};
  const panel=el('section');panel.className='pe-notification-panel';panel.setAttribute('aria-label',channel+' 학습 알림');
  const css=add(panel,'style',".pe-notification-panel{font:inherit;color:inherit;max-width:680px;min-width:0;box-sizing:border-box;grid-template-columns:minmax(0,1fr);padding:12px;border:1px solid #aab4c2;border-radius:10px;display:grid;gap:10px}.pe-notification-panel h2,.pe-notification-panel p{margin:0}.pe-notification-panel label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.pe-notification-panel select,.pe-notification-panel button{font:inherit;max-width:100%;min-height:36px;border:1px solid #aab4c2;border-radius:6px;padding:4px 8px}.pe-notification-panel fieldset{min-width:0;border:1px solid #aab4c2;border-radius:6px;padding:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px}.pe-notification-panel .actions{display:flex;gap:6px;flex-wrap:wrap}.pe-notification-panel pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;border:1px solid #aab4c2;border-radius:6px;padding:8px;margin:0}.pe-notification-panel progress{width:100%}.pe-notification-panel select{min-width:0;width:100%;box-sizing:border-box;text-overflow:ellipsis}.pe-notification-panel label{min-width:0;max-width:100%;overflow-wrap:anywhere}.pe-notification-panel fieldset label{width:auto}.pe-notification-panel [role=status]{overflow-wrap:anywhere}.pe-notification-panel button:disabled{opacity:.55}");
  add(panel,'h2',isTelegram?'텔레그램 자동 학습 알림':'학습 알림');
  add(panel,'p',(options.demo===true?'개발 미리보기 · 합성 데이터 · 실제 발송 없음 · ':(isTelegram?'텔레그램 개인 봇 채팅방 · ':'카카오톡 나와의 채팅 · '))+core.WINDOW_LABEL+' (한국 시간) · '+core.DEFAULTS.intervalMinutes+'분마다 신규 토픽 최대 '+core.DEFAULTS.maxTopicsPerSlot+'개 · 발송 완료는 학습 완료와 별도');
  const account=add(panel,'p',(isTelegram?'텔레그램':'카카오')+' 계정: 확인 중');
  const state=add(panel,'p','서버 확인 중');state.setAttribute('role','status');state.setAttribute('aria-live','polite');
  const plan=el('select');panel.append(row('대상 학습계획',plan));
  const enabled=el('input');enabled.type='checkbox';panel.append(row('자동 발송 사용',enabled));
  const interval=el('select');
  const fixed=add(interval,'option',core.DEFAULTS.intervalMinutes+'분');fixed.value=String(core.DEFAULTS.intervalMinutes);interval.disabled=true;
  panel.append(row('발송 주기 (고정)',interval));
  add(panel,'p','회차당 신규 토픽 '+core.DEFAULTS.maxTopicsPerSlot+'개 · 미완료 분할 메시지는 당일 안전하게 이어 보내며, 전송 한도에 도달하면 보류합니다.');
  const order=el('select');for(const [v,t] of [['schedule','학습계획 순서'],['random','무작위 (중복 제외)']]){const o=add(order,'option',t);o.value=v;}
  panel.append(row('발송 순서',order));
  const fields=add(panel,'fieldset');add(fields,'legend','발송 항목 · 토픽명 기본 포함');
  const checks=core.FIELDS.map(([id,name])=>{const c=el('input');c.type='checkbox';c.value=id;fields.append(row(name,c));return c;});
  const fieldActions=add(panel,'div');fieldActions.className='actions';
  const defaultsButton=add(fieldActions,'button','기본 항목 선택'),allButton=add(fieldActions,'button','8개 전체 선택'),noneButton=add(fieldActions,'button','전체 해제');
  for(const b of [defaultsButton,allButton,noneButton])b.type='button';
  const selectedCount=add(panel,'p','');selectedCount.setAttribute('aria-live','polite');
  function updateCount(){selectedCount.textContent='선택 '+checks.filter(c=>c.checked).length+'/8개 · 토픽명은 항상 포함됩니다.';}
  const actions=add(panel,'div');actions.className='actions';
  const buttons={};for(const [k,name] of [['save','설정 저장'],['pause','자동 발송 중지'],['refresh','최신 설정 조회'],['preview','메시지 미리보기'],['connect',isTelegram?'텔레그램 봇 연결':'카카오 계정 연결'],['disconnect','계정 연결 해제'],['test','테스트 발송']]){const b=add(actions,'button',name);b.type='button';buttons[k]=b;}
  const pairingText=isTelegram?add(panel,'p',''):null;
  const finishPair=isTelegram?add(actions,'button','텔레그램 연결 확인'):null;
  if(finishPair){finishPair.type='button';finishPair.disabled=true;buttons.disconnect.hidden=true;}
  let pairingCode=null;
  const summary=add(panel,'p','오늘의 발송 현황: 확인 중');
  const next=add(panel,'p','다음 확인 예정: —');
  const progress=add(panel,'progress');progress.max=1;progress.value=0;progress.setAttribute('aria-label','오늘의 발송 진행률');
  const preview=add(panel,'pre','미리보기를 선택하면 분할 메시지를 확인할 수 있습니다.');
  const historySection=add(panel,'details');add(historySection,'summary','발송 이력 (일자별)');
  const historyDate=el('input');historyDate.type='date';historySection.append(row('조회 날짜',historyDate));
  const historyButton=add(historySection,'button','이력 조회');historyButton.type='button';
  const todayButton=add(historySection,'button','오늘 미발송·확인 필요');todayButton.type='button';
  const historyNext=add(historySection,'button','다음 20건');historyNext.type='button';historyNext.disabled=true;
  const historyText=add(historySection,'pre','날짜를 선택하여 이력을 조회하세요.');
  let historyOffset=null,historyScope='';
  container.append(panel);
  let snapshot=null,busy=false,dirty=false,stale=false,disposed=false;
  function settings(){
   const old=snapshot?.settings||core.DEFAULTS;
   return core.cleanSettings({enabled:enabled.checked,planId:plan.value,intervalMinutes:core.DEFAULTS.intervalMinutes,selectionOrder:order.value,fields:checks.filter(c=>c.checked).map(c=>c.value),maxTopicsPerSlot:core.DEFAULTS.maxTopicsPerSlot,maxMessagesPerSlot:Math.min(old.maxMessagesPerSlot,core.DEFAULTS.maxMessagesPerSlot)});
  }
  function updateControls(){
   if(disposed)return;
   const available=availablePlans(snapshot),hasPlan=available.some(p=>p.id===plan.value),connected=snapshot?.account?.connected===true;
   const kakaoSuspended=!isTelegram&&snapshot?.automaticChannel==='TELEGRAM';
   const allow=!kakaoSuspended&&hasPlan&&connected&&snapshot?.releaseReady===true;
   if(!allow&&enabled.checked&&!snapshot?.settings?.enabled)enabled.checked=false;
   for(const control of [plan,order,...checks,defaultsButton,allButton,noneButton])control.disabled=busy||!snapshot||stale;
   interval.disabled=true;updateCount();
   enabled.disabled=busy||!snapshot||stale||(!allow&&!enabled.checked);
   buttons.save.disabled=busy||!snapshot||stale||!hasPlan||(enabled.checked&&!allow);
   buttons.preview.disabled=busy||!snapshot||stale||!hasPlan||typeof transport.preview!=='function';
   buttons.refresh.disabled=busy;
   historyButton.disabled=busy||!snapshot||typeof transport.history!=='function';
   todayButton.disabled=historyButton.disabled||!snapshot?.date||!hasPlan||dirty||!snapshot.settings||snapshot.settings.planId!==plan.value;
   historyNext.disabled=historyButton.disabled||historyOffset===null;
   buttons.pause.disabled=busy||!snapshot||stale||snapshot.settings?.enabled!==true;
   buttons.connect.disabled=busy||!snapshot||stale||connected||(isTelegram&&snapshot.pairingReady!==true)||typeof transport.begin!=='function';
   if(finishPair)finishPair.disabled=busy||!snapshot||stale||connected||!pairingCode||typeof transport.finish!=='function';
   buttons.disconnect.disabled=busy||!snapshot||stale||!connected||typeof transport.disconnect!=='function';
   buttons.test.disabled=kakaoSuspended||busy||!snapshot||stale||dirty||!hasPlan||!connected||snapshot.testReady!==true||typeof transport.test!=='function';
  }
  function render(s){
   if(!s||!Number.isSafeInteger(s.settingsVersion)||s.settingsVersion<0)throw Error('설정 응답 확인 실패');
   snapshot=s;dirty=false;stale=false;
   const list=availablePlans(s),old=s.settings||core.DEFAULTS;
   plan.replaceChildren();const first=add(plan,'option',list.length?'학습계획 선택':'클라우드에 검증된 계획 없음');first.value='';
   for(const p of list){const o=add(plan,'option',p.name+' · '+p.rounds+'회독'+(p.start&&p.end?' · '+p.start+'~'+p.end:'')+(list.filter(x=>x.name===p.name&&x.rounds===p.rounds).length>1?' · '+p.id:''));o.value=p.id;}
   // Never silently pick a different plan when a saved selection disappears.
   const chosen=s.settings?s.settings.planId:s.defaultPlanId;
   plan.value=list.some(p=>p.id===chosen)?chosen:(!isTelegram&&!s.settings&&!s.defaultPlanId&&list.length===1?list[0].id:'');
   enabled.checked=old.enabled===true;interval.value=String(core.DEFAULTS.intervalMinutes);order.value=old.selectionOrder;
   for(const c of checks)c.checked=old.fields.includes(c.value);
   account.textContent=(isTelegram?'텔레그램':'카카오')+' 계정: '+(s.account?.connected===true?'연결됨'+(s.account.refreshExpired?' · 재인증 필요':''):'미연동');
   const stats=s.stats||{},total=Number(stats.assigned),done=Number(stats.confirmed);
   if(typeof s.date==='string'&&!historyDate.value)historyDate.value=s.date;
   next.textContent='다음 확인 예정: '+(Number.isSafeInteger(s.nextCheckAt)?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(s.nextCheckAt))+' 이후 (예상)':'—');
   progress.max=Number.isSafeInteger(total)&&total>0?total:1;
   progress.value=Number.isSafeInteger(done)&&done>=0?Math.min(done,progress.max):0;
   summary.textContent=Number.isSafeInteger(total)&&Number.isSafeInteger(done)?'오늘 배정 '+total+' · 발송 완료 '+done+' · 미발송 '+Math.max(0,total-done)+' · 확인 필요 '+(Number(stats.unknown)||0)+' · 거절 '+(Number(stats.rejected)||0):'오늘의 발송 현황: 실제 계획 확인 필요';
   if(isTelegram&&s.account?.connected===true){pairingCode=null;pairingText.textContent='등록된 개인 봇 채팅방에만 전송합니다.';}
   state.textContent=s.automaticChannel==='TELEGRAM'?'카카오톡 발송 잠정 중단 · 자동 및 테스트 발송 잠금 · 기존 계정·설정·이력 유지':isTelegram&&s.releaseReady===true&&s.schedulerReady!==true?'설정 저장 가능 · 스케줄러 승인 또는 전환일 도래 대기'+(s.cutoverDate?' ('+s.cutoverDate+')':''):!list.length?'검증된 학습계획이 없습니다. 클라우드 동기화를 확인하세요.':s.settings&&!list.some(p=>p.id===s.settings.planId)?'저장된 대상 계획을 찾을 수 없습니다. 다른 계획을 명시적으로 선택하고 저장하세요.':s.schedulePolicyReady===false?'새 발송 시간·수량 설정을 저장해야 자동 발송할 수 있습니다.':s.releaseReady===true?'최신 서버 설정을 확인했습니다.':'자동 발송 활성화 조건이 충족되지 않았습니다.';
   updateControls();
  }
  async function perform(work){
   if(busy||disposed)return;busy=true;updateControls();
   try{await work();}catch(_){state.textContent='요청을 완료하지 못했습니다. 최신 설정을 다시 조회하세요.';}
   finally{busy=false;updateControls();}
  }
  function edited(){dirty=true;preview.textContent='변경된 설정을 미리보기할 수 있습니다.';if(snapshot?.settings&&plan.value!==snapshot.settings.planId){state.textContent='대상 계획 변경: 설정 저장 후 적용됩니다. 기존 발송 이력은 유지됩니다.';}updateControls();}
  function choose(keys){for(const c of checks)c.checked=keys.includes(c.value);edited();}
  defaultsButton.onclick=()=>choose(core.DEFAULTS.fields);
  allButton.onclick=()=>choose(core.FIELDS.map(f=>f[0]));
  noneButton.onclick=()=>choose([]);
  [plan,enabled,interval,order,...checks].forEach(c=>c.addEventListener('change',edited));
  buttons.refresh.onclick=()=>perform(async()=>{
   if(dirty&&(typeof options.confirmDiscard!=='function'||options.confirmDiscard()!==true))return;
   render(await transport.snapshot());
  });
  buttons.save.onclick=()=>perform(async()=>{
   const reply=await transport.save({expectedVersion:snapshot.settingsVersion,settings:settings()});
   if(reply?.reason==='settings-conflict'){stale=true;state.textContent='다른 기기에서 설정이 변경되었습니다. 최신 설정 조회 후 다시 수정하세요.';return;}
   if(reply?.ok!==true)throw Error('save failed');
   render(await transport.snapshot());state.textContent='설정 저장 확인 완료';
  });
  buttons.pause.onclick=()=>perform(async()=>{
   const reply=await transport.save({expectedVersion:snapshot.settingsVersion,settings:{...snapshot.settings,enabled:false}});
   if(reply?.reason==='settings-conflict'){stale=true;state.textContent='다른 기기에서 설정이 변경되었습니다. 최신 설정 조회 후 중지하세요.';return;}
   if(reply?.ok!==true)throw Error('pause failed');
   render(await transport.snapshot());state.textContent='자동 발송 중지 설정 저장 확인';
  });
  buttons.preview.onclick=()=>perform(async()=>{
   const res=await transport.preview(settings());
   if(!Array.isArray(res?.parts)||res.parts.some(p=>typeof p!=='string'||p.length>messageLimit))throw Error('preview response invalid');
   preview.textContent=res.parts.length?res.parts.map((p,i)=>'['+(i+1)+'/'+res.parts.length+']\n'+p).join('\n\n'):'오늘 배정된 발송 가능 토픽이 없습니다.';
  });
  buttons.connect.onclick=()=>{
   if(busy||disposed)return;
   if(isTelegram)return perform(async()=>{
    const r=await transport.begin();
    if(r?.ok!==true||typeof r.code!=='string'||!/^[a-f0-9]{32}$/.test(r.code))throw Error('pairing response invalid');
    pairingCode=r.code;pairingText.textContent='본인의 텔레그램 봇 채팅방에 /start '+pairingCode+' 를 보내고 10분 안에 연결 확인을 누르세요.';
    state.textContent='개인 채팅방 확인 대기';
   });
   if(typeof options.prepareAuthorization==='function'&&options.prepareAuthorization()!==true)return;
   return perform(async()=>{
    try{
     const r=await transport.begin();
     const url=new URL(r?.authorizationUrl||'');
     if(url.origin!=='https://kauth.kakao.com'||url.pathname!=='/oauth/authorize')throw Error('authorization URL invalid');
     if(typeof options.navigate!=='function')throw Error('OAuth callback not installed');
     options.navigate(url.href);
    }catch(e){options.cancelAuthorization?.();throw e;}
   });
  };
  if(finishPair)finishPair.onclick=()=>perform(async()=>{
   const r=await transport.finish();
   if(r?.connected!==true)throw Error('Telegram pairing held');
   pairingCode=null;pairingText.textContent='개인 채팅방 연결 완료';render(await transport.snapshot());state.textContent='텔레그램 연결 완료 · 자동 발송은 별도 승인 필요';
  });
  buttons.disconnect.onclick=()=>perform(async()=>{
   if(typeof options.confirmDisconnect!=='function'||options.confirmDisconnect()!==true)return;
   const r=await transport.disconnect();render(await transport.snapshot());
   state.textContent=r?.providerRevoked===true?'카카오 연결 해제 완료':'로컬 발송 중지·계정 연결 해제 확인. 카카오 측 동의 철회 여부는 별도 확인하세요.';
  });
  buttons.test.onclick=()=>perform(async()=>{
   if(typeof options.confirmTest!=='function'||options.confirmTest()!==true)return;
   const r=await transport.test({expectedVersion:snapshot.settingsVersion});
   render(await transport.snapshot());
   state.textContent=r?.confirmed===true||(isTelegram&&r?.state==='confirmed')?'테스트 메시지 API 성공 응답 확인':r?.unknown===true||(isTelegram&&r?.state==='unknown')?'테스트 발송 결과 불명 · 자동 재전송하지 않습니다.':'테스트 발송 미확인';
  });
  const states={confirmed:'API 수락',pending:'미발송/부분 완료',unknown:'확인 필요',rejected:'거절',unreserved:'예약 전 미발송','source-unavailable':'원문 누락/학습 제외','duplicate-held':'중복 방지 보류'};
  async function showHistory(offset){
   const date=historyDate.value;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('date required');
   const r=await transport.history({date,offset,limit:20,...(historyScope?{scope:historyScope}:{})});
   if(r?.date!==date||!Array.isArray(r.rows)||r.rows.length>20||!Number.isSafeInteger(r.total))throw Error('history response invalid');
   historyOffset=Number.isSafeInteger(r.nextOffset)&&r.nextOffset>offset?r.nextOffset:null;
   historyText.textContent=(r.total+'건 · '+date+'\n')+(r.rows.length?r.rows.map(j=>String(j.topicId)+' '+String(j.topicName)+' · '+(states[j.status]||'확인 필요')+(j.partCount?' · '+(j.confirmedParts??'—')+'/'+j.partCount+'편':'')+(j.heldDate?' · 기존 예약 '+j.heldDate:'')+(Array.isArray(j.reviewParts)&&j.reviewParts.length?' · 확인할 분할 '+j.reviewParts.map(p=>p.part+'('+states[p.state]+')').join(', '):'')).join('\n'):(historyScope?'오늘 미발송·확인 필요 토픽 없음':'예약 이력 없음'));
   if(historyScope)historyText.textContent+='\n\n불명·거절은 '+(isTelegram?'텔레그램 봇 채팅방':'카카오톡 나와의 채팅')+'에서 직접 대조하세요. 자동 재전송이나 학습 완료 처리를 하지 않습니다.';
  }
  historyDate.addEventListener('change',()=>{historyOffset=null;historyScope='';historyText.textContent='이력 조회를 선택하세요.';updateControls();});
  historyButton.onclick=()=>perform(()=>{historyScope='';return showHistory(0);});
  todayButton.onclick=()=>perform(()=>{historyScope='unconfirmed-today';historyDate.value=snapshot.date;return showHistory(0);});
  historyNext.onclick=()=>perform(()=>showHistory(historyOffset));
  updateControls();
  const loaded=perform(async()=>render(await transport.snapshot()));
  return {loaded,reload:()=>perform(async()=>render(await transport.snapshot())),setMessage:value=>{if(!disposed)state.textContent=String(value);},unmount(){disposed=true;panel.remove();}};
 }
 return Object.freeze({mount,availablePlans,PLAN_NAME});
});
