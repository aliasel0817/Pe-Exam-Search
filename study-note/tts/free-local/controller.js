/* Local-only Study Note TTS. Legacy MP3 controller is not loaded here. */
(function () {
  'use strict';
  const BASE = new URL('./',document.currentScript.src);
  const KEY = 'peStudyNote.freeLocalTts.options.v1';
  const LEGACY = 'peStudyNote.aiTts.options.v1';
  const MODEL_CACHE = 'pe-free-tts-supertonic3-aafc6e32416a594460b32413efc49d7fe4ce6d46';
  const $ = id => document.getElementById(id);
  const FIELDS = [
    ['topic','topicName','토픽명','detailTitle'],
    ['concept','concept','개념','detailConcept'],
    ['background','background','등장배경','detailBackground'],
    ['necessity','necessity','필요성','detailNecessity'],
    ['features','features','특징','detailFeatures'],
    ['components','technicalComponents','기술요소/구성요소','detailTechnicalComponents'],
    ['keywords','keywords','키워드','detailKeywords']
  ];
  const voiceIds = ['default', ...['M','F'].flatMap(g=>Array.from({length:5},(_,i)=>g+(i+1)))];
  function load() {
    let raw = {}, migrated = false;
    try {
      const own = localStorage.getItem(KEY);
      migrated = own == null;
      raw = JSON.parse(own ?? localStorage.getItem(LEGACY) ?? '{}') || {};
    } catch (_) {}
    return {
      voice:!migrated && voiceIds.includes(raw.voice) ? raw.voice : 'default',
      rate:[0.85,1,1.15,1.25].includes(Number(raw.rate)) ? Number(raw.rate) : 1,
      mode:raw.mode === 'continuous' ? 'continuous' : 'one',
      repeat:raw.repeat === 2 ? 2 : 1, gap:[0,3,5].includes(Number(raw.gap)) ? Number(raw.gap) : 3,
      fields:Object.fromEntries(FIELDS.slice(1).map(([k])=>[k,raw.fields?.[k] === true]))
    };
  }
  function chunks(text, max=110) {
    const chars = Array.from(String(text ?? ''));
    const out = [];
    while(chars.length) {
      let n = Math.min(max,chars.length);
      if(n < chars.length) {
        for(let i=n-1;i>=Math.floor(max/2);i--) {
          if(/[.!?。！？;；\n\s]/u.test(chars[i])) {n=i+1;break;}
        }
      }
      const part = chars.splice(0,n).join('');
      if(part.trim()) out.push(part);
    }
    return out;
  }
  const eligible = t => !!t && t.studyTarget === 'Y' && t.topicId !== 'T0000';
  const stopped = () => new DOMException('Stopped','AbortError');
  class FreeTts {
    constructor() {
      this.settings=load(); this.seq=0; this.playing=false; this.topicId=''; this.expected='';
      this.worker=null; this.pending=null; this.workerId=0; this.audioContext=null;
      this.cancel=null; this.idleTimer=null; this.clips=new Map(); this.clipBytes=0;
      this.toggleBtn=$('ttsToggleBtn'); this.repeatBtn=$('ttsRepeatBtn'); this.status=$('ttsStatus');
      this.makeUi(); this.bind(); this.update(); this.sync(this.bridge()?.currentTopic());
    }
    bridge(){return window.peStudyNoteTtsBridge;}
    save(){try{localStorage.setItem(KEY,JSON.stringify(this.settings));}catch(_){}}
    makeUi(){
      // Legacy popup stays in the HTML, uninitialized and hidden.
      this.toggleBtn.setAttribute('aria-controls','freeTtsPanel');
      this.toggleBtn.title='짧게: 듣기/중지 · 길게: 음성 옵션 · Alt+↓';
      const b=document.createElement('button');
      b.id='freeTtsOptionsBtn'; b.type='button'; b.className='btn';
      b.textContent='음성 선택 ▾'; b.setAttribute('aria-haspopup','dialog');
      b.setAttribute('aria-controls','freeTtsPanel'); b.setAttribute('aria-expanded','false');
      this.repeatBtn.after(b); this.optionsBtn=b;
      const p=document.createElement('dialog');
      p.id='freeTtsPanel'; p.setAttribute('aria-label','무료 음성 옵션');
      p.style.cssText='box-sizing:border-box;width:min(430px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;border:1px solid #cbd5e1;border-radius:12px;padding:16px;color:#0f172a;background:#fff;z-index:10000';
      p.innerHTML='<div class="tts-panel-title"><strong>무료 음성 옵션</strong><button id="freeTtsClose" class="btn" type="button">✕ 닫기</button></div>'+
        '<div class="tts-settings-grid"><label>목소리<select id="freeTtsVoice"><option value="default">브라우저 기본 음성 (로컬)</option>'+
        ['M','F'].map(g=>'<optgroup label="Supertonic 3 · '+(g==='M'?'남성':'여성')+'">'+voiceIds.filter(v=>v.startsWith(g)).map(v=>'<option value="'+v+'">'+(g==='M'?'남성':'여성')+' '+v+'</option>').join('')+'</optgroup>').join('')+
        '</select></label><label>재생 모드<select id="freeTtsMode"><option value="one">현재 토픽만</option><option value="continuous">검색 목록 연속 읽기</option></select></label>'+
        '<label>읽기 속도<select id="freeTtsRate">'+[0.85,1,1.15,1.25].map(n=>'<option value="'+n+'">'+n+'배</option>').join('')+'</select></label>'+
        '<label>다음 토픽 회상 시간<select id="freeTtsGap">'+[0,3,5].map(n=>'<option value="'+n+'">'+n+'초</option>').join('')+'</select></label></div>'+
        '<p class="tts-help">기본 음성은 기기에 설치된 로컬 음성만 사용합니다. Supertonic 3 최초 재생 시 약 400MB 모델과 실행 파일을 다운로드합니다. 모바일에서는 Wi-Fi 사용을 권장합니다. 합성은 기기에서 수행하며 기존 클라우드 음성 API를 호출하지 않습니다.</p>'+
        '<div class="tts-field-title">읽기 항목 · 토픽명은 항상 읽습니다.</div><div class="tts-field-grid">'+
        FIELDS.slice(1).map(([k,,label])=>'<label><input type="checkbox" id="freeTtsField-'+k+'"> '+label+'</label>').join('')+
        '</div><div class="tts-panel-actions"><button class="btn" type="button" id="freeTtsAll">전체 선택</button><button class="btn" type="button" id="freeTtsNone">전체 해제</button><button class="btn" type="button" id="freeTtsDefault">기본 음성</button><button class="btn" type="button" id="freeTtsDelete">AI 모델 삭제</button></div>'+
        '<p class="tts-help" id="freeTtsModelStatus" role="status" aria-live="polite"></p>'+
        '<p class="tts-help"><a href="./tts/free-local/SUPERTONIC-MODEL-LICENSE.txt" target="_blank" rel="noopener">Supertonic 모델 이용조건 (OpenRAIL-M)</a> · <a href="./tts/free-local/SUPERTONIC-CODE-LICENSE.txt" target="_blank" rel="noopener">코드 MIT</a></p>';
      document.body.append(p); this.panel=p;
      this.syncOptions();
    }
    syncOptions(){
      for(const [id,k] of [['freeTtsVoice','voice'],['freeTtsMode','mode'],['freeTtsRate','rate'],['freeTtsGap','gap']]) $(id).value=String(this.settings[k]);
      for(const [k] of FIELDS.slice(1)) $('freeTtsField-'+k).checked=this.settings.fields[k];
      $('freeTtsModelStatus').textContent=this.settings.voice==='default'?'현재: 브라우저 기본 음성':'현재: Supertonic 3 '+this.settings.voice;
    }
    open(){if(!this.panel.open){this.panel.showModal();this.optionsBtn.setAttribute('aria-expanded','true');this.toggleBtn.setAttribute('aria-expanded','true');}}
    close(){if(this.panel.open)this.panel.close();}
    changed(){if(this.playing)this.stop('음성 옵션을 변경하여 재생을 중지했습니다.');this.save();this.syncOptions();this.update();}
    bind(){
      this.optionsBtn.addEventListener('click',()=>this.open());
      $('freeTtsClose').addEventListener('click',()=>this.close());
      this.panel.addEventListener('close',()=>{this.optionsBtn.setAttribute('aria-expanded','false');this.toggleBtn.setAttribute('aria-expanded','false');});
      let timer, long=false, x=0,y=0;
      const cancelHold=()=>{clearTimeout(timer);timer=null;};
      this.toggleBtn.addEventListener('pointerdown',e=>{if(e.button!==0)return;long=false;x=e.clientX;y=e.clientY;cancelHold();timer=setTimeout(()=>{long=true;this.open();},550);});
      this.toggleBtn.addEventListener('pointermove',e=>{if(Math.hypot(e.clientX-x,e.clientY-y)>12)cancelHold();});
      for(const name of ['pointerup','pointercancel','pointerleave'])this.toggleBtn.addEventListener(name,cancelHold);
      this.toggleBtn.addEventListener('contextmenu',e=>e.preventDefault());
      this.toggleBtn.addEventListener('keydown',e=>{if(e.altKey&&e.key==='ArrowDown'){e.preventDefault();this.open();}});
      this.toggleBtn.addEventListener('click',()=>{if(long){long=false;return;} if(this.playing)this.stop('음성 재생을 중지했습니다.');else void this.start();});
      this.repeatBtn.addEventListener('click',()=>{this.settings.repeat=this.settings.repeat===1?2:1;this.changed();this.update('토픽당 '+this.settings.repeat+'회 읽기');});
      for(const [id,k,numeric] of [['freeTtsVoice','voice',false],['freeTtsMode','mode',false],['freeTtsRate','rate',true],['freeTtsGap','gap',true]]) $(id).addEventListener('change',e=>{this.settings[k]=numeric?Number(e.target.value):e.target.value;this.changed();});
      for(const [k] of FIELDS.slice(1)) $('freeTtsField-'+k).addEventListener('change',e=>{this.settings.fields[k]=e.target.checked;this.changed();});
      for(const [id,value] of [['freeTtsAll',true],['freeTtsNone',false]]) $(id).addEventListener('click',()=>{for(const [k] of FIELDS.slice(1))this.settings.fields[k]=value;this.changed();});
      $('freeTtsDefault').addEventListener('click',()=>{this.settings.voice='default';this.changed();});
      $('freeTtsDelete').addEventListener('click',async()=>{this.stop('음성 재생 중지');this.dropWorker();this.clips.clear();this.clipBytes=0;try{await caches.delete(MODEL_CACHE);await caches.delete('pe-free-tts-runtime-ort-1.31.1');$('freeTtsModelStatus').textContent='이 기기의 AI 모델 캐시를 삭제했습니다. 다음 재생 시 다시 받습니다.';}catch(_){$('freeTtsModelStatus').textContent='모델 캐시 삭제에 실패했습니다.';}});
      window.addEventListener('pagehide',()=>{this.stop();this.dropWorker();this.clips.clear();this.clipBytes=0;});
    }
    sync(topic){
      const visible=eligible(topic);
      for(const el of [this.toggleBtn,this.repeatBtn,this.optionsBtn,this.status])el.classList.toggle('hidden',!visible);
      if(!visible)this.close();
    }
    update(message){
      this.toggleBtn.textContent=this.playing?'■ 중지':'🔊 듣기';
      this.toggleBtn.classList.toggle('tts-playing',this.playing);
      this.toggleBtn.setAttribute('aria-pressed',String(this.playing));
      this.toggleBtn.setAttribute('aria-label',(this.playing?'무료 음성 중지':'무료 음성 듣기')+', 길게 누르면 옵션');
      this.repeatBtn.textContent='↻ '+this.settings.repeat+'회';
      this.repeatBtn.setAttribute('aria-pressed',String(this.settings.repeat===2));
      this.repeatBtn.setAttribute('aria-label','토픽당 '+this.settings.repeat+'회 읽기, 누르면 전환');
      this.optionsBtn.textContent=(this.settings.voice==='default'?'기본 음성':'AI '+this.settings.voice)+' ▾';
      if(message!==undefined)this.status.textContent=message;
      else if(!this.playing)this.status.textContent='무료 음성 대기 중';
    }
    onTopicChanged(id){
      const automatic=this.expected===id;this.expected='';
      if(this.playing&&!automatic&&id!==this.topicId)this.stop('다른 토픽을 선택하여 재생을 중지했습니다.');
      this.sync(this.bridge()?.getTopicById(id));
    }
    onFilterChanged(){if(this.playing)this.stop('검색 또는 필터 변경으로 재생을 중지했습니다.');}
    clearMark(){this.marked?.classList.remove('tts-reading-highlight');this.marked=null;}
    mark(field){this.clearMark();const el=$(field[3]);this.marked=field[0]==='topic'?el:el?.closest('.study-card');this.marked?.classList.add('tts-reading-highlight');if(field[0]!=='topic'&&document.visibilityState!=='hidden')this.marked?.scrollIntoView({behavior:'smooth',block:'nearest'});}
    check(seq){if(seq!==this.seq||!this.playing)throw stopped();}
    dropWorker(){
      clearTimeout(this.idleTimer); this.worker?.terminate();this.worker=null;this.provider=null;
      const p=this.pending;this.pending=null;if(p){clearTimeout(p.timer);p.reject(stopped());}
    }
    stop(message='음성 재생을 중지했습니다.'){
      ++this.seq;this.playing=false;this.expected='';this.topicId='';
      const cancel=this.cancel;this.cancel=null;cancel?.();
      if(this.pending)this.dropWorker();
      try{this.audioContext?.close().catch(()=>{});}catch(_){} this.audioContext=null;
      this.clearMark();this.update(message);
      if(this.worker){clearTimeout(this.idleTimer);this.idleTimer=setTimeout(()=>this.dropWorker(),90000);}
    }
    wait(ms,seq){this.check(seq);return new Promise((resolve,reject)=>{const t=setTimeout(()=>{this.cancel=null;resolve();},ms);this.cancel=()=>{clearTimeout(t);reject(stopped());};});}
    async localVoice(){
      const synth=window.speechSynthesis;
      if(!synth||!window.SpeechSynthesisUtterance)throw new Error('이 브라우저는 기본 TTS를 지원하지 않습니다.');
      let voices=synth.getVoices();
      if(!voices.length)voices=await new Promise(resolve=>{const f=()=>{clearTimeout(t);synth.removeEventListener('voiceschanged',f);resolve(synth.getVoices());};const t=setTimeout(f,1600);synth.addEventListener('voiceschanged',f,{once:true});});
      const local=voices.filter(v=>v.localService===true);
      const voice=local.find(v=>v.default)||local.find(v=>/^ko(?:-|$)/i.test(v.lang))||local[0];
      if(!voice)throw new Error('비용 없는 로컬 음성이 없습니다. 기기의 한국어 TTS 음성을 설치해 주세요.');
      return voice;
    }
    speak(text,rate,voice,seq){
      this.check(seq);
      return new Promise((resolve,reject)=>{
        const s=window.speechSynthesis,u=new SpeechSynthesisUtterance(text);u.voice=voice;u.lang=voice.lang;u.rate=rate;
        let done=false;
        const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);this.cancel=null;u.onend=u.onerror=null;error?reject(error):resolve();};
        const timer=setTimeout(()=>{finish(new Error('기본 음성 응답 시간 초과'));s.cancel();},90000);
        this.cancel=()=>{finish(stopped());s.cancel();};u.onend=()=>finish();u.onerror=e=>finish(new Error('기본 음성 오류: '+e.error));
        try{s.speak(u);}catch(e){finish(e);}
      });
    }
    async initAudio(){
      const C=window.AudioContext||window.webkitAudioContext;
      if(!C)throw new Error('Web Audio 미지원');
      this.audioContext=new C(); const context=this.audioContext; let timer; try{await Promise.race([context.resume(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Audio output activation timeout')),3000);})]);}finally{clearTimeout(timer);}
    }
    request(text,voice,rate,ep,seq){
      this.check(seq);clearTimeout(this.idleTimer);
      if(this.worker&&this.provider!==ep)this.dropWorker();
      if(!this.worker){
        const worker=new Worker(new URL('supertonic-worker.mjs',BASE),{type:'module'});this.worker=worker;this.provider=ep;
        worker.onmessage=({data:m})=>{
          if(this.worker!==worker)return;
          const p=this.pending;if(!p||p.id!==m.id)return;
          if(m.type==='progress'){const pct=Math.floor(m.done/m.total*100);this.update((m.hit?'모델 캐시 확인':'모델 다운로드')+' '+m.path.split('/').pop()+' '+pct+'%'+(m.warning?' · 저장 공간 부족, 이번 재생만 사용':''));return;}
          if(m.type==='stage'){this.update(m.message);return;}
          clearTimeout(p.timer);this.pending=null;
          if(m.type==='audio')p.resolve(m);else p.reject(new Error(m.message||'AI 합성 실패'));
        };
        worker.onerror=e=>{if(this.worker!==worker)return;const p=this.pending;this.pending=null;if(p){clearTimeout(p.timer);p.reject(new Error(e.message||'AI Worker 오류'));}this.dropWorker();};
      }
      return new Promise((resolve,reject)=>{
        const id=++this.workerId;
        const timer=setTimeout(()=>{this.pending=null;this.dropWorker();reject(new Error('AI 모델 응답 시간 초과'));},600000);
        this.pending={id,resolve,reject,timer};
        try{this.worker.postMessage({type:'synthesize',id,text,voice,rate,ep});}catch(e){clearTimeout(timer);this.pending=null;reject(e);}
      });
    }
    async synth(text,settings,seq){
      const key=JSON.stringify([settings.voice,settings.rate,text]);
      if(this.clips.has(key))return this.clips.get(key);
      let ep=this.provider||((navigator.gpu && !/iPhone|iPad|iPod/i.test(navigator.userAgent))?'webgpu':'wasm');
      let data;
      try{data=await this.request(text,settings.voice,settings.rate,ep,seq);}
      catch(e){this.check(seq);this.dropWorker();if(ep!=='webgpu')throw e;this.update('WebGPU 실행 실패 · WASM으로 다시 시도');data=await this.request(text,settings.voice,settings.rate,'wasm',seq);}
      this.check(seq);
      const bytes=data.samples.byteLength;
      while(this.clipBytes+bytes>64*1024*1024&&this.clips.size){const first=this.clips.keys().next().value;this.clipBytes-=this.clips.get(first).samples.byteLength;this.clips.delete(first);}
      if(bytes<=64*1024*1024){this.clips.set(key,data);this.clipBytes+=bytes;}
      return data;
    }
    playAudio(data,seq){
      this.check(seq);
      const ctx=this.audioContext;if(!ctx||ctx.state!=='running')throw new Error('음성 출력이 차단되었습니다. 다시 듣기를 눌러 주세요.');
      const buffer=ctx.createBuffer(1,data.samples.length,data.rate);buffer.copyToChannel(data.samples,0);
      return new Promise((resolve,reject)=>{
        const node=ctx.createBufferSource();node.buffer=buffer;node.connect(ctx.destination);
        let done=false;
        const finish=e=>{if(done)return;done=true;clearTimeout(timer);this.cancel=null;node.onended=null;node.disconnect();e?reject(e):resolve();};
        const timer=setTimeout(()=>{try{node.stop();}catch(_){}finish(new Error('음성 출력 시간 초과'));},(buffer.duration+15)*1000);
        node.onended=()=>finish();this.cancel=()=>{try{node.stop();}catch(_){}finish(stopped());};
        try{node.start();}catch(e){finish(e);}
      });
    }
    async start(){
      const bridge=this.bridge(), current=bridge?.currentTopic();
      if(!eligible(current)){this.update('학습대상 토픽을 선택해 주세요.');return;}
      const options=JSON.parse(JSON.stringify(this.settings));
      const ids=bridge.filteredTopicIds()||[], at=ids.indexOf(current.topicId);
      if(at<0){this.update('현재 토픽이 검색 목록에 없습니다.');return;}
      const playlist=(options.mode==='one'?[current.topicId]:ids.slice(at)).filter(id=>eligible(bridge.getTopicById(id)));
      const seq=++this.seq;this.playing=true;this.topicId=current.topicId;this.update('무료 음성 준비 중');
      let engine=options.voice, voice, fallback=false, fallbackReason='';
      try{
        if(engine!=='default'){
          try{await this.initAudio();}catch(e){this.check(seq);engine='default';fallback=true;fallbackReason=String(e.message||e).slice(0,100);}
        }
        if(engine==='default')voice=await this.localVoice();
        this.check(seq);
        for(let i=0;i<playlist.length;i++){
          const topic=bridge.getTopicById(playlist[i]);if(!eligible(topic))continue;if(!String(topic.topicName??'').trim())throw new Error('토픽명이 비어 있어 음성을 재생할 수 없습니다.');
          this.check(seq);
          if(bridge.currentTopic()?.topicId!==topic.topicId){
            if(!['imageViewerModal','mediaViewerModal','referencePdfViewerModal','manageModal'].every(id=>!$(id)||$(id).classList.contains('hidden')))throw new Error('뷰어 또는 관리 화면이 열려 있어 자동 이동을 중지했습니다.');
            this.expected=topic.topicId;this.topicId=topic.topicId;bridge.selectTopic(topic.topicId);this.expected='';
          }
          for(let pass=0;pass<options.repeat;pass++){
            for(const field of FIELDS){
              if(field[0]!=='topic'&&!options.fields[field[0]])continue;
              for(const text of chunks(topic[field[1]])){
                this.check(seq);this.mark(field);
                const label=topic.topicName+' · '+field[2]+' ('+(pass+1)+'/'+options.repeat+')';
                this.update((fallback?'AI 실패 → 무료 기본 음성 · ':'')+label);
                if(engine!=='default'){
                  try{const data=await this.synth(text,options,seq);this.check(seq);this.update(label+' · AI '+options.voice);await this.playAudio(data,seq);continue;}
                  catch(e){this.check(seq);this.dropWorker();engine='default';fallback=true;fallbackReason=String(e.message||e).slice(0,100);this.update('AI 음성 실패 → 무료 기본 음성으로 전환: '+fallbackReason);voice=await this.localVoice();}
                }
                await this.speak(text,options.rate,voice,seq);
              }
            }
          }
          this.clearMark();
          if(i<playlist.length-1)await this.wait(options.gap*1000,seq);
        }
        if(seq===this.seq)this.stop('읽기 완료 · '+playlist.length+'개 토픽'+(fallback?' (일부 기본 음성 대체: '+fallbackReason+')':''));
      }catch(e){if(seq===this.seq)this.stop('무료 음성 오류: '+String(e.message||e).slice(0,180));}
    }
  }
  function init(){if(!window.peStudyNoteTTS&&$('ttsToggleBtn')&&$('ttsRepeatBtn'))window.peStudyNoteTTS=new FreeTts();}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
