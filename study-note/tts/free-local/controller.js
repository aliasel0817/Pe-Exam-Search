/* Local-only Study Note TTS. Legacy MP3 controller is not loaded here. */
(function () {
  'use strict';
  // Build a read-only speech plan. Every segment is a slice of the exact raw
  // text; pauses are control metadata, never inserted into the source.
  const PAUSE_DEFAULTS=Object.freeze({smartPauses:true,pauseSentence:300,pauseItem:600,pauseParagraph:800,pauseField:1000});
  const PAUSE_VALUES=Object.freeze([0,200,300,400,500,600,800,1000,1500,2000]);
  const PAUSE_FIELDS=[['freeTtsPauseSentence','pauseSentence','문장 사이'],['freeTtsPauseItem','pauseItem','목록 항목 사이'],['freeTtsPauseParagraph','pauseParagraph','문단 사이'],['freeTtsPauseField','pauseField','학습 항목 사이']];
  function pauseOptions(raw){
    const result={smartPauses:raw?.smartPauses!==false};
    for(const [,key] of PAUSE_FIELDS){
      const v=raw?.[key];
      result[key]=typeof v==='number'&&PAUSE_VALUES.includes(v)?v:PAUSE_DEFAULTS[key];
    }
    return result;
  }
  const KOREAN_MARKERS='가나다라마바사아자차카타파하';
  function markerValue(mark){
    const hierarchical=mark.match(/^(\d{1,3}(?:\.\d{1,3})+)\.(?=$)/);
    if(hierarchical){const parts=hierarchical[1].split('.');return ['hierarchy:'+parts.slice(0,-1).join('.'),Number(parts.at(-1))];}
    const v=mark.replace(/[().]/g,'');
    if(/^\d+$/.test(v))return ['number',Number(v)];
    if(/^[A-Za-z]$/.test(v))return [v===v.toUpperCase()?'upper':'lower',v.toLowerCase().charCodeAt(0)-96];
    if(KOREAN_MARKERS.includes(v))return ['hangul',KOREAN_MARKERS.indexOf(v)+1];
    const n=v.codePointAt(0);
    if(n>=0x2460&&n<=0x2473)return ['circle',n-0x245f];
    if(n>=0x3251&&n<=0x325f)return ['circle',n-0x323c];
    if(n>=0x32b1&&n<=0x32bf)return ['circle',n-0x328d];
    return ['other',0];
  }
  function listMarkers(line){
    const out=[];
    const re=/(^|[ \t])((?:\*\*|__)?(\d{1,3}(?:\.\d{1,3}){1,4}\.|\d{1,3}[.)]|\(\d{1,3}\)|[A-Za-z가나다라마바사아자차카타파하][.)]|\([A-Za-z가나다라마바사아자차카타파하]\)|[①-⑳㉑-㉟㊱-㊿])(?:\*\*|__)?)(?=[ \t]+\S|[^\s\d])/gu;
    for(const m of line.matchAll(re)){
      const start=m.index+m[1].length, end=start+m[2].length;
      const [type,value]=markerValue(m[3]);
      // A dot without a following space is a decimal, filename or version,
      // not a numbered list. Circled numerals alone may touch the label.
      if(type!=='circle'&&!/^(?:[ \t]+\S|[가-힣])/.test(line.slice(end)))continue;
      if(type==='circle'&&/^[ \t]*[①-⑳㉑-㉟㊱-㊿]/u.test(line.slice(end)))continue;
      if(value<1)continue;
      out.push({start,end,type,value,mark:m[3]});
    }
    // Circled sequential labels can also be authored without spaces.
    for(const m of line.matchAll(/[①-⑳㉑-㉟㊱-㊿](?=[ \t]*[^\s①-⑳㉑-㉟㊱-㊿])/gu)){
      const start=m.index;
      if(out.some(x=>x.start===start||start>x.start&&start<x.end))continue;
      const [type,value]=markerValue(m[0]);out.push({start,end:start+1,type,value,mark:m[0]});
    }
    return out.sort((a,b)=>a.start-b.start);
  }
  function isHeading(line){
    const value=line.trim();
    if(!value||value.length>90)return false;
    if(/^#{1,6}[ \t]+\S/.test(value))return true;
    if(/^(?:\*\*|__)[^.!?。！？\r\n]{1,72}(?:\*\*|__)$/.test(value))return true;
    return /[:：](?:\*\*|__)?$/.test(value)&&!/[=＝;；]/.test(value);
  }
  function protectedText(source){
    const mask=new Uint8Array(source.length);
    const ranges=[
      /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"\x60]+/giu,
      /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu,
      /\x60{3}[\s\S]*?(?:\x60{3}|$)|~~~[\s\S]*?(?:~~~|$)/gu,
      /\x60[^\x60\r\n]*\x60/gu,
      /\\\([\s\S]*?(?:\\\)|$)|\\\[[\s\S]*?(?:\\\]|$)|\$\$[\s\S]*?(?:\$\$|$)|\$[^$\r\n]+\$/gu,
      /(?:\b[A-Za-z]\.){2,}|\b(?:e\.g\.|i\.e\.|etc\.|vs\.|Dr\.|Mr\.|Mrs\.|Ms\.|Prof\.|No\.|Fig\.|Eq\.|ver\.|Vol\.|pp?\.)/giu,
      /\b(?:19|20)\d{2}\.[ \t]*\d{1,2}\.[ \t]*\d{1,2}\.?/gu
    ];
    for(const re of ranges)for(const m of source.matchAll(re))mask.fill(1,m.index,m.index+m[0].length);
    // Protect nested parentheses, brackets, braces (including formulas and
    // bilingual acronyms). Unclosed groups are deliberately fail-closed.
    const pairs={'(':')','[':']','{':'}','（':'）','［':'］','｛':'｝'};
    const stack=[];
    for(let i=0;i<source.length;i++){
      if(mask[i])continue;
      const ch=source[i];
      if(pairs[ch])stack.push({start:i,close:pairs[ch]});
      else if(stack.length&&ch===stack[stack.length-1].close){
        const open=stack.pop();
        if(!stack.length)mask.fill(1,open.start,i+1);
      }
    }
    if(stack.length)mask.fill(1,stack[0].start);
    return mask;
  }
  function buildSpeechPlan(value,rawOptions={},displayItems=null,max=110){
    const source=String(value??'');
    if(!source)return [];
    const opts=pauseOptions(rawOptions);
    const limit=Math.max(1,Math.min(110,Math.floor(Number(max)||110)));
    const mask=protectedText(source);
    const inside=pos=>pos>0&&pos<source.length&&mask[pos-1]&&mask[pos];
    const boundaries=new Map();
    const priority={sentence:1,item:2,heading:3,paragraph:4};
    const ms={sentence:opts.pauseSentence,item:opts.pauseItem,heading:Math.min(opts.pauseItem,400),paragraph:opts.pauseParagraph};
    const first=source.search(/\S/u);
    const last=source.search(/\s*$/u);
    function add(pos,kind){
      while(pos<source.length&&/\s/u.test(source[pos]))pos++;
      if(first<0||pos<=first||pos>=last||inside(pos))return;
      const old=boundaries.get(pos);
      if(!old||priority[kind]>priority[old])boundaries.set(pos,kind);
    }
    const markerDots=new Set();
    let previous=null, blank=false;
    // Logical lines, retaining CRLF and authored indentation in raw slices.
    for(const match of source.matchAll(/[^\r\n]+|\r\n|\r|\n/gu)){
      const line=match[0], start=match.index;
      if(/^[\r\n]+$/.test(line))continue;
      if(!line.trim())continue;
      const indent=(line.match(/^[ \t]*/)||[''])[0].length;
      const candidates=listMarkers(line).filter(m=>!inside(start+m.start));
      const initial=candidates.find(m=>m.start===indent);
      const bullet=/^[ \t]*(?:[-+*][ \t]+|[•▪◦●○◆◇▶▸※][ \t]*)\S/u.test(line);
      const item=!!initial||bullet;
      const heading=isHeading(line);
      if(previous){
        const gap=source.slice(previous.end,start);
        blank=(gap.match(/\r\n|\r|\n/g)||[]).length>1;
        const wrapped=!item&&previous.item&&indent>previous.indent&&!/[.!?。！？]$/.test(previous.line.trim());
        const continuation=/[,，·=＝+*/^×÷→←≤≥]$/.test(previous.line.trim())||/^[ \t]*[=＝+*/^×÷→←≤≥]/.test(line);
        if(previous.heading)add(start,'heading');
        else if(blank)add(start,'paragraph');
        else if(item)add(start,'item');
        else if(!wrapped&&!continuation)add(start,'sentence');
      }
      // Number punctuation is never a sentence boundary. Inline numbered
      // lists are accepted only from a line-start/heading anchor and an
      // ascending same-family sequence. Ambiguous prose numbers stay intact.
      for(const m of candidates){
        if(m.mark.endsWith('.'))markerDots.add(start+m.start+line.slice(m.start,m.end).lastIndexOf('.'));
      }
      for(let a=0;a<candidates.length;a++){
        const anchor=candidates[a], prefix=line.slice(0,anchor.start);
        const headed=anchor.value===1&&isHeading(prefix);
        if(anchor.start!==indent&&!headed)continue;
        let expected=anchor.value+1, next=[];
        for(let b=a+1;b<candidates.length;b++){
          const m=candidates[b];
          if(m.type!==anchor.type||m.value!==expected)continue;
          // Avoid treating a naked numeric expression following a number
          // as the next label (e.g. a date or spaced decimal notation).
          if(/^[ \t]+\d+(?:[ \t]+|[.)%]|$)/u.test(line.slice(m.end)))continue;
          next.push(m);expected++;
        }
        if(headed&&next.length)add(start+anchor.start,'heading');
        for(const m of next)add(start+m.start,'item');
      }
      previous={line,end:start+line.length,heading,item,indent};
    }
    if(opts.smartPauses){
      for(const m of source.matchAll(/[.!?。！？]+(?:["'”’」』]|\*\*|__)?(?=\s|$)|[。！？]+/gu)){
        const at=m.index,end=at+m[0].length;
        if(mask[at]||markerDots.has(at)||inside(end))continue;
        // Ignore isolated enumeration/number dots even when a sequence
        // cannot be proven. Explicit newline boundaries still work.
        if(m[0]==='.'&&/(?:^|\s)\d{1,3}$/.test(source.slice(Math.max(0,at-5),at)))continue;
        add(end,'sentence');
      }
      // Use only exact, reversible lists already accepted by the production
      // display formatter (spaced middle-dots / short noun lists). No
      // translations, rewritten labels, or naked commas become boundaries.
      if(Array.isArray(displayItems)&&displayItems.length>1&&!/[\r\n]/.test(source)){
        const cuts=[];let cursor=0,valid=true;
        for(let i=0;i<displayItems.length;i++){
          const item=displayItems[i];
          if(typeof item!=='string'||!item.trim()){valid=false;break;}
          const at=source.indexOf(item,cursor);
          const sep=at<0?'':source.slice(cursor,at);
          if(at<0||!(i===0?/^\s*$/:/^\s*(?:·|,)\s*$/).test(sep)||inside(at)){valid=false;break;}
          if(i>0)cuts.push(at);
          cursor=at+item.length;
        }
        if(valid&&!source.slice(cursor).trim()){
          // Outside a protected group, an equation may use a spaced dot.
          const explicitEquation=/[=＝∑∫√]/u.test(source.replace(/[=＝∑∫√]/gu,(ch,at)=>mask[at]?' ':ch));
          if(!explicitEquation)for(const at of cuts)add(at,'item');
        }
      }
    }else boundaries.clear();
    // Chunk long ranges without adding artificial pauses. Prefer safe word
    // boundaries; a token longer than the engine limit must still be chunked.
    const result=[];
    let begin=0;
    const endPoints=[...boundaries.keys()].sort((a,b)=>a-b).concat(source.length);
    for(const end of endPoints){
      if(end<=begin)continue;
      const kind=boundaries.get(end)||'none';
      let pos=begin, lastSpoken=-1;
      while(pos<end){
        let cut=pos,count=0;
        while(cut<end&&count<limit){cut+=source.codePointAt(cut)>0xffff?2:1;count++;}
        if(cut<end){
          let best=0;
          for(let p=cut;p>pos;p--){
            if(/[\uDC00-\uDFFF]/u.test(source[p]||''))continue;
            if(!inside(p)&&/\s/u.test(source[p-1]||'')&&!markerDots.has(p-2)){best=p;break;}
          }
          if(best>pos)cut=best;
          else if(inside(cut)){
            for(let p=cut;p>pos;p--){
              if(!inside(p)&&!(/[\uDC00-\uDFFF]/u.test(source[p]||''))){cut=p;break;}
            }
          }
        }
        const part=source.slice(pos,cut);
        result.push({text:part,kind:'none',pauseAfter:0});
        if(part.trim())lastSpoken=result.length-1;
        pos=cut;
      }
      if(lastSpoken>=0&&kind!=='none'){
        result[lastSpoken].kind=kind;
        result[lastSpoken].pauseAfter=ms[kind];
      }
      begin=end;
    }
    return result;
  }
  const FIELDS = [
    ['topic','topicName','토픽명','detailTitle'],
    ['concept','concept','개념','detailConcept'],
    ['background','background','등장배경','detailBackground'],
    ['necessity','necessity','필요성','detailNecessity'],
    ['features','features','특징','detailFeatures'],
    ['components','technicalComponents','기술요소/구성요소','detailTechnicalComponents'],
    ['keywords','keywords','키워드','detailKeywords'],
    ['mnemonic','mnemonic','암기법','detailMnemonic'],
    ['related','relatedTopics','관련토픽','detailRelated']
  ];
  // A heading is separate speech metadata; never modify a topic field.
  function withFieldHeading(field,parts,options){
    if(field[0]==='topic'||!parts.length)return parts;
    const pauses=pauseOptions(options);
    return [{text:field[2],kind:'fieldHeading',pauseAfter:pauses.smartPauses?Math.min(pauses.pauseItem,400):0},...parts];
  }
  // The same pure planner is exercised by Node tests, without a DOM or network.
  if(typeof module==='object'&&module.exports&&typeof document==='undefined'){
    module.exports={buildSpeechPlan,pauseOptions,PAUSE_DEFAULTS,PAUSE_VALUES,FIELDS,withFieldHeading};return;
  }
  const BASE = new URL('./',document.currentScript.src);
  const KEY = 'peStudyNote.freeLocalTts.options.v1';
  const LEGACY = 'peStudyNote.aiTts.options.v1';
  const MODEL_CACHE = 'pe-free-tts-supertonic3-aafc6e32416a594460b32413efc49d7fe4ce6d46';
  const $ = id => document.getElementById(id);
  const voiceIds = ['default', ...['M','F'].flatMap(g=>Array.from({length:5},(_,i)=>g+(i+1)))];
  function load() {
    let raw = {}, migrated = false;
    try {
      const own = localStorage.getItem(KEY);
      migrated = own == null;
      raw = JSON.parse(own ?? localStorage.getItem(LEGACY) ?? '{}') || {};
    } catch (_) {}
    return {
      ...pauseOptions(migrated?{}:raw),
      voice:!migrated && voiceIds.includes(raw.voice) ? raw.voice : 'default',
      rate:[0.85,1,1.15,1.25].includes(Number(raw.rate)) ? Number(raw.rate) : 1,
      // Default to continuous, retaining the explicit choice made with the new toggle.
      continuousModeVersion:1, mode:raw.continuousModeVersion===1&&raw.mode==='one' ? 'one' : 'continuous',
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
      const continuous=document.createElement('button');
      continuous.id='freeTtsContinuousBtn'; continuous.type='button'; continuous.className='btn tts-repeat-btn';
      this.repeatBtn.after(continuous); this.continuousBtn=continuous;
      continuous.after(b); this.optionsBtn=b;
      const p=document.createElement('dialog');
      p.id='freeTtsPanel'; p.setAttribute('aria-label','무료 음성 옵션');
      p.style.cssText='box-sizing:border-box;width:min(430px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;border:1px solid #cbd5e1;border-radius:12px;padding:16px;color:#0f172a;background:#fff;z-index:10000';
      p.innerHTML='<div class="tts-panel-title"><strong>무료 음성 옵션</strong><button id="freeTtsClose" class="btn" type="button">✕ 닫기</button></div>'+
        '<div class="tts-settings-grid"><label>목소리<select id="freeTtsVoice"><option value="default">브라우저 기본 음성 (로컬)</option>'+
        ['M','F'].map(g=>'<optgroup label="Supertonic 3 · '+(g==='M'?'남성':'여성')+'">'+voiceIds.filter(v=>v.startsWith(g)).map(v=>'<option value="'+v+'">'+(g==='M'?'남성':'여성')+' '+v+'</option>').join('')+'</optgroup>').join('')+
        '</select></label><label>재생 모드<select id="freeTtsMode"><option value="one">현재 토픽만</option><option value="continuous">검색 목록 연속 읽기</option></select></label>'+
        '<label>읽기 속도<select id="freeTtsRate">'+[0.85,1,1.15,1.25].map(n=>'<option value="'+n+'">'+n+'배</option>').join('')+'</select></label>'+
        '<label>다음 토픽 회상 시간<select id="freeTtsGap">'+[0,3,5].map(n=>'<option value="'+n+'">'+n+'초</option>').join('')+'</select></label></div>'+
        '<div class="tts-field-title"><label><input id="freeTtsSmartPauses" type="checkbox"> 자동 문장 구분 및 쉬어 읽기</label></div>'+
        '<div class="tts-settings-grid">'+PAUSE_FIELDS.map(([id,key,label])=>'<label>'+label+'<select id="'+id+'">'+PAUSE_VALUES.map(ms=>'<option value="'+ms+'">'+(ms/1000).toFixed(1)+'초</option>').join('')+'</select></label>').join('')+'</div>'+
        '<p class="tts-help">번호·목록·문단 사이에 무음 시간을 넣습니다. 학습 원문은 바꾸지 않습니다. 소제목은 목록 시간의 최대 0.4초, 반복 전환은 학습 항목 시간을 사용합니다.</p>'+
        '<button class="btn" id="freeTtsPauseReset" type="button">쉬어 읽기 기본값 복원</button>'+
        '<p class="tts-help">기본 음성은 기기에 설치된 로컬 음성만 사용합니다. Supertonic 3 최초 재생 시 약 400MB 모델과 실행 파일을 다운로드합니다. 모바일에서는 Wi-Fi 사용을 권장합니다. 합성은 기기에서 수행하며 기존 클라우드 음성 API를 호출하지 않습니다.</p>'+
        '<div class="tts-field-title">읽기 항목 · 선택한 항목명과 본문을 읽습니다. 토픽명은 항상 읽습니다.</div><div class="tts-field-grid">'+
        FIELDS.slice(1).map(([k,,label])=>'<label><input type="checkbox" id="freeTtsField-'+k+'"> '+label+'</label>').join('')+
        '</div><div class="tts-panel-actions"><button class="btn" type="button" id="freeTtsAll">전체 선택</button><button class="btn" type="button" id="freeTtsNone">전체 해제</button><button class="btn" type="button" id="freeTtsDefault">기본 음성</button><button class="btn" type="button" id="freeTtsDelete">AI 모델 삭제</button></div>'+
        '<p class="tts-help" id="freeTtsModelStatus" role="status" aria-live="polite"></p>'+
        '<p class="tts-help"><a href="./tts/free-local/SUPERTONIC-MODEL-LICENSE.txt" target="_blank" rel="noopener">Supertonic 모델 이용조건 (OpenRAIL-M)</a> · <a href="./tts/free-local/SUPERTONIC-CODE-LICENSE.txt" target="_blank" rel="noopener">코드 MIT</a></p>';
      document.body.append(p); this.panel=p;
      this.syncOptions();
    }
    syncOptions(){
      for(const [id,k] of [['freeTtsVoice','voice'],['freeTtsMode','mode'],['freeTtsRate','rate'],['freeTtsGap','gap']]) $(id).value=String(this.settings[k]);
      $('freeTtsSmartPauses').checked=this.settings.smartPauses;
      for(const [id,key] of PAUSE_FIELDS){$(id).value=String(this.settings[key]);$(id).disabled=!this.settings.smartPauses;}
      for(const [k] of FIELDS.slice(1)) $('freeTtsField-'+k).checked=this.settings.fields[k];
      $('freeTtsModelStatus').textContent=this.settings.voice==='default'?'현재: 브라우저 기본 음성':'현재: Supertonic 3 '+this.settings.voice;
    }
    open(){if(!this.panel.open){this.panel.showModal();this.optionsBtn.setAttribute('aria-expanded','true');this.toggleBtn.setAttribute('aria-expanded','true');}}
    close(){if(this.panel.open)this.panel.close();}
    changed(){if(this.playing)this.stop('음성 옵션을 변경하여 재생을 중지했습니다.');this.save();this.syncOptions();this.update();}
    bind(){
      this.optionsBtn.addEventListener('click',()=>this.open());
      this.continuousBtn.addEventListener('click',()=>{
        this.settings.mode=this.settings.mode==='continuous'?'one':'continuous';
        this.changed(); this.update(this.settings.mode==='continuous'?'현재 검색결과 순서로 연속 듣기':'현재 토픽만 듣기');
      });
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
      $('freeTtsSmartPauses').addEventListener('change',e=>{this.settings.smartPauses=e.target.checked;this.changed();});
      for(const [id,key] of PAUSE_FIELDS)$(id).addEventListener('change',e=>{this.settings[key]=Number(e.target.value);this.changed();});
      $('freeTtsPauseReset').addEventListener('click',()=>{Object.assign(this.settings,PAUSE_DEFAULTS);this.changed();});
      for(const [k] of FIELDS.slice(1)) $('freeTtsField-'+k).addEventListener('change',e=>{this.settings.fields[k]=e.target.checked;this.changed();});
      for(const [id,value] of [['freeTtsAll',true],['freeTtsNone',false]]) $(id).addEventListener('click',()=>{for(const [k] of FIELDS.slice(1))this.settings.fields[k]=value;this.changed();});
      $('freeTtsDefault').addEventListener('click',()=>{this.settings.voice='default';this.changed();});
      $('freeTtsDelete').addEventListener('click',async()=>{this.stop('음성 재생 중지');this.dropWorker();this.clips.clear();this.clipBytes=0;try{await caches.delete(MODEL_CACHE);await caches.delete('pe-free-tts-runtime-ort-1.31.1');$('freeTtsModelStatus').textContent='이 기기의 AI 모델 캐시를 삭제했습니다. 다음 재생 시 다시 받습니다.';}catch(_){$('freeTtsModelStatus').textContent='모델 캐시 삭제에 실패했습니다.';}});
      window.addEventListener('pagehide',()=>{this.stop();this.dropWorker();this.clips.clear();this.clipBytes=0;});
    }
    sync(topic){
      const visible=eligible(topic);
      for(const el of [this.toggleBtn,this.repeatBtn,this.continuousBtn,this.optionsBtn,this.status])el.classList.toggle('hidden',!visible);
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
      this.continuousBtn.textContent=this.settings.mode==='continuous'?'연속 ON':'연속 OFF';
      this.continuousBtn.setAttribute('aria-pressed',String(this.settings.mode==='continuous'));
      this.continuousBtn.setAttribute('aria-label',this.settings.mode==='continuous'?'검색결과 연속 듣기 켜짐, 누르면 끄기':'현재 토픽만 듣기, 누르면 연속 듣기');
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
    speechParts(topic,field,options){
      const source=String(topic[field[1]]??'');
      if(!options.smartPauses)return withFieldHeading(field,chunks(source).map(text=>({text,kind:'none',pauseAfter:0})),options);
      let displayItems=null;
      // Reuse only the existing display formatter's accepted outer lists,
      // and then verify exact source slices before adding any pause.
      if(!/[\r\n]/.test(source)&&(field[0]==='components'||field[0]==='features')){
        try{
          if(typeof window.splitStudyItemsForDisplay==='function')displayItems=window.splitStudyItemsForDisplay(source);
          if(!displayItems&&field[0]==='features'&&typeof window.splitSimpleKoreanFeatureNamesForDisplay==='function')displayItems=window.splitSimpleKoreanFeatureNamesForDisplay(source);
        }catch(_){}
      }
      return withFieldHeading(field,buildSpeechPlan(source,options,displayItems).filter(part=>part.text.trim()),options);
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
          const readFields=FIELDS.filter(field=>field[0]==='topic'||options.fields[field[0]])
            .map(field=>({field,parts:this.speechParts(topic,field,options)})).filter(entry=>entry.parts.length);
          for(let pass=0;pass<options.repeat;pass++){
            for(let fi=0;fi<readFields.length;fi++){
              const {field,parts}=readFields[fi];
              for(let pi=0;pi<parts.length;pi++){
                const {text,pauseAfter}=parts[pi];
                this.check(seq);this.mark(field);
                const label=topic.topicName+' · '+field[2]+' ('+(pass+1)+'/'+options.repeat+')';
                this.update((fallback?'AI 실패 → 무료 기본 음성 · ':'')+label);
                let played=false;
                if(engine!=='default'){
                  try{const data=await this.synth(text,options,seq);this.check(seq);this.update(label+' · AI '+options.voice);await this.playAudio(data,seq);played=true;}
                  catch(e){this.check(seq);this.dropWorker();engine='default';fallback=true;fallbackReason=String(e.message||e).slice(0,100);this.update('AI 음성 실패 → 무료 기본 음성으로 전환: '+fallbackReason);voice=await this.localVoice();}
                }
                if(!played)await this.speak(text,options.rate,voice,seq);
                // Exactly one cancellable pause, after the audio has ended.
                // A hard length split never acquires a semantic pause.
                if(pi<parts.length-1&&pauseAfter>0)await this.wait(pauseAfter,seq);
              }
              if(options.smartPauses&&options.pauseField>0&&fi<readFields.length-1)await this.wait(options.pauseField,seq);
            }
            if(options.smartPauses&&options.pauseField>0&&pass<options.repeat-1)await this.wait(options.pauseField,seq);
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
