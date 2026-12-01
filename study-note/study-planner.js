/* Isolated study plan controller. Does not mutate MASTER or legacy learning records. */
(() => {
'use strict';
const DB='pe-study-planner-v1', PLAN='plans', PROGRESS='progress', PREF='peStudyPlanner.active.v1';
let db, loading=null, plans=[], active='', dayKey='', filter='all', group='all', search='', loaded=false, context=null;
// v2 defaults existing installations to 10 instead of keeping the old 20-topic preference.
const PAGE_SIZE_KEY='peStudyPlanner.pageSize.v2', PAGE_SIZES=[10,20,30,50];
let page=1, pageSize=Number(localStorage.getItem(PAGE_SIZE_KEY))||10;
let pendingExtension=null, pendingNewPlan=null, plannerLastResult=null, extensionBusy=false;
if(!PAGE_SIZES.includes(pageSize))pageSize=10;
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const openDb=()=>new Promise((resolve,reject)=>{const r=indexedDB.open(DB,2);r.onupgradeneeded=()=>{const d=r.result;const stores=[[PLAN,'id'],[PROGRESS,'key'],['syncMeta','key'],['pendingOps','id'],['syncConflicts','id'],['preSyncSnapshots','id']];for(const [name,key] of stores)if(!d.objectStoreNames.contains(name))d.createObjectStore(name,{keyPath:key});};r.onerror=()=>reject(r.error);r.onblocked=()=>console.warn('학습계획 DB v2 업그레이드 대기: 다른 탭을 닫고 다시 열어 주세요.');r.onsuccess=()=>resolve(r.result)});
function all(store){return new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function put(store,object){return new Promise((resolve,reject)=>{const r=db.transaction(store,'readwrite').objectStore(store).put(object);r.onsuccess=resolve;r.onerror=()=>reject(r.error)})}
function normalise(item){
 const raw=(item.plans||[item])[0]; const p=item.meta&&item.days?{id:'pe141-100d-2026',name:item.meta.plan||'제141회 정보관리기술사 100일 5회독',start:item.meta.start,end:item.meta.end,groups:item.groups||{},days:item.days.map(d=>({date:d.date,round:d.round,ids:d.topics.map(t=>t.id),groups:d.topics.map(t=>t.group)}))}:raw; const days=p?.days;
 if(!p?.id||!Array.isArray(days)||!days.length)throw Error('계획 ID 또는 일별 데이터가 없습니다.');
 const dates=new Set(),slots=new Set();
 let entries=0;
 for(const d of days){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||dates.has(d.date))throw Error('날짜 형식 또는 중복 날짜 오류: '+d.date);
  dates.add(d.date);
  if(!Array.isArray(d.ids)||!Array.isArray(d.groups)||d.ids.length!==d.groups.length)throw Error('토픽/그룹 수량 불일치: '+d.date);
  for(const id of d.ids){if(!/^T\d{4}$/.test(id))throw Error('통합ID 오류: '+id);const k=d.date+':'+id;if(slots.has(k))throw Error('같은 날 중복 토픽: '+k);slots.add(k);}
  entries+=d.ids.length;
 }
 return {...p,name:p.name||p.id,days,entries};
}
function initUi(){
 const tabs=document.querySelector('.learning-view-tabs');
 if(!tabs||tabs.querySelector('[data-learning-view="plan"]'))return;
 const t=document.createElement('button');t.className='btn';t.type='button';t.dataset.learningView='plan';t.textContent='오늘의 학습 · 계획';tabs.insertBefore(t,tabs.firstChild);
 const old=tabs.querySelector('[data-learning-view="today"]');if(old)old.textContent='오늘 학습한 기록';
 t.addEventListener('click',()=>{learningView='plan';learningPage=1;renderLearningDashboard()});
 const pane=document.createElement('section');pane.id='studyPlannerPanel';pane.className='hidden';pane.innerHTML=`
 <div class="planner-toolbar"><select id="plannerSelect" aria-label="학습계획 선택"></select><input id="plannerDate" type="date" aria-label="학습일 선택"><button type="button" id="plannerToday" class="btn">오늘</button><button type="button" id="plannerManage" class="btn" title="새 계획 등록, 작성 양식 다운로드, 회독별 진도 백업 및 복원" aria-controls="plannerManagement" aria-expanded="false">계획 추가 · 진도 관리</button></div>
 <div class="planner-toolbar planner-quick-add"><button id="plannerQuickAdd" type="button" class="btn primary" disabled aria-describedby="plannerQuickAddHint">신규 토픽 추가</button><span id="plannerQuickAddHint" class="planner-help" role="status" aria-live="polite">MASTER 확인 중</span></div>
 <div id="plannerStats" class="planner-stats"></div>
  <p id="plannerSyncStatus" class="planner-sync-state" role="status" aria-live="polite">학습계획은 아직 이 기기에만 저장됩니다.</p>
 <button type="button" id="plannerFirstSyncAction" class="btn" hidden>기존 기록·충돌 통합 관리</button>
 <details id="plannerManagement" class="planner-manager">
  <summary>학습계획 추가 · 진도 백업/복원 사용 안내</summary>
  <p id="plannerStorageExplanation" class="planner-local-info">신규 계획은 신뢰기기에서 자동 공유되며, 기존 기록의 병합·충돌은 전체 백업 및 최초 통합 승인 후 처리합니다. 오프라인에서 작성한 미전송 기록은 기기에 남으며, JSON 백업은 동기화와 별개의 안전장치입니다.</p>
  <p class="planner-help">위의 <strong>계획 추가 · 진도 관리</strong> 버튼으로 이 영역을 여닫습니다. ① 신규 토픽 남은 회독 편입 · ② 새 계획 자동 생성 · ③ CSV/JSON 등록 · ④ 진도 JSON 백업 · ⑤ 진도 복원 · ⑥ 최초 전체 백업·기기 간 통합을 각각 구분합니다. 일반 학습정보의 암기/미암기와 회독별 완료/다시보기 기록은 서로 다른 데이터입니다. MASTER 원문은 수정하지 않습니다.</p>

  <section class="planner-manage-section" aria-labelledby="plannerExtendTitle">
    <h4 id="plannerExtendTitle">① 기존 계획에 신규 토픽 자동 편입</h4>
    <p>현재 선택한 계획에 없는 MASTER 학습대상(Y) 토픽만 추가합니다. 오늘 이후 남은 회독마다 1회씩 학습량이 적은 날짜에 자동 배정합니다. 종료된 회독과 예비일, 기존 일정·진도는 그대로 둡니다. 최신 MASTER를 사용하려면 상단 MASTER 갱신을 실행하세요.</p>
    <div class="planner-toolbar"><label for="plannerExtendStart">편입 기준일 (자동 지정, 변경 가능)</label><input id="plannerExtendStart" type="date"><button id="plannerExtendCheck" class="btn" type="button">신규 토픽 확인 · 배정 미리보기</button></div>
    <p id="plannerExtendPreview" class="planner-help" role="status" aria-live="polite"></p>
    <div class="planner-manager-actions"><button id="plannerExtendApply" type="button" class="btn primary" disabled>신규 토픽 편입 확정</button><button id="plannerExtendCancel" type="button" class="btn">취소</button><button id="plannerPlanBackup" type="button" class="btn">선택 계획 JSON 백업</button></div>
  </section>
  <section class="planner-manage-section" aria-labelledby="plannerCreateTitle">
    <h4 id="plannerCreateTitle">② 새 학습계획 자동 생성</h4>
    <p>최신 MASTER와 학습 기간·회독 횟수로 별도 계획을 생성합니다. 기존 계획과 진도는 유지됩니다.</p>
    <div class="planner-toolbar"><label for="plannerCreateName">계획 이름</label><input id="plannerCreateName" maxlength="100" placeholder="예: 제142회 정보관리기술사 5회독"></div>
    <div class="planner-create-grid">
      <label>시작일<input id="plannerCreateStart" type="date"></label>
      <label>종료일<input id="plannerCreateEnd" type="date"></label>
      <label>회독 횟수<select id="plannerCreateRounds"><option value="3">3회독</option><option value="5" selected>5회독</option><option value="7">7회독</option></select></label>
      <label>학습 대상<select id="plannerCreateScope"><option value="target">MASTER 학습대상(Y)</option><option value="all">MASTER 전체</option><option value="selected">직접 통합ID 지정</option></select></label>
    </div>
    <label for="plannerCreateIds" id="plannerCreateIdsLabel" class="planner-file-label" hidden>토픽 통합ID (쉼표·세미콜론·공백으로 구분)</label>
    <textarea id="plannerCreateIds" rows="3" class="planner-create-ids" placeholder="예: T0001; T4069; T4070" hidden></textarea>
    <div class="planner-manager-actions"><button id="plannerCreatePreviewBtn" type="button" class="btn">자동 일정 미리보기</button><button id="plannerCreateApply" type="button" class="btn primary" disabled>새 학습계획 저장</button></div>
    <p id="plannerCreatePreview" class="planner-help" role="status" aria-live="polite"></p>
  </section>
  <section class="planner-manage-section" aria-labelledby="plannerImportTitle">
    <h4 id="plannerImportTitle">③ 파일로 새 학습계획 등록</h4>
    <p>먼저 아래의 <strong>CSV 작성 예제</strong>를 내려받으세요. Excel에서 행을 추가·수정하고 <strong>CSV UTF-8(.csv)</strong>로 저장한 후, 바로 아래의 <strong>학습계획 파일 선택</strong>으로 등록합니다. JSON 예제도 사용할 수 있습니다.</p>
    <div class="planner-manager-actions"><button type="button" id="plannerCsvSample" class="btn">CSV 작성 예제 다운로드</button><button type="button" id="plannerJsonSample" class="btn">JSON 예제 다운로드</button></div>
    <details class="planner-format-guide"><summary>작성 항목 · 입력 예시 자세히 보기</summary>
      <div class="planner-fields">
        <p><strong>planId</strong>: 영문·숫자·-·_로 만든 계획 고유 ID. 예: my-review-v1 (계획 수정본은 v2처럼 새 ID)</p>
        <p><strong>planName</strong>: 학습계획의 표시 이름. 예: 주말 보충 학습</p>
        <p><strong>date</strong>: 학습 날짜 YYYY-MM-DD. 예: 2026-10-24</p>
        <p><strong>round</strong>: 회독 번호(1 이상의 정수). 예: 1</p>
        <p><strong>groupCode</strong>: 직접 정한 그룹 코드. 예: A, B, G16</p>
        <p><strong>groupName</strong>: 그룹 설명. 예: SW 개발, 보안</p>
        <p><strong>topicId</strong>: 기존 MASTER의 통합ID. 예: T0692 (하나의 행에 토픽 하나씩 입력)</p>
      </div>
      <p>CSV 첫 행의 열 이름을 수정하지 마세요. 같은 계획의 모든 행은 planId와 planName이 같아야 하며, 동일 날짜에 동일 통합ID를 중복 등록할 수 없습니다. PDF나 XLSX는 직접 등록할 수 없습니다.</p>
    </details>
    <label for="plannerUpload" class="planner-file-label">학습계획 파일 선택 — 새 계획 등록용 (.csv / .json)</label>
    <input id="plannerUpload" type="file" accept=".csv,text/csv,.json,application/json" aria-label="새 학습계획 CSV 또는 JSON 파일 선택">
    <p class="planner-help">선택한 파일을 검사한 후 새 계획으로 추가하고 곧바로 선택합니다. 같은 ID의 기존 계획은 덮어쓰지 않으므로, 변경한 계획은 새 planId로 등록하세요.</p>
  </section>
  <section class="planner-manage-section" aria-labelledby="plannerBackupTitle">
    <h4 id="plannerBackupTitle">④ 진도 백업 — 이 기기의 학습 진행상태 저장</h4>
    <p>여기서 <strong>진도</strong>란 계획별·날짜별 토픽의 <strong>완료(기억함) / 다시보기</strong> 기록입니다. 이 버튼은 <strong>진도만 JSON으로 백업</strong>하며, 계획 파일이나 미전송 작업은 포함하지 않습니다. 기존 계획·진도·미전송·충돌을 모두 보관하려면 ⑥의 전체 백업을 사용하세요. 원본 MASTER나 Google Sheets 일반 학습정보를 내려받는 기능은 아닙니다.</p>
    <div class="planner-manager-actions"><button id="plannerExport" class="btn" type="button">진도 기록 백업 JSON 다운로드</button></div>
  </section>
  <section class="planner-manage-section" aria-labelledby="plannerRestoreTitle">
    <h4 id="plannerRestoreTitle">⑤ 진도 복원 — 전에 백업한 기록 불러오기</h4>
    <p>④에서 내려받은 <strong>study-plan-progress-backup.json</strong> 파일로 이 기기의 진도를 복원합니다. 기존 기록과 같은 키는 <strong>사용자 확인 후 덮어쓸 수 있으므로</strong> 주의하세요. ⑥의 전체 백업 안전 복원은 다르게 작동하여 기존 키를 덮어쓰지 않고 충돌로 보류합니다. 기기 간 동기화나 신규 계획 등록 파일과 구별하세요.</p>
    <label for="plannerRestore" class="planner-file-label">진도 백업 파일 선택 — 완료/다시보기 복원용 (.json)</label>
    <input id="plannerRestore" type="file" accept=".json,application/json" aria-label="기존 진도 백업 JSON 파일 선택하여 복원">
  </section>
  <p id="plannerNotice" class="planner-notice" role="status" aria-live="polite"></p>
</details>
 <div class="planner-toolbar"><input id="plannerSearch" type="search" placeholder="토픽명 또는 통합ID 검색" aria-label="계획 토픽 검색"><label for="plannerGroup" class="planner-control-label">학습 그룹</label><select id="plannerGroup" aria-label="오늘의 학습 그룹 선택"><option value="all">전체 그룹</option></select><select id="plannerFilter" aria-label="진도 필터"><option value="all">전체 상태</option><option value="todo">미완료</option><option value="done">완료</option><option value="miss">다시보기</option></select><label for="plannerPageSize" class="planner-size-label">페이지당</label><select id="plannerPageSize" aria-label="한 페이지에 표시할 토픽 수"><option value="10">10개</option><option value="20">20개</option><option value="30">30개</option><option value="50">50개</option></select></div>
 <div id="plannerGroups" class="planner-groups"></div>
 <nav id="plannerPager" class="learning-pager planner-pager hidden" aria-label="오늘의 학습 페이지 이동"><button id="plannerPrevPage" class="btn" type="button">← 이전</button><span class="pager-center"><input id="plannerPageInput" class="pager-page-input" type="number" min="1" value="1" inputmode="numeric" aria-label="오늘의 학습 현재 페이지"> / <span id="plannerTotalPages">1</span></span><button id="plannerNextPage" class="btn" type="button">다음 →</button><span id="plannerPageRange" class="pager-range" aria-live="polite">0건</span></nav>
`;
 document.querySelector('.learning-view-tabs').after(pane);
 const style=document.createElement('style');style.textContent=`
 #studyPlannerPanel{padding:12px 0}#studyPlannerPanel.hidden,#plannerFirstSyncAction[hidden]{display:none!important}.planner-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}.planner-toolbar input,.planner-toolbar select{font:inherit;min-height:36px;border:1px solid #dbe2ea;background:#fff;color:#172033;border-radius:8px;padding:6px 8px;max-width:100%}#plannerSelect,#plannerSearch{flex:1;min-width:175px}.planner-stats{background:#f1f5f9;padding:8px 10px;border-radius:8px;line-height:1.5;margin:8px 0;font-size:.8rem;color:#334155}.planner-group{border:1px solid #dbe2ea;border-radius:10px;margin:8px 0;overflow:hidden}.planner-group summary{cursor:pointer;padding:12px;background:#f8fafc;font-weight:600}.planner-topic{display:flex;width:100%;text-align:left;justify-content:space-between;gap:10px;padding:10px 12px;border:0;border-top:1px solid #e2e8f0;background:#fff;cursor:pointer;color:#172033}.planner-topic small{color:#64748b;display:block;margin-top:4px}.planner-local-info,.planner-sync-state{font-size:.8rem;line-height:1.5;color:#64748b;margin:8px 2px}.planner-size-label{color:var(--muted);font-size:.78rem;white-space:nowrap}.planner-pager{margin-top:14px;margin-bottom:12px}.planner-pager .btn{min-width:74px}.planner-pager .pager-range{font-size:.75rem}.planner-manager{margin:8px 0;padding:7px 10px;background:#f8fafc;border-radius:9px}.planner-manager>summary{font-size:.75rem;line-height:1.35;font-weight:600;color:#475569;cursor:pointer}.planner-manager:not([open]){margin-bottom:8px}.planner-manager:not([open])>:not(summary){display:none!important}.planner-manager input{display:block;max-width:100%;margin:12px 0}.planner-topic:hover{background:#eff6ff}
 #plannerGroup{flex:1 1 185px;min-width:135px;max-width:365px}
 .planner-create-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:10px 0}.planner-create-grid label{font-size:.78rem;font-weight:600;color:#475569}.planner-create-grid input,.planner-create-grid select{display:block;width:100%;margin-top:4px}.planner-create-ids{box-sizing:border-box;width:100%;font:inherit;font-size:.85rem;padding:8px;border:1px solid #dbe2ea;border-radius:8px}.planner-create-ids[hidden],#plannerCreateIdsLabel[hidden]{display:none}
 .planner-control-label{color:var(--muted);font-size:.8rem;white-space:nowrap}.planner-quick-add{gap:6px;margin:6px 0}.planner-quick-add .btn{white-space:normal;max-width:100%}.planner-quick-add .planner-help{margin:0;min-width:0;overflow-wrap:anywhere}
 .planner-manage-section{margin:12px 0;padding:12px;border:1px solid #dbe2ea;border-radius:9px;background:#fff}
 .planner-manage-section h4{margin:0 0 8px;color:#152238;font-size:.92rem}
 .planner-manage-section p,.planner-help{font-size:.8rem;line-height:1.55;color:#475569;margin:8px 0}
 .planner-manager-actions{display:flex;flex-wrap:wrap;gap:7px;margin:10px 0}
 .planner-file-label{display:block;font-size:.8rem;font-weight:700;line-height:1.5;margin:10px 0 5px}
 .planner-format-guide{font-size:.8rem;color:#475569;margin:10px 0}
 .planner-format-guide summary{font-weight:700;cursor:pointer}
 .planner-fields{background:#f8fafc;border-radius:8px;padding:6px 10px;margin-top:8px}
 .planner-notice{font-size:.83rem;font-weight:600;white-space:pre-wrap}
 @media(max-width:580px){#plannerGroup{flex:1 1 180px;max-width:100%}.planner-manage-section{padding:10px}.planner-manager-actions .btn{max-width:100%;white-space:normal;text-align:center}.planner-create-grid{grid-template-columns:1fr}}
 `;document.head.appendChild(style);
 $('plannerToday').onclick=()=>{page=1;group='all';dayKey=today();$('plannerDate').value=dayKey;render()};
 $('plannerDate').onchange=e=>{page=1;group='all';dayKey=e.target.value;render()};
 $('plannerSelect').onchange=e=>{page=1;group='all';active=e.target.value;localStorage.setItem(PREF,active);const plan=plans.find(p=>p.id===active);plannerResetExtension(plan);dayKey=plan.days.find(d=>d.date===today())?today():plan.days[0].date;render()};
 $('plannerSearch').oninput=e=>{page=1;search=e.target.value.trim().toLowerCase();render()};
 $('plannerGroup').onchange=e=>{page=1;group=e.target.value;render()};
 $('plannerFilter').onchange=e=>{page=1;filter=e.target.value;render()};
 $('plannerPageSize').value=String(pageSize);
 $('plannerPageSize').onchange=e=>{const value=Number(e.target.value);if(!PAGE_SIZES.includes(value))return;pageSize=value;page=1;localStorage.setItem(PAGE_SIZE_KEY,String(pageSize));render()};
 $('plannerPrevPage').onclick=()=>goToPlannerPage(page-1);
 $('plannerNextPage').onclick=()=>goToPlannerPage(page+1);
 $('plannerPageInput').onchange=e=>goToPlannerPage(e.target.value);
 $('plannerPageInput').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();goToPlannerPage(e.target.value);e.target.blur()}};
 $('plannerManage').onclick=()=>{
  const panel=$('plannerManagement');
  panel.open=!panel.open;
  $('plannerManage').setAttribute('aria-expanded',String(panel.open));
  if(panel.open)panel.scrollIntoView({block:'nearest',behavior:'smooth'});
 };
 $('plannerFirstSyncAction').onclick=()=>{
  const panel=$('plannerManagement');panel.open=true;
  $('plannerManage').setAttribute('aria-expanded','true');
  loadStage5FirstMigrationAddon();
  ($('plannerFirstSyncWizard')||panel).scrollIntoView({block:'nearest',behavior:'smooth'});
 };
 $('plannerManagement').addEventListener('toggle',()=>{
  $('plannerManage').setAttribute('aria-expanded',String($('plannerManagement').open));
 });
 $('plannerCsvSample').onclick=()=>download('학습계획_작성예제.csv',makeCsvExample(),'text/csv;charset=utf-8');
 $('plannerJsonSample').onclick=()=>download('학습계획_JSON_예제.json',JSON.stringify(makePlanExample(),null,2));
 $('plannerUpload').onchange=async e=>{
  const file=e.target.files?.[0];if(!file)return;
  try{
   const imported=await readPlanUpload(file);
   if(plans.some(x=>x.id===imported.id))throw Error('이미 등록된 planId ('+imported.id+')입니다. 기존 계획 보호를 위해 덮어쓰지 않습니다. 수정본은 새로운 planId(예: -v2)로 저장하세요.');
   const knownIds=new Set((typeof allTopics!=='undefined'?allTopics:[]).map(t=>t.topicId));
   const missing=[...new Set(imported.days.flatMap(d=>d.ids))].filter(id=>knownIds.size&&!knownIds.has(id));
   if(missing.length)throw Error('MASTER에 없는 통합ID '+missing.length+'개: '+missing.slice(0,8).join(', '));
   await (window.PEPlannerSyncClient?window.PEPlannerSyncClient.queuePlan(db,imported,undefined,{shareNew:true}):put(PLAN,imported));
   plans.push(imported);active=imported.id;page=1;group='all';
   localStorage.setItem(PREF,active);dayKey=imported.days[0].date;await render();
   $('plannerNotice').textContent='새 학습계획 "'+imported.name+'" 등록 완료: '+imported.entries+'건. 기존 계획·MASTER·학습기록은 변경하지 않았습니다.';
  }catch(err){$('plannerNotice').textContent='학습계획 파일 등록 실패: '+err.message}
  finally{e.target.value=''}
 };
 $('plannerExport').onclick=async()=>{
  try{
   const progress=await all(PROGRESS);
   download('study-plan-progress-backup.json',JSON.stringify({format:'study-planner-progress-v1',progress},null,2));
   $('plannerNotice').textContent='진도 '+progress.length+'건을 JSON 파일로 백업했습니다. 다른 기기에서는 먼저 해당 학습계획을 등록한 후 ⑤ 진도 복원에서 불러오세요.';
  }catch(err){$('plannerNotice').textContent='진도 백업 실패: '+err.message}
 };
 $('plannerRestore').onchange=async e=>{
  const file=e.target.files?.[0];if(!file)return;
  try{await restoreProgressUpload(file)}
  catch(err){$('plannerNotice').textContent='진도 백업 복원 실패: '+err.message}
  finally{e.target.value=''}
 };

 $('plannerExtendStart').value=today();
 $('plannerCreateStart').value=today();
 $('plannerCreateEnd').value=plannerAddDays(today(),99);
 const invalidateExtend=()=>plannerInvalidateExtension();
 const invalidateNewPlan=()=>{pendingNewPlan=null;$('plannerCreateApply').disabled=true;$('plannerCreatePreview').textContent='생성 전 일정을 미리보기로 확인하세요.'};
 $('plannerExtendStart').onchange=invalidateExtend;
 $('plannerExtendCancel').onclick=()=>{invalidateExtend();$('plannerManagement').open=false;$('plannerQuickAdd').focus();};
 $('plannerQuickAdd').onclick=()=>{
   const p=plans.find(x=>x.id===active);if(!p||extensionBusy)return;
   plannerResetExtension(p);$('plannerManagement').open=true;
   $('plannerExtendCheck').click();$('plannerExtendTitle').scrollIntoView({block:'nearest',behavior:'smooth'});
 };
 ['plannerCreateName','plannerCreateStart','plannerCreateEnd','plannerCreateRounds','plannerCreateScope','plannerCreateIds'].forEach(id=>{
   $(id).addEventListener('input',invalidateNewPlan);
   $(id).addEventListener('change',invalidateNewPlan);
 });
 $('plannerCreateScope').addEventListener('change',()=>{
   const show=$('plannerCreateScope').value==='selected';
   $('plannerCreateIds').hidden=!show;$('plannerCreateIdsLabel').hidden=!show;
 });
 invalidateExtend();invalidateNewPlan();
 $('plannerPlanBackup').onclick=()=>{
   const p=plans.find(x=>x.id===active);
   if(!p){$('plannerNotice').textContent='백업할 학습계획이 없습니다.';return}
   download('study-plan-'+p.id+'-'+today()+'-backup.json',JSON.stringify(p,null,2));
   $('plannerNotice').textContent='계획 JSON 백업 완료. 진도는 별도 「진도 기록 백업」으로 저장하세요.';
 };
 $('plannerExtendCheck').onclick=()=>{
   if(extensionBusy)return;
   try{
     const p=plans.find(x=>x.id===active);
     if(!p)throw Error('먼저 기존 학습계획을 선택하세요.');
     const topics=plannerMasterTopics();
     if(!topics.length)throw Error('MASTER가 비어 있습니다. 상단 MASTER 갱신을 먼저 실행하세요.');
     const pending=plannerMissingTopics(p,topics),start=$('plannerExtendStart').value;
     if(!pending.length){invalidateExtend();$('plannerExtendPreview').textContent='MASTER 학습대상(Y) 중 미편입 토픽이 없습니다.';return}
     const eligible=plannerExtensionDays(p,start);
     const rounds=[...new Set(eligible.map(d=>d.round))].sort((a,b)=>a-b);
     const result=plannerExtendPlan(p,pending,start,topics);
     const added=result.entries-p.days.reduce((n,d)=>n+d.ids.length,0);
     const first=result.days.find((d,i)=>d.ids.length>p.days[i].ids.length)?.date;
     pendingExtension={plan:result,previous:JSON.stringify(p),id:p.id,start,first,rounds,added,missingIds:pending.map(t=>t.topicId),masterSignature:plannerMasterSignature(topics)};
     $('plannerExtendPreview').textContent='신규 '+pending.length+'개 · 남은 '+rounds.length+'회독 ('+rounds.map(r=>r+'회독').join(', ')+') · 추가 '+added+'건 · 첫 배정 '+first+' · 예: '+pending.slice(0,4).map(t=>t.topicId+' '+t.topicName).join(', ')+' · 기존 일정·진도 유지';
     $('plannerExtendApply').disabled=false;
   }catch(error){invalidateExtend();$('plannerExtendPreview').textContent='미리보기 실패: '+error.message}
 };
 $('plannerExtendApply').onclick=async()=>{
   const pending=pendingExtension;if(!pending||extensionBusy)return;
   extensionBusy=true;$('plannerExtendApply').disabled=true;$('plannerExtendCheck').disabled=true;$('plannerQuickAdd').disabled=true;
   let saved=false;
   try{
     const p=plans.find(x=>x.id===active);
     if(!p||p.id!==pending.id||JSON.stringify(p)!==pending.previous)throw Error('계획이 변경되어 미리보기를 다시 해야 합니다.');
     if($('plannerExtendStart').value!==pending.start||pending.start<today())throw Error('편입 기준일이 변경되었습니다. 다시 확인하세요.');
     const master=plannerMasterTopics();
     if(plannerMasterSignature(master)!==pending.masterSignature)throw Error('MASTER가 갱신되었습니다. 다시 확인하세요.');
     const missing=plannerMissingTopics(p,master).map(t=>t.topicId);
     if(missing.join('|')!==pending.missingIds.join('|'))throw Error('신규 토픽 목록이 변경되었습니다.');
     await plannerReplaceIfUnchanged(p.id,pending.previous,pending.plan);
     saved=true;
     plans[plans.findIndex(x=>x.id===p.id)]=pending.plan;
     if(active===p.id){dayKey=pending.first;page=1;group='all';}
     invalidateExtend();
     $('plannerNotice').textContent='신규 '+missing.length+'개 · '+pending.rounds.length+'회독 · '+pending.added+'건 편입 저장 완료. 클라우드 반영 여부는 동기화 상태에서 확인하세요.';
     await render();
   }catch(error){invalidateExtend();$('plannerNotice').textContent=(saved?'편입은 저장되었습니다. 화면 갱신 확인 필요: ':'편입 실패: ')+error.message}
   finally{extensionBusy=false;$('plannerExtendCheck').disabled=false;plannerUpdateExtensionUi(plans.find(x=>x.id===active));}
 };
 $('plannerCreatePreviewBtn').onclick=()=>{
   try{
     const master=plannerMasterTopics();
     const p=plannerCreateAutoPlan({
       name:$('plannerCreateName').value,start:$('plannerCreateStart').value,
       end:$('plannerCreateEnd').value,rounds:Number($('plannerCreateRounds').value),
       scope:$('plannerCreateScope').value,selected:$('plannerCreateIds').value
     },master);
     pendingNewPlan={plan:p,masterSignature:plannerMasterSignature(master)};
     const days=p.days.filter(d=>d.round),sizes=days.map(d=>d.ids.length);
     $('plannerCreatePreview').textContent='학습대상 '+(p.entries/p.rounds)+'개 · '+p.rounds+'회독 · '+p.days.length+'일 · '+p.entries+'건 · 일일 '+Math.min(...sizes)+'~'+Math.max(...sizes)+'개 · '+p.start+' ~ '+p.end;
     $('plannerCreateApply').disabled=false;
   }catch(error){invalidateNewPlan();$('plannerCreatePreview').textContent='생성 실패: '+error.message}
 };
 $('plannerCreateApply').onclick=async()=>{
   const pending=pendingNewPlan;if(!pending)return;
   try{
     if(pending.masterSignature!==plannerMasterSignature(plannerMasterTopics()))throw Error('MASTER가 변경되었습니다. 다시 미리보기하세요.');
     if(plans.some(p=>p.id===pending.plan.id))throw Error('계획 ID 충돌입니다. 다시 미리보기하세요.');
     if(!window.confirm('새 계획 "'+pending.plan.name+'"을 별도 저장할까요? 기존 계획·진도는 그대로 유지됩니다.'))return;
     await (window.PEPlannerSyncClient?window.PEPlannerSyncClient.queuePlan(db,pending.plan,undefined,{shareNew:true}):put(PLAN,pending.plan));
     plans.push(pending.plan);active=pending.plan.id;dayKey=pending.plan.days[0].date;page=1;group='all';
     localStorage.setItem(PREF,active);invalidateNewPlan();await render();
     $('plannerNotice').textContent='새 계획 저장 완료: '+pending.plan.entries+'건. 신뢰기기 연결 시 자동 공유하며, 서버 확인 전에는 이 기기의 JSON 백업을 보관하세요.';
   }catch(error){invalidateNewPlan();$('plannerNotice').textContent='새 계획 저장 실패: '+error.message}
 };
}

