/* Derived study order only. Never writes MASTER or changes integrated IDs. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.PERelatedStudyOrder=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const str=v=>String(v??'').trim();
 const norm=v=>str(v).normalize('NFKC').toLowerCase().replace(/[^a-z0-9가-힣]/g,'');
 const cmp=(a,b)=>a<b?-1:a>b?1:0;
 const n=t=>str(t.topicName);
 const cat=t=>str(t.categoryCode)||'NEW-'+str(t.domain||'ETC');
 const base=t=>norm(n(t).replace(/\s*\([^)]*\)/g,'').replace(/(?:\s*(?:구성도|개념도|절차도|동작원리|프로세스|구성요소|비교|특징|종류|장단점|예시|수식|공식|절차|방법|개념|정의))+\s*$/g,''));
 const role=t=>/비교|차이|장단점/.test(n(t))?4:/구성도|개념도|절차도|동작원리|프로세스|구성요소|절차|수식|공식|예시/.test(n(t))?2:/특징|종류|방법/.test(n(t))?1:0;
 const baseCmp=(a,b)=>(Number(a.domainOrder)||9999)-(Number(b.domainOrder)||9999)||cmp(cat(a),cat(b))||cmp(str(a.topicId),str(b.topicId));
 // Explicit high-confidence prerequisite families; every other group uses title and existing related-topic links.
 const rules=[
 {test:t=>cat(t)==='SW-01',label:'SW 개발 생명주기·개발모델',patterns:[/^SW공학$|^소프트웨어공학$/i,/SW\s*개발\s*생명주기|SDLC(?!.*보안)/i,/^SW\s*개발\s*방법론$/i,/폭포수/,/^V\s*모델/i,/프로토타입/,/나선형/,/반복적\s*모델/,/증분형|점증형|Incremental/i,/진화형|진화적\s*출시|Evolution/i,/개발\s*방법론\s*비교/]},
 {test:t=>str(t.domain)==='DB',label:'정규화·함수적 종속성',patterns:[/이상현상|Anomaly/i,/함수적\s*종속|functional dependency/i,/^정규화(?:\s*\(|$)/,/제?\s*1\s*정규형|\b1NF\b/i,/제?\s*2\s*정규형|\b2NF\b/i,/제?\s*3\s*정규형|\b3NF\b/i,/BCNF|보이스.*코드/i,/제?\s*4\s*정규형|\b4NF\b/i,/제?\s*5\s*정규형|\b5NF\b/i,/반정규화|역정규화/]},
 {test:t=>str(t.domain)==='AI',label:'검색 증강 생성·검색 파이프라인',patterns:[/^RAG(?:\s|\(|$)|검색\s*증강\s*생성/i,/임베딩|Embedding/i,/벡터\s*(검색|DB|데이터베이스)|Vector\s*(Search|DB)/i,/청킹|Chunking/i,/리랭커|Rerank/i,/Graph\s*RAG|그래프\s*RAG/i,/Agentic\s*RAG|에이전틱\s*RAG/i]},
 {test:t=>str(t.domain)==='NW',label:'라우팅 프로토콜',patterns:[/^라우팅(?:\s|\(|$)|Routing\s*(?:Algorithm|Protocol)/i,/거리\s*벡터|Distance\s*Vector/i,/링크\s*상태|Link\s*State/i,/\bRIP\b/i,/\bOSPF\b/i,/\bIS-IS\b/i,/\bBGP\b/i,/라우팅.*비교/]}
 ];
 function family(t){
  for(let i=0;i<rules.length;i++){const r=rules[i];if(!r.test(t))continue;const k=r.patterns.findIndex(p=>p.test(n(t)));if(k>=0)return {index:i,k,label:r.label};}
  return null;
 }
 function grams(s){const g=new Set();for(let i=0;i<s.length-1;i++)g.add(s.slice(i,i+2));return g;}
 function overlap(a,b){if(!a.size||!b.size)return 0;let x=0;for(const s of a)if(b.has(s))x++;return 2*x/(a.size+b.size);}
 function groups(topics){
  const rows=topics.slice().sort(baseCmp), buckets=new Map();
  for(const t of rows){const c=cat(t);if(!buckets.has(c))buckets.set(c,[]);buckets.get(c).push(t);}
  const result=[];
  for(const [c,items] of buckets){
   const byName=new Map(), info=new Map(), taken=new Set();
   for(const t of items){
    const key=norm(n(t));if(key){if(!byName.has(key))byName.set(key,[]);byName.get(key).push(t.topicId);}
    info.set(t.topicId,{base:base(t),grams:grams(base(t)),links:new Set(),family:family(t)});
   }
   for(const t of items){
    const a=info.get(t.topicId);
    for(const part of str(t.relatedTopics).split(/[|;\n]+/)){const key=norm(part);for(const id of byName.get(key)||[])if(id!==t.topicId){a.links.add(id);info.get(id).links.add(t.topicId);}}
   }
   function weight(a,b){
    const x=info.get(a.topicId),y=info.get(b.topicId);
    if(x.base&&x.base===y.base)return 12;
    const linked=x.links.has(b.topicId), sim=overlap(x.grams,y.grams);
    return (linked?5:0)+(sim>=.48?sim*5:0);
   }
   function add(members,label){
    if(!members.length)return;
    for(const t of members)taken.add(t.topicId);
    const code=c+'-R'+String(result.filter(g=>g.category===c).length+1).padStart(2,'0');
    result.push({code:code.slice(0,32),category:c,label:str(items[0].categoryName||c)+' · '+label,topics:members});
   }
   for(let i=0;i<rules.length;i++){
    const members=items.filter(t=>info.get(t.topicId).family?.index===i);
    members.sort((a,b)=>info.get(a.topicId).family.k-info.get(b.topicId).family.k||role(a)-role(b)||baseCmp(a,b));
    add(members,rules[i].label);
   }
   // Grow compact clusters using explicit relations and normalized title variants.
   while(taken.size<items.length){
    const rem=items.filter(t=>!taken.has(t.topicId));
    const seed=rem.slice().sort((a,b)=>role(a)-role(b)||info.get(b.topicId).links.size-info.get(a.topicId).links.size||baseCmp(a,b))[0];
    const members=[seed];taken.add(seed.topicId);
    while(members.length<18){
     let best=null,score=0;
     for(const t of items){if(taken.has(t.topicId))continue;const s=Math.max(...members.map(m=>weight(m,t)));if(s>score||(s===score&&s>0&&best&&baseCmp(t,best)<0)){score=s;best=t;}}
     if(!best||score<2.4)break;
     members.push(best);taken.add(best.topicId);
    }
    // Preserve adjacency of the graph walk, putting base topic before its diagram/process variants.
    for(let i=1;i<members.length;i++){let j=i;while(j>0&&base(members[j])&&base(members[j])===base(members[j-1])&&role(members[j])<role(members[j-1])){[members[j],members[j-1]]=[members[j-1],members[j]];j--;}}
    add(members,n(members[0]).slice(0,55)||c);
   }
  }
  return result;
 }
 let cached=null,signature='';
 function index(topics){
  const key=topics.map(t=>[t.topicId,t.domainOrder,t.categoryCode,t.topicName,t.relatedTopics].join('\u001f')).join('\u001e');
  if(cached&&key===signature)return cached;
  const ordered=groups(topics),rank=new Map(),groupFor=new Map();let i=0;
  for(const g of ordered)for(const t of g.topics){rank.set(t.topicId,i++);groupFor.set(t.topicId,g);}
  signature=key;return cached={groups:ordered,rank,groupFor};
 }
 function compare(rank,a,b){return (rank.get(a.topicId)??Infinity)-(rank.get(b.topicId)??Infinity)||baseCmp(a,b);}
 // Contiguous whole-group packing. Choose boundary nearest equal daily load.
 // Only split a group if it is itself larger than the day's target or there are too few groups.
 function allocate(days,idx,topics,labels){
  if(!days.length){if(topics.length)throw Error('학습일이 없습니다.');return;}
  const wanted=new Set(topics.map(t=>t.topicId)), blocks=[];
  for(const g of idx.groups){const ids=g.topics.map(t=>t.topicId).filter(id=>wanted.has(id));if(ids.length){labels[g.code]=g.label;blocks.push({code:g.code,ids});}}
  if(blocks.reduce((s,b)=>s+b.ids.length,0)!==wanted.size)throw Error('연관 그룹 누락');
  const target=Math.max(1,Math.ceil(wanted.size/days.length)), queue=[];
  for(const b of blocks){for(let i=0;i<b.ids.length;i+=target)queue.push({code:b.code,ids:b.ids.slice(i,i+target)});}
  let remain=wanted.size, pos=0;
  for(let i=0;i<days.length;i++){
   const d=days[i], left=days.length-i, goal=remain/left;d.ids=[];d.groups=[];
   while(pos<queue.length){
    const b=queue[pos], size=d.ids.length;
    if(left>1&&size&&(queue.length-pos<=left-1||Math.abs(size-goal)<=Math.abs(size+b.ids.length-goal)))break;
    d.ids.push(...b.ids);d.groups.push(...b.ids.map(()=>b.code));pos++;remain-=b.ids.length;
   }
  }
  if(pos!==queue.length||remain!==0)throw Error('학습 토픽 배정 누락');
 }
 return {index,compare,allocate};
});
