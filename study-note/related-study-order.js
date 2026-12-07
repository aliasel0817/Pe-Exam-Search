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
  const key=topics.map(t=>[t.topicId,t.domain,t.domainOrder,t.categoryCode,t.categoryName,t.topicName,t.relatedTopics].join('\u001f')).join('\u001e');
  if(cached&&key===signature)return cached;
  const ordered=groups(topics),rank=new Map(),groupFor=new Map();let i=0;
  for(const g of ordered)for(const t of g.topics){rank.set(t.topicId,i++);groupFor.set(t.topicId,g);}
  signature=key;return cached={groups:ordered,rank,groupFor};
 }
 function compare(rank,a,b){return (rank.get(a.topicId)??Infinity)-(rank.get(b.topicId)??Infinity)||baseCmp(a,b);}
 // Keep the existing related-topic cluster order inside each category. A category
 // boundary is a domain-switch boundary, not a request to exhaust that domain.
 // Proportional service prevents small domains disappearing at the start of a round.
 function mixedBlocks(idx,topics,labels){
  const wanted=new Set(topics.map(t=>t.topicId)),domains=new Map(),seen=new Set();
  if(wanted.size!==topics.length)throw Error('Duplicate requested topic');
  for(const g of idx.groups){
   const members=g.topics.filter(t=>wanted.has(t.topicId));
   if(!members.length)continue;
   const domain=str(members[0].domain)||cat(members[0]).split('-')[0]||'ETC';
   if(members.some(t=>(str(t.domain)||cat(t).split('-')[0]||'ETC')!==domain))throw Error('Mixed domains in related group');
   if(!domains.has(domain))domains.set(domain,{key:domain,total:0,used:0,categories:[],pos:0});
   const d=domains.get(domain);
   let category=d.categories[d.categories.length-1];
   if(!category||category.code!==g.category){category={code:g.category,blocks:[],size:0};d.categories.push(category);}
   const ids=members.map(t=>t.topicId);
   for(const id of ids){if(seen.has(id))throw Error('Duplicate related group topic');seen.add(id);}
   category.blocks.push({code:g.code,label:g.label,ids});category.size+=ids.length;d.total+=ids.length;
  }
  if(seen.size!==wanted.size)throw Error('연관 그룹 누락');
  const queue=[];let last=null;
  while(true){
   const available=[...domains.values()].filter(d=>d.pos<d.categories.length);
   if(!available.length)break;
   const choices=available.length>1?available.filter(d=>d.key!==last):available;
   choices.sort((a,b)=>(a.used+a.categories[a.pos].size/2)/a.total-(b.used+b.categories[b.pos].size/2)/b.total||cmp(a.key,b.key));
   const d=choices[0],category=d.categories[d.pos++];
   for(const b of category.blocks){
    // Existing, preserved schedule labels may occupy the old group code. Never
    // overwrite such a label; use a deterministic alternate only on conflict.
    let code=b.code,serial=0;
    while(Object.prototype.hasOwnProperty.call(labels,code)&&labels[code]!==b.label){
     const tail='-M'+(++serial);code=b.code.slice(0,32-tail.length)+tail;
    }
    labels[code]=b.label;queue.push({code,ids:b.ids,domain:d.key,category:category.code});
   }
   d.used+=category.size;last=d.key;
  }
  return queue;
 }
 // Existing plans supply their original daily counts. New plans use the same
 // mixed category queue with an equal daily target. Cut only at a date boundary.
 function allocate(days,idx,topics,labels,dailyCounts){
  if(!days.length){if(topics.length)throw Error('학습일이 없습니다.');return;}
  const total=topics.length;
  const counts=dailyCounts??days.map((_,i)=>Math.floor((i+1)*total/days.length)-Math.floor(i*total/days.length));
  if(counts.length!==days.length||counts.some(x=>!Number.isInteger(x)||x<0)||counts.reduce((a,b)=>a+b,0)!==total)throw Error('Invalid daily topic counts');
  const queue=mixedBlocks(idx,topics,labels);
  let pos=0,offset=0,assigned=0;
  for(let i=0;i<days.length;i++){
   const day=days[i];day.ids=[];day.groups=[];
   let remaining=counts[i];
   while(remaining){
    const b=queue[pos];if(!b)throw Error('학습 토픽 배정 누락');
    const ids=b.ids.slice(offset,offset+remaining);
    day.ids.push(...ids);day.groups.push(...ids.map(()=>b.code));
    remaining-=ids.length;assigned+=ids.length;offset+=ids.length;
    if(offset===b.ids.length){pos++;offset=0;}
   }
  }
  if(pos!==queue.length||offset!==0||assigned!==total)throw Error('학습 토픽 배정 누락');
 }
 return {index,compare,allocate};
});