function makePlanExample(){
 return {
  id:'my-review-2026-v1',
  name:'나만의 복습 학습계획 (예제)',
  groups:{A:'SW 개발',B:'보안'},
  days:[
   {date:'2026-10-24',round:1,ids:['T0692','T3125'],groups:['A','B']},
   {date:'2026-10-25',round:2,ids:['T0692'],groups:['A']}
  ]
 };
}
function csvCell(value){
 const v=String(value??'');
 return /[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;
}
function makeCsvExample(){
 const p=makePlanExample();
 const lines=[['planId','planName','date','round','groupCode','groupName','topicId']];
 for(const day of p.days){
  for(let i=0;i<day.ids.length;i++){
   const g=day.groups[i];
   lines.push([p.id,p.name,day.date,day.round,g,p.groups[g],day.ids[i]]);
  }
 }
 return '\uFEFF'+lines.map(columns=>columns.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
function parseCsv(text){
 const source=String(text).replace(/^\uFEFF/,'');
 const rows=[],row=[];let cell='',quoted=false;
 for(let i=0;i<source.length;i++){
  const c=source[i];
  if(quoted){
   if(c==='"'){if(source[i+1]==='"'){cell+='"';i++}else quoted=false}
   else cell+=c;
  }else if(c==='"'){
   if(cell.trim()!=='')throw Error('CSV 따옴표 위치가 잘못되었습니다.');
   quoted=true;
  }else if(c===','){
   row.push(cell);cell='';
  }else if(c==='\n'||c==='\r'){
   row.push(cell);if(row.some(v=>v.trim()))rows.push(row.slice());
   row.length=0;cell='';
   if(c==='\r'&&source[i+1]==='\n')i++;
  }else cell+=c;
 }
 if(quoted)throw Error('CSV 따옴표가 닫히지 않았습니다.');
 row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
 return rows;
}
function validIsoDate(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
 const check=new Date(date+'T00:00:00Z');
 return !Number.isNaN(check.getTime())&&check.toISOString().slice(0,10)===date;
}
function csvToPlan(text){
 const rows=parseCsv(text);
 if(rows.length<2)throw Error('CSV에 열 이름과 최소 1개의 학습토픽 행을 입력하세요.');
 const header=rows.shift().map(v=>v.trim());
 const fields=['planId','planName','date','round','groupCode','groupName','topicId'];
 const missing=fields.filter(field=>!header.includes(field));
 if(missing.length)throw Error('CSV 필수 열 누락: '+missing.join(', ')+'. 제공된 양식의 첫 줄을 유지하세요.');
 const position=Object.fromEntries(fields.map(k=>[k,header.indexOf(k)]));
 const byDate=new Map(),groups={};let planId='',planName='';
 for(let i=0;i<rows.length;i++){
  const row=rows[i],obj=Object.fromEntries(fields.map(k=>[k,String(row[position[k]]??'').trim()]));
  const line=i+2;
  if(!obj.planId||!obj.planName||!obj.date||!obj.round||!obj.groupCode||!obj.topicId)throw Error('CSV '+line+'행: 필수 항목이 비어 있습니다.');
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{1,79}$/.test(obj.planId))throw Error('CSV '+line+'행: planId는 영문·숫자로 시작하고 영문·숫자·-·_·.만 사용해야 합니다.');
  if(!/^[A-Za-z0-9_.-]{1,32}$/.test(obj.groupCode))throw Error('CSV '+line+'행: groupCode는 영문·숫자·-·_·.만 사용하세요.');
  if(!validIsoDate(obj.date))throw Error('CSV '+line+'행: 유효하지 않은 date ('+obj.date+')입니다.');
  if(!/^[1-9]\d*$/.test(obj.round))throw Error('CSV '+line+'행: round는 1 이상의 정수여야 합니다.');
  if(!/^T\d{4}$/.test(obj.topicId))throw Error('CSV '+line+'행: 통합ID는 T0692처럼 T와 숫자 네 자리로 입력하세요.');
  if(!planId){planId=obj.planId;planName=obj.planName}
  if(planId!==obj.planId||planName!==obj.planName)throw Error('CSV '+line+'행: planId와 planName은 전체 행에서 동일해야 합니다.');
  const groupName=obj.groupName||obj.groupCode;
  if(groups[obj.groupCode]&&groups[obj.groupCode]!==groupName)throw Error('CSV '+line+'행: 같은 groupCode의 groupName이 서로 다릅니다.');
  groups[obj.groupCode]=groupName;
  const round=Number(obj.round);
  if(round>99)throw Error('CSV '+line+'행: round가 너무 큽니다(최대 99).');
  if(!byDate.has(obj.date))byDate.set(obj.date,{date:obj.date,round,ids:[],groups:[]});
  const day=byDate.get(obj.date);
  if(day.round!==round)throw Error('CSV '+line+'행: 같은 날짜에 회독 번호가 다릅니다.');
  day.ids.push(obj.topicId);day.groups.push(obj.groupCode);
 }
 return normalise({id:planId,name:planName,groups,days:[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date))});
}
async function readPlanUpload(file){
 if(file.size>12*1024*1024)throw Error('학습계획 파일 크기는 12MB 이하만 지원합니다.');
 const name=file.name.toLowerCase(),body=await file.text();
 let plan;
 if(name.endsWith('.csv'))plan=csvToPlan(body);
 else if(name.endsWith('.json'))plan=normalise(JSON.parse(body.replace(/^\uFEFF/,'')));
 else throw Error('학습계획은 .csv 또는 .json 파일만 등록할 수 있습니다. PDF/XLSX는 CSV UTF-8로 저장하세요.');
 if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{1,79}$/.test(plan.id))throw Error('planId는 영문·숫자·-·_·.만 사용할 수 있으며 2~80자여야 합니다.');
 for(const day of plan.days){
  if(!validIsoDate(day.date))throw Error('올바르지 않은 날짜입니다: '+day.date);
 }
 return plan;
}
function putMany(store,rows){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(store,'readwrite'),os=tx.objectStore(store);
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  tx.onabort=()=>reject(tx.error||Error('진도 복원 거래 취소'));
  for(const row of rows)os.put(row);
 });
}
async function restoreProgressUpload(file){
 if(!file.name.toLowerCase().endsWith('.json'))throw Error('진도 복원에는 백업 JSON 파일만 선택하세요.');
 if(file.size>12*1024*1024)throw Error('백업 파일 크기는 12MB 이하만 지원합니다.');
 const obj=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
 if(obj?.format!=='study-planner-progress-v1'||!Array.isArray(obj.progress))throw Error('올바른 진도 백업 파일이 아닙니다. ④ 진도 백업에서 받은 파일을 사용하세요.');
 const keys=new Set(),unknownPlans=new Set();
 for(const row of obj.progress){
  if(!row||typeof row.planId!=='string'||typeof row.date!=='string'||typeof row.topicId!=='string'||
    !['done','miss'].includes(row.status)||!validIsoDate(row.date)||!/^T\d{4}$/.test(row.topicId)||
    row.key!==row.planId+'|'+row.date+'|'+row.topicId)throw Error('백업 파일에 잘못된 진도 항목이 있습니다. 기존 기록은 변경하지 않았습니다.');
  if(keys.has(row.key))throw Error('백업 파일에 중복된 진도 항목이 있습니다.');
  keys.add(row.key);
  if(!plans.some(p=>p.id===row.planId))unknownPlans.add(row.planId);
 }
 if(unknownPlans.size)throw Error('복원 전에 다음 학습계획을 먼저 등록하세요: '+[...unknownPlans].join(', '));
 const existingKeys=new Set((await all(PROGRESS)).map(row=>row.key));
 const overlaps=[...keys].filter(k=>existingKeys.has(k)).length;
 if(overlaps){
  const ok=window.confirm('이미 저장된 진도 '+overlaps+'건이 있습니다.\n이 파일의 동일 계획·날짜·토픽 기록으로 덮어쓸까요?\n다른 기록과 기존 MASTER는 유지됩니다.');
  if(!ok){$('plannerNotice').textContent='진도 복원이 취소되었습니다. 기존 기록은 그대로입니다.';return}
 }
 await (window.PEPlannerSyncClient?window.PEPlannerSyncClient.queueProgressBatch(db,obj.progress):putMany(PROGRESS,obj.progress));
 $('plannerNotice').textContent='진도 '+obj.progress.length+'건을 복원했습니다.'+(overlaps?' (기존 '+overlaps+'건 덮어씀)':'')+' 기존 MASTER/학습정보는 변경하지 않았습니다.';
 await render();
}


