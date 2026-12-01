/* No credentials, storage or network on load. Explicit authenticated host only. */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.StudyNotificationIntegratedUI=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function mountTelegram(container,transport,core,panel,options={}){
  const t={snapshot:transport.telegramSnapshot,save:transport.telegramSave,preview:transport.telegramPreview,history:transport.telegramHistory,
   begin:transport.telegramBegin,finish:transport.telegramFinish,test:data=>transport.telegramTest({...data,confirm:true})};
  return panel.mount(container,t,core,{channel:'telegram',confirmDiscard:options.confirmDiscard,confirmTest:options.confirmTest});
 }
 function mountManual(container,transport,core,topicId,options={}){
  if(!/^T\d{4}$/.test(topicId)||typeof options.getCurrentTopic!=='function'||typeof options.confirm!=='function')throw Error('current topic host required');
  const doc=container.ownerDocument,el=(tag,txt)=>{const e=doc.createElement(tag);if(txt!=null)e.textContent=txt;return e;};
  const panel=el('section');panel.className='pe-manual-notification';panel.setAttribute('aria-label','카카오톡 수동 토픽 전송');
  const style=el('style','.pe-manual-notification{font:inherit;color:inherit;box-sizing:border-box;max-width:100%;min-width:0;display:grid;gap:8px;border:1px solid #aab4c2;border-radius:8px;padding:10px}.pe-manual-notification p,.pe-manual-notification h3{margin:0;overflow-wrap:anywhere}.pe-manual-notification fieldset{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:6px;min-width:0;margin:0;padding:8px}.pe-manual-notification label{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}.pe-manual-notification .actions{display:flex;gap:6px;flex-wrap:wrap}.pe-manual-notification button{font:inherit;min-height:36px;max-width:100%;border:1px solid #aab4c2;border-radius:6px;padding:4px 8px}.pe-manual-notification pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;margin:0;padding:8px;border:1px solid #aab4c2;border-radius:6px}');
  panel.append(style,el('h3','카카오톡으로 토픽 보내기 · '+topicId),el('p','나와의 채팅에 직접 전송합니다. 자동 발송 설정 및 학습 진도는 변경하지 않습니다. 당일 동일 토픽 재전송은 중복 방지를 위해 제한됩니다.'));
  const fieldset=el('fieldset');fieldset.append(el('legend','발송 항목 (토픽명 항상 포함)'));
  const checks=core.FIELDS.map(([id,name])=>{const input=el('input');input.type='checkbox';input.value=id;input.checked=core.DEFAULTS.fields.includes(id);const label=el('label');label.append(input,el('span',name));fieldset.append(label);return input;});
  const actions=el('div');actions.className='actions';
  const previewBtn=el('button','메시지 미리보기'),sendBtn=el('button','카카오톡 전송'),closeBtn=el('button','닫기');
  for(const b of [previewBtn,sendBtn,closeBtn]){b.type='button';actions.append(b);}
  const status=el('p','발송 전에 최신 서버 원문을 미리보기로 확인하세요.');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const preview=el('pre','미리보기 없음');panel.append(fieldset,actions,status,preview);container.append(panel);
  let busy=false,disposed=false,prepared=null,held=false;
  const current=()=>!disposed&&options.getCurrentTopic()===topicId;
  const fields=()=>checks.filter(c=>c.checked).map(c=>c.value);
  function update(){for(const c of checks)c.disabled=busy||held;previewBtn.disabled=busy||held||!current();sendBtn.disabled=busy||held||!current()||!prepared;}
  function invalidate(){prepared=null;preview.textContent='선택한 항목을 다시 미리보기하세요.';update();}
  for(const c of checks)c.addEventListener('change',invalidate);
  async function run(fn){
   if(busy||!current())return;
   busy=true;update();
   try{await fn();}catch(_){if(current()){prepared=null;status.textContent='요청을 확인하지 못했습니다. 발송을 시도한 경우 나와의 채팅에서 결과를 먼저 확인하세요.';}}
   finally{busy=false;if(!disposed)update();}
  }
  previewBtn.onclick=()=>run(async()=>{
   prepared=null;const selected=fields(),r=await transport.manualPreview({topicId,fields:selected});
   if(!current())return;
   if(r?.topicId!==topicId||JSON.stringify(r.fields)!==JSON.stringify(selected)||!/^[a-f0-9]{64}$/.test(r.hash||'')||!Array.isArray(r.parts)||r.parts.length<1||r.parts.length>20||r.parts.some(p=>typeof p!=='string'||p.length>200))throw Error('invalid preview');
   preview.textContent=r.parts.join('\n\n');
   if(r.canSend!==true){held=true;status.textContent='오늘 이 토픽의 수동 발송 기록이 있습니다. 나와의 채팅을 확인하세요.';return;}
   prepared={topicId,fields:selected,hash:r.hash,total:r.parts.length};
   status.textContent='서버 원문 확인 완료 · '+r.parts.length+'개 메시지 · 전송 버튼을 눌러야 발송됩니다.';
  });
  sendBtn.onclick=()=>run(async()=>{
   const p=prepared;if(!p||!current())return;
   if(options.confirm(topicId+' 토픽의 '+p.total+'개 메시지를 카카오톡 나와의 채팅에 보내시겠습니까?')!==true)return;
   prepared=null;held=true;update();
   const r=await transport.manualSend({topicId:p.topicId,fields:p.fields,hash:p.hash,confirm:true});
   if(!current())return;
   status.textContent=r?.ok===true&&r.confirmedParts===p.total?'카카오 API 수락 '+r.confirmedParts+'/'+p.total+' · 실제 수신은 카카오톡에서 확인하세요.':'발송 결과 확인 필요 · '+(Number.isSafeInteger(r?.confirmedParts)?r.confirmedParts:0)+'/'+p.total+' · 자동 재전송하지 않습니다.';
  });
  closeBtn.onclick=()=>options.onClose?.();
  update();
  return {unmount(){disposed=true;prepared=null;panel.remove();}};
 }
 return Object.freeze({mountTelegram,mountManual});
});