function plannerAddDays(date,offset){
 const d=new Date(date+'T00:00:00Z');
 d.setUTCDate(d.getUTCDate()+offset);
 return d.toISOString().slice(0,10);
}
function plannerDiffDays(start,end){
 return Math.round((Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000);
}
function plannerDayText(plan){
 const start=plan.start||plan.days[0]?.date,length=plan.days.length,index=plannerDiffDays(start,today())+1;
 const position=index<1?'시작 전':index>length?'종료':index+'/'+length+'일차';
 return '시작 '+start+' · 오늘 '+position;
}
function plannerMasterTopics(){
 return typeof allTopics==='undefined'||!Array.isArray(allTopics)?[]:
   allTopics.filter(t=>/^T\d{4}$/.test(t.topicId||'')).slice();
}
function plannerMasterSignature(topics){
 // A refresh can change studyTarget and grouping even if total topic count is unchanged.
 return JSON.stringify(topics.map(t=>JSON.stringify([t.topicId,t.studyTarget,t.categoryCode,t.domain,t.topicName,t.categoryName,t.domainName])).sort());
}
function plannerMissingTopics(plan,topics){
 const planned=new Set(plan.days.flatMap(d=>d.ids));
 return topics.filter(t=>String(t.studyTarget||'').toUpperCase()==='Y'&&!planned.has(t.topicId))
   .sort((a,b)=>a.topicId.localeCompare(b.topicId));
}
function plannerGroupMatcher(plan,topics){
 const byId=new Map(topics.map(t=>[t.topicId,t])),byCategory=new Map(),byDomain=new Map(),seen=new Set();
 function add(map,key,code){
  if(!key)return;
  if(!map.has(key))map.set(key,new Map());
  const tally=map.get(key);tally.set(code,(tally.get(code)||0)+1);
 }
 for(const day of plan.days){
  day.ids.forEach((id,i)=>{
   if(seen.has(id))return;seen.add(id);
   const topic=byId.get(id);if(!topic)return;
   add(byCategory,topic.categoryCode,day.groups[i]);add(byDomain,topic.domain,day.groups[i]);
  });
 }
 function most(map,key){
  const tally=map.get(key);
  return tally?[...tally].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0][0]:null;
 }
 return topic=>{
  const code=most(byCategory,topic.categoryCode)||most(byDomain,topic.domain);
  return code||('NEW-'+String(topic.domain||'ETC').replace(/[^A-Za-z0-9_-]/g,'').slice(0,16));
 };
}
function plannerInvalidateExtension(){
 pendingExtension=null;
 const apply=$('plannerExtendApply'),preview=$('plannerExtendPreview');
 if(apply)apply.disabled=true;
 if(preview)preview.textContent='신규 토픽 확인 후 편입을 확정하세요.';
}
function plannerResetExtension(plan){
 plannerInvalidateExtension();
 const input=$('plannerExtendStart');if(!input)return;
 input.min=today();
 const first=plan?.days?.filter(d=>d.date>=today()&&Number.isInteger(d.round)&&d.round>=1).map(d=>d.date).sort()[0];
 input.value=first||today();
}
function plannerUpdateExtensionUi(plan){
 const button=$('plannerQuickAdd'),hint=$('plannerQuickAddHint');if(!button||!hint)return;
 const master=plannerMasterTopics(),missing=plan&&master.length?plannerMissingTopics(plan,master):[];
 if(pendingExtension&&(pendingExtension.id!==plan?.id||pendingExtension.previous!==JSON.stringify(plan)||pendingExtension.start<today()||pendingExtension.masterSignature!==plannerMasterSignature(master))){
  plannerInvalidateExtension();
  $('plannerExtendPreview').textContent='계획 또는 MASTER가 변경되었습니다. 다시 확인하세요.';
 }
 button.textContent=missing.length?'신규 토픽 추가 (+'+missing.length+')':'신규 토픽 추가';
 button.disabled=extensionBusy||!plan||!master.length||!missing.length;
 hint.textContent=!plan?'학습계획을 선택하세요.':!master.length?'MASTER 갱신 후 확인하세요.':missing.length?'현재 MASTER 기준 미편입 '+missing.length+'개':'현재 MASTER 기준 미편입 없음';
 const input=$('plannerExtendStart');
 if(input&&!pendingExtension&&input.value<today())plannerResetExtension(plan);
}
function plannerExtensionDays(plan,start){
 if(!validIsoDate(start)||start<today())throw Error('편입 기준일은 오늘 이후로 선택하세요.');
 const max=Number(plan.rounds||Math.max(0,...plan.days.map(d=>Number(d.round)||0)));
 if(!Number.isInteger(max)||max<1||max>30)throw Error('회독 수가 올바르지 않습니다.');
 const allowed=plan.days.filter(d=>d.date>=start&&Number.isInteger(d.round)&&d.round>=1&&d.round<=max);
 if(!allowed.length)throw Error('남은 회독 학습일이 없습니다. 별도 보충학습 계획을 생성하세요.');
 return allowed;
}
function plannerExtendPlan(plan,topics,start,master){
 const workdays=plan.days.map(d=>({...d,ids:d.ids.slice(),groups:d.groups.slice()}));
 const allowed=plannerExtensionDays({...plan,days:workdays},start);
 const byRound=new Map();
 for(const day of allowed){
  if(!byRound.has(day.round))byRound.set(day.round,[]);
  byRound.get(day.round).push(day);
 }
 const outGroups={...(plan.groups||{})},groupFor=plannerGroupMatcher(plan,master);
 const existing=new Set(plan.days.flatMap(d=>d.ids)),unique=new Set();
 const ordered=topics.slice().sort((a,b)=>a.topicId.localeCompare(b.topicId));
 for(const topic of ordered){
  if(!/^T\d{4}$/.test(topic.topicId)||existing.has(topic.topicId)||unique.has(topic.topicId)||String(topic.studyTarget||'').toUpperCase()!=='Y')throw Error('편입 토픽이 중복되거나 학습대상이 아닙니다.');
  unique.add(topic.topicId);
  const code=groupFor(topic);
  if(!Object.prototype.hasOwnProperty.call(outGroups,code))outGroups[code]='신규 · '+(topic.domainName||topic.domain||'기타');
  for(const days of byRound.values()){
   const best=days.reduce((a,b)=>b.ids.length<a.ids.length||(b.ids.length===a.ids.length&&b.date<a.date)?b:a);
   best.ids.push(topic.topicId);best.groups.push(code);
  }
 }
 return normalise({...plan,groups:outGroups,days:workdays});
}
function plannerCreateAutoPlan(options,master){
 const {name,start,end,rounds,scope,selected}=options;
 if(!String(name||'').trim()||name.trim().length>100)throw Error('계획 이름을 1~100자로 입력하세요.');
 if(!validIsoDate(start)||!validIsoDate(end)||end<start)throw Error('유효한 시작일과 종료일을 선택하세요.');
 if(![3,5,7].includes(rounds))throw Error('회독 횟수는 3·5·7회 중 선택하세요.');
 const span=plannerDiffDays(start,end)+1;
 if(span<rounds||span>730)throw Error('학습 기간은 회독 횟수 이상, 최대 730일이어야 합니다.');
 if(!master.length)throw Error('MASTER가 비어 있습니다. MASTER 갱신을 먼저 실행하세요.');
 const byId=new Map(master.map(t=>[t.topicId,t]));let chosen;
 if(scope==='target')chosen=master.filter(t=>String(t.studyTarget||'').toUpperCase()==='Y');
 else if(scope==='all')chosen=master.slice();
 else if(scope==='selected'){
  const ids=[...new Set(String(selected||'').toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if(!ids.length)throw Error('최소 1개 이상의 통합ID를 입력하세요.');
  const missing=ids.filter(id=>!byId.has(id));
  if(missing.length)throw Error('MASTER에 없는 통합ID: '+missing.slice(0,8).join(', '));
  chosen=ids.map(id=>byId.get(id));
 }else throw Error('학습대상 선택값이 잘못되었습니다.');
 if(!chosen.length)throw Error('배정할 학습대상 토픽이 없습니다.');
 const reserve=span>=30?2:0,activeDays=span-reserve;
 if(activeDays<rounds)throw Error('회독 기간에 학습일이 부족합니다.');
 const days=Array.from({length:span},(_,i)=>({
  date:plannerAddDays(start,i),
  round:i<activeDays?Math.floor(i*rounds/activeDays)+1:null,
  ids:[],groups:[]
 }));
 const groups={},sorted=chosen.slice().sort((a,b)=>String(a.categoryCode||'').localeCompare(String(b.categoryCode||''))||a.topicId.localeCompare(b.topicId));
 for(const t of sorted){
  const g=String(t.categoryCode||('NEW-'+(t.domain||'ETC'))).replace(/[^A-Za-z0-9_.-]/g,'').slice(0,32)||'NEW-ETC';
  groups[g]=t.categoryName||t.domainName||g;
 }
 for(let r=1;r<=rounds;r++){
  const segment=days.filter(d=>d.round===r);
  if(!segment.length)throw Error('회독 학습일 배정이 잘못되었습니다.');
  sorted.forEach((t,i)=>{
   const g=String(t.categoryCode||('NEW-'+(t.domain||'ETC'))).replace(/[^A-Za-z0-9_.-]/g,'').slice(0,32)||'NEW-ETC';
   const day=segment[(i+(r-1)*Math.floor(segment.length/2))%segment.length];
   day.ids.push(t.topicId);day.groups.push(g);
  });
 }
 const id='auto-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
 return normalise({id,name:name.trim(),start,end,rounds,groups,days});
}
function plannerReplaceIfUnchanged(id,previous,next){
 if(window.PEPlannerSyncClient)return window.PEPlannerSyncClient.queuePlan(db,next,previous);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(PLAN,'readwrite'),store=tx.objectStore(PLAN),req=store.get(id);
  let fail=null;
  req.onsuccess=()=>{
   if(JSON.stringify(req.result)!==previous){
    fail=Error('다른 탭에서 계획이 변경되었습니다. 새로고침하고 다시 확인해 주세요.');
    tx.abort();return;
   }
   store.put(next);
  };
  req.onerror=()=>{fail=req.error};
  tx.oncomplete=()=>resolve();
  tx.onerror=()=>reject(fail||tx.error||Error('학습계획 저장 실패'));
  tx.onabort=()=>reject(fail||tx.error||Error('학습계획 저장 취소'));
 });
}

function goToPlannerPage(next){
 const value=Number(next);
 page=Number.isFinite(value)?Math.max(1,Math.trunc(value)):1;
 render().then(()=>{
  const card=$('learningModal')?.querySelector('.learning-dashboard-card');
  const list=$('plannerGroups');
  if(!card||!list)return;
  const top=card.scrollTop+list.getBoundingClientRect().top-card.getBoundingClientRect().top-12;
  card.scrollTop=Math.max(0,top);
 }).catch(console.error);
}
function download(name,content,type='application/json;charset=utf-8'){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500)}
async function load(){
 if(loaded)return;
 if(loading)return loading;
 loading=(async()=>{
  db=await openDb();plans=await all(PLAN);
  if(!plans.some(p=>p.id==='pe141-100d-2026')){try{const r=await fetch('./study-plans/pe141-100days.json');if(r.ok){const p=normalise(await r.json());await put(PLAN,p);plans.push(p)}}catch(e){console.warn('Initial study plan unavailable',e)}}
  active=localStorage.getItem(PREF);if(!plans.find(p=>p.id===active))active=plans[0]?.id||'';
  const p=plans.find(p=>p.id===active);dayKey=dayKey||(p?.days.some(d=>d.date===today())?today():(p?.days[0]?.date||today()));loaded=true;
 })();
 try{await loading}finally{loading=null}
}
async function reloadLocalPlans(){
 const saved=await all(PLAN);plans=saved;
 if(!plans.some(p=>p.id===active)){
  active=plans[0]?.id||'';localStorage.setItem(PREF,active);
  const selected=plans.find(p=>p.id===active);
  dayKey=selected?.days.some(d=>d.date===today())?today():(selected?.days[0]?.date||today());
  page=1;group='all';
 }
}
async function render(refreshPlans=false){
 initUi(); if(!loaded)await load();
 const activeTab=typeof learningView!=='undefined'&&learningView==='plan';
 $('studyPlannerPanel').classList.toggle('hidden',!activeTab);
 const legacyList=$('learningList');if(legacyList)legacyList.classList.toggle('hidden',activeTab);
 const pager=$('learningPager');if(pager)pager.classList.toggle('hidden',activeTab);
 if(!activeTab)return;
 // IndexedDB is authoritative after a verified download, even when later progress sync fails.
 if(refreshPlans)await reloadLocalPlans();
 await plannerSyncStatus();
 document.querySelectorAll('[data-learning-view]').forEach(b=>b.classList.toggle('active',b.dataset.learningView==='plan'));
 $('plannerSelect').innerHTML=plans.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');$('plannerSelect').value=active;$('plannerDate').value=dayKey;
 const p=plans.find(p=>p.id===active);plannerUpdateExtensionUi(p);if(!p){$('plannerGroups').textContent='등록된 학습계획이 없습니다. CSV 또는 JSON 계획 파일을 등록하세요.';$('plannerStats').textContent='';$('plannerGroup').innerHTML='<option value="all">전체 그룹</option>';$('plannerPager').classList.add('hidden');return}
 const d=p.days.find(d=>d.date===dayKey);const states=await all(PROGRESS),map=new Map(states.map(s=>[s.key,s]));
 if(!d){group='all';$('plannerGroup').innerHTML='<option value="all">전체 그룹 (0개)</option>';$('plannerGroups').textContent='이 날짜에는 계획된 토픽이 없습니다.';$('plannerStats').textContent=p.name+' · '+plannerDayText(p)+' · '+dayKey;$('plannerPager').classList.add('hidden');return}
 const dayGroupCounts=new Map();
 for(const code of d.groups)dayGroupCounts.set(code,(dayGroupCounts.get(code)||0)+1);
 if(group!=='all'&&!dayGroupCounts.has(group))group='all';
 $('plannerGroup').innerHTML='<option value="all">전체 그룹 ('+d.ids.length+'개)</option>'+
  [...dayGroupCounts.entries()].map(([code,count])=>
   '<option value="'+esc(code)+'">'+esc(code)+' · '+esc(p.groups?.[code]||code)+' ('+count+'개)</option>').join('');
 $('plannerGroup').value=group;
 const matching=[];let done=0,miss=0;const known=new Map((typeof allTopics!=='undefined'?allTopics:[]).map(t=>[t.topicId,t]));
 for(let i=0;i<d.ids.length;i++){let id=d.ids[i],g=d.groups[i],state=map.get(active+'|'+d.date+'|'+id),status=state?.status||'todo';if(status==='done')done++;if(status==='miss')miss++;
  let topic=known.get(id),name=topic?.topicName||id;if(group!=='all'&&g!==group)continue;if(search&&!(id.toLowerCase().includes(search)||name.toLowerCase().includes(search)))continue;if(filter==='done'&&status!=='done'||filter==='miss'&&status!=='miss'||filter==='todo'&&status==='done')continue;
  matching.push({id,name,status,group:g,missing:!topic});
 }
 const total=matching.length, totalPages=Math.max(1,Math.ceil(total/pageSize));
 page=Math.min(Math.max(1,page),totalPages);
 const start=(page-1)*pageSize, visible=matching.slice(start,start+pageSize);
 const byGroup=new Map(), groupCounts=new Map();
 for(const row of matching)groupCounts.set(row.group,(groupCounts.get(row.group)||0)+1);
 for(const row of visible){if(!byGroup.has(row.group))byGroup.set(row.group,[]);byGroup.get(row.group).push(row)}
 $('plannerPageInput').max=String(totalPages);
 $('plannerPageInput').value=String(page);
 $('plannerTotalPages').textContent=String(totalPages);
 $('plannerPrevPage').disabled=page<=1;
 $('plannerNextPage').disabled=page>=totalPages;
 $('plannerPageRange').textContent=total?(start+1)+'–'+Math.min(start+pageSize,total)+' / '+total+'개':'0개';
 $('plannerPager').classList.toggle('hidden',total<=pageSize);
 $('plannerStats').textContent=p.name+' · '+plannerDayText(p)+' · '+d.date+' · '+(d.round?d.round+'회독':'최종 점검')+' · 계획 '+d.ids.length+'개 / 완료 '+done+'개 / 다시보기 '+miss+'개 / 남은 '+(d.ids.length-done)+'개'+(group==='all'?'':' · 선택 그룹 '+dayGroupCounts.get(group)+'개');
 $('plannerGroups').innerHTML=[...byGroup.entries()].map(([g,rows])=>'<details open class="planner-group"><summary>'+esc(g)+' · '+esc(p.groups?.[g]||g)+' (이 페이지 '+rows.length+'개 / 해당 그룹 '+groupCounts.get(g)+'개)</summary>'+rows.map(r=>'<button class="planner-topic" data-plan-topic="'+esc(r.id)+'" type="button"><span>'+esc(r.name)+'<small>'+esc(r.id)+(r.missing?' · MASTER에 없음':'')+'</small></span><span>'+({done:'완료',miss:'다시보기',todo:'미학습'}[r.status])+'</span></button>').join('')+'</details>').join('')||'<p>조건에 맞는 토픽이 없습니다.</p>';
 $('plannerGroups').querySelectorAll('[data-plan-topic]').forEach(btn=>btn.onclick=()=>{let id=btn.dataset.planTopic;context={planId:active,date:d.date,topicId:id};if(!(typeof allTopics!=='undefined'&&allTopics.some(t=>t.topicId===id))){alert('MASTER에 없는 토픽입니다: '+id);return}navigateToLearningTopic(id)});
}
function captureContext(topicId){
 if(!loaded)return null;
 return context?.topicId===topicId?{...context}:{planId:active,date:today(),topicId};
}
async function record(topicId,result,captured=null){
 if(!loaded)await load();
 const selected=captured?.topicId===topicId?captured:captureContext(topicId);
 const plan=plans.find(p=>p.id===selected.planId);
 const day=plan?.days.find(d=>d.date===selected.date);
 if(!day?.ids.includes(topicId))return;
 const key=selected.planId+'|'+selected.date+'|'+topicId;
 const row={key,planId:selected.planId,date:selected.date,topicId,status:result==='암기'?'done':'miss',updatedAt:new Date().toISOString()};
 if(window.PEPlannerSyncClient)await window.PEPlannerSyncClient.queueProgress(db,row);
 else await put(PROGRESS,row);
}
async function plannerSyncStatus(){
 const label=$('plannerSyncStatus');if(!label||!db)return;
 const firstSyncAction=$('plannerFirstSyncAction');
 if(firstSyncAction)firstSyncAction.hidden=true;
 try{
  const client=window.PEPlannerSyncClient;
  if(!client){label.textContent='학습계획 동기화 기능 준비 중 · 현재 기기에만 저장됩니다.';return}
  const s=await client.status(db);
  if(firstSyncAction)firstSyncAction.hidden=!(s.enabled&&s.migration!=='ready');
  if(window.PEPlannerSyncUX){window.PEPlannerSyncUX.publish({backend:s,plannerResult:plannerLastResult});return;}
  const prefix=!s.enabled?'서버 연동 준비 중 · 이 기기에 보관':s.migration!=='ready'?(plannerLastResult?.sharedResult?.state==='checked'?'신규 계획 자동 공유 확인 · 기존 기록 통합 별도':'신규 계획 자동 공유 확인 중 또는 보류 · 기존 기록 보존'):s.conflicts?'충돌 '+s.conflicts+'건 · 확인 필요':s.pending?'미전송 '+s.pending+'건 · 기기에 보관':plannerLastResult?.state==='error'?'학습계획·회독 진도 동기화 실패 · 기록 보존':'서버 동기화 준비됨';
  label.textContent=prefix+(s.pending?' · 미전송 '+s.pending+'건':'')+(s.lastSuccess?' · 마지막 동기화 '+s.lastSuccess.slice(0,16).replace('T',' '):'');
 }catch(err){label.textContent='학습계획 동기화 상태 확인 실패 · 현재 기기 기록은 보존됩니다.';}
}
async function plannerSync(options={}){
 if(!loaded)await load();
 const client=window.PEPlannerSyncClient;if(!client)return {state:'disabled'};
 if(!client.testEnabled()&&(!client.productionEnabled()||window.PE_PLANNER_SYNC_PRODUCTION_API_URL!==getApiUrl())){
  await connectProductionPlannerTransport();
 }
 if(client.enabled())loadStage5FirstMigrationAddon();
 try{
  const result=await client.sync(db,undefined,{autoShare:options.autoShare===true,onShared:async sharedResult=>{
   plannerLastResult={state:'syncing',sharedResult};await reloadLocalPlans();await render();
  }});plannerLastResult=result;return result;
 }catch(error){
  plannerLastResult={state:'error'};throw error;
 }finally{
  // A plan download can commit before a subsequent progress/network error.
  // Refresh persisted plans on both success and failure; never mark a failed sync successful.
  try{await reloadLocalPlans();await render();}
  catch(error){console.error('Planner list refresh failed:',error);}
  await plannerSyncStatus();
 }
}
async function connectProductionPlannerTransport(){
 const client=window.PEPlannerSyncClient;
 if(!client||client.testEnabled()||window.location.hostname!=='aliasel0817.github.io')return false;
 // An authenticated read-only server roundtrip is mandatory. The caller may
 // never infer activation from a local switch or from an untrusted response.
 if(typeof getApiUrl!=='function'||typeof buildSignedGetUrl!=='function'||typeof sendSecureMutation!=='function')return false;
 if(!navigator.onLine||typeof hasActiveSecuritySession!=='function'||!hasActiveSecuritySession())return false;
 const apiUrl=getApiUrl();
 if(client.productionEnabled()&&window.PE_PLANNER_SYNC_PRODUCTION_API_URL===apiUrl)return true;
 window.PE_PLANNER_SYNC_SERVER_VERIFIED=false;
 try{
  const transport=client.makeSignedTransport({apiUrl,buildSignedGetUrl,sendSecureMutation});
  const result=await transport.get('studyPlans',{});
  if(!result?.ok||result.plannerSyncVersion!==1||!Array.isArray(result.plans))
    throw Error('계획 동기화 서버 인증/버전 확인 실패');
  window.PE_PLANNER_SYNC_PRODUCTION_TRANSPORT=transport;
  window.PE_PLANNER_SYNC_PRODUCTION_API_URL=apiUrl;
  window.PE_PLANNER_SYNC_SERVER_VERIFIED=true;
  return true;
 }catch(error){
  window.PE_PLANNER_SYNC_SERVER_VERIFIED=false;
  delete window.PE_PLANNER_SYNC_PRODUCTION_TRANSPORT;
  delete window.PE_PLANNER_SYNC_PRODUCTION_API_URL;
  console.warn('학습계획 서버 미확인 · 기존 로컬 기록 보존:',error?.message||error);
  return false;
 }
}
function connectSyntheticSyncButton(){
 const client=window.PEPlannerSyncClient;
 if(!client?.testEnabled()||!window.PEPlannerSyncUX||typeof syncLearningStates!=='function')return;
 const button=$('syncLearningBtn');
 if(!button||button.dataset.plannerSyncBridge==='installed')return;
 // Only in loopback/synthetic testing; the unmodified legacy handler remains in production.
 button.removeEventListener('click',syncLearningStates);
 button.dataset.plannerSyncBridge='installed';
 let busy=false;
 button.addEventListener('click',async()=>{
  if(busy)return;busy=true;
  try{
   const report=await window.PEPlannerSyncUX.syncCombined({
    legacy:syncLearningStates,planner:plannerSync,getStatus:()=>client.status(db)
   });
   if(typeof showToast==='function'){
    const plan=report.display?.plans?.label||'확인 필요';
    const progress=report.display?.progress?.label||'확인 필요';
    const legacy=report.display?.legacy?.label||'기록 미확인';
    showToast('일반 학습정보: '+legacy+' · 계획: '+plan+' · 회독 진도: '+progress);
   }
  }catch(error){
   console.error('격리 학습계획 동기화 실패',error);
   if(typeof showToast==='function')showToast('일부 동기화 확인 불가 · '+(window.PEPlannerSyncUX?.classifyError(error)||error.message));
  }finally{busy=false;await plannerSyncStatus();}
 });
}
let migrationAddonLoading=false;
function loadStage5FirstMigrationAddon(){
 const client=window.PEPlannerSyncClient;
 if(!client?.enabled()||migrationAddonLoading||document.getElementById('plannerFirstSyncWizard'))return;
 migrationAddonLoading=true;
 const done=async()=>{
  if(!loaded)await load();
  plans=await all(PLAN);
  if(!plans.find(p=>p.id===active)){active=plans[0]?.id||'';localStorage.setItem(PREF,active);}
  await render();
 };
 const mountUi=async()=>{try{
  if(!loaded)await load();
  window.PEPlannerMigrationUI?.mount({db,onApplied:done});
 }finally{migrationAddonLoading=false;}};
 const loadUi=()=>{
  if(window.PEPlannerMigrationUI){mountUi().catch(console.error);return;}
  const ui=document.createElement('script');ui.src='./study-planner-migration-ui.js?v=20261127-learning-sync-v2';
  ui.onload=()=>mountUi().catch(console.error);
  ui.onerror=()=>{migrationAddonLoading=false;console.warn('Stage5 wizard UI is unavailable. No data modified.');};
  document.head.appendChild(ui);
 };
 if(window.PEPlannerMigration){loadUi();return;}
 const script=document.createElement('script');script.src='./study-planner-migration.js?v=20261127-learning-sync-v2';
 script.onload=loadUi;script.onerror=()=>{migrationAddonLoading=false;console.warn('Stage5 first migration candidate unavailable. Existing records preserved.');};
 document.head.appendChild(script);
}
function loadStage6UxAddon(){
 const ready=async()=>{
  window.PEPlannerSyncUX?.mount();
  await connectProductionPlannerTransport();
  connectSyntheticSyncButton();
  loadStage5FirstMigrationAddon();
  await plannerSyncStatus();
  if(typeof scheduleLearningAutoSync==='function')scheduleLearningAutoSync('학습계획 준비',1200);
 };
 if(window.PEPlannerSyncUX){ready().catch(console.error);return;}
 const ui=document.createElement('script');
 ui.src='./study-planner-sync-ux.js?v=20261130-auto-share-v1';
 ui.async=true;ui.onload=()=>ready().catch(console.error);
 ui.onerror=()=>console.warn('Stage6 status UX unavailable; existing local study planner remains usable.');
 document.head.appendChild(ui);
}
function loadSyntheticSyncAddon(){
 if(window.PEPlannerSyncClient){loadStage6UxAddon();loadStage5FirstMigrationAddon();plannerSyncStatus().catch(console.error);return;}
 const script=document.createElement('script');script.src='./study-planner-sync.js?v=20261130-auto-share-v1';
 script.async=true;
 script.onload=()=>{loadStage6UxAddon();loadStage5FirstMigrationAddon();plannerSyncStatus().catch(console.error);};
 script.onerror=()=>console.warn('Planner sync addon unavailable; existing local study planner remains usable.');
 document.head.appendChild(script);
}
window.StudyPlanner={render:()=>render(true),masterUpdated:()=>{if(loaded)plannerUpdateExtensionUi(plans.find(p=>p.id===active));},record,captureContext,sync:plannerSync,syncStatus:plannerSyncStatus,connectServer:connectProductionPlannerTransport};
window.addEventListener('DOMContentLoaded',()=>{initUi();load().catch(console.error);loadSyntheticSyncAddon();});
})();