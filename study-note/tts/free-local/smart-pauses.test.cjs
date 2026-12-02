'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSpeechPlan,pauseOptions,PAUSE_DEFAULTS}=require('./controller.js');
const verify=(raw,options={},items=null)=>{
  const plan=buildSpeechPlan(raw,options,items);
  assert.equal(plan.map(x=>x.text).join(''),raw,'original must remain exactly reconstructible');
  assert.ok(plan.every(x=>Array.from(x.text).length<=110&&Number.isInteger(x.pauseAfter)&&x.pauseAfter>=0));
  return plan;
};
const marks=plan=>plan.filter(x=>x.kind!=='none').map(x=>[x.text.trim(),x.kind,x.pauseAfter]);
const userExample='**분석관점:**\n\n1. 고객 (Customer): 고객 니즈·시장규모·구매행동 분석\n2. 경쟁사 (Competitor): 경쟁사 전략·점유율·강약점 분석\n3. 자사 (Company): 자사 핵심역량·자원·성과 분석';
test('the exact 3C complaint: heading, customer, competitor, company',()=>{
  assert.deepEqual(marks(verify(userExample)),[
    ['**분석관점:**','heading',400],
    ['1. 고객 (Customer): 고객 니즈·시장규모·구매행동 분석','item',600],
    ['2. 경쟁사 (Competitor): 경쟁사 전략·점유율·강약점 분석','item',600]
  ]);
});
const listVariants=[
  ['1. 고객\n2. 경쟁사\n3. 자사',2],
  ['1) 고객\r\n2) 경쟁사\r\n3) 자사',2],
  ['(1) 고객\n(2) 경쟁사\n(3) 자사',2],
  ['가. 고객\n나. 경쟁사\n다. 자사',2],
  ['가) 고객\n나) 경쟁사\n다) 자사',2],
  ['(가) 고객\n(나) 경쟁사\n(다) 자사',2],
  ['①고객\n②경쟁사\n③자사',2],
  ['⑲ 고객\n⑳ 경쟁사\n㉑ 자사',2],
  ['- 고객\n- 경쟁사\n- 자사',2],
  ['* 고객\n* 경쟁사\n* 자사',2],
  ['• 고객\n▪ 경쟁사\n○ 자사',2],
  ['  **1. 고객**\n  **2. 경쟁사**\n  **3. 자사**',2],
  ['1. 고객 분석 2. 경쟁사 분석 3. 자사 분석',2],
  ['분석관점: 1. 고객 분석 2. 경쟁사 분석 3. 자사 분석',2],
  ['① 고객 분석 ② 경쟁사 분석 ③ 자사 분석',2],
  ['(1) 고객 분석 (2) 경쟁사 분석 (3) 자사 분석',2],
  ['가. 고객 분석 나. 경쟁사 분석 다. 자사 분석',2],
];
for(const [raw,count] of listVariants)test('list '+raw.replace(/\r?\n/g,' / '),()=>{
  assert.equal(verify(raw).filter(x=>x.kind==='item').length,count);
});
test('paragraph and plain newline pauses without punctuation',()=>{
  const p=verify('개념을 분석\n배경을 이해\n\n새로운 문단\n다음 내용');
  assert.deepEqual(marks(p).map(x=>x.slice(1)),[['sentence',300],['paragraph',800],['sentence',300]]);
});
test('numbered heading and nested indent do not create an extra pause in a wrapped list item',()=>{
  const p=verify('1. 고객:\n   - 구매행동 분석\n     고객 데이터를 활용\n   - 수요 예측\n2. 경쟁사');
  assert.equal(p.filter(x=>x.kind==='heading').length,1);
  assert.equal(p.filter(x=>x.kind==='item').length,2);
  assert.ok(p.some(x=>x.text.includes('구매행동 분석\n     고객 데이터를 활용')));
});
test('sentences and whitespace are preserved; no double pause at a line/list boundary',()=>{
  const p=verify('첫 문장이다. 두 번째이다!\n\n세 번째이다? 네 번째이다。다섯째');
  assert.deepEqual(marks(p).map(x=>x.slice(1)),[['sentence',300],['paragraph',800],['sentence',300],['sentence',300]]);
  const q=verify('1. 고객 분석.\n2. 경쟁사 분석.');
  assert.deepEqual(marks(q).map(x=>x.slice(1)),[['item',600]]);
});
const protectedCases=[
 'IP 192.168.0.1 및 DNS 8.8.8.8 사용',
 'ITIL 4.0 및 IEEE 802.11ax 표준',
 'p = 3.14, 가용성 99.99%, v1.2.3 릴리스',
 '2026. 12. 2. 기준 통계',
 'https://example.com/v1.2?q=3.14 URL 확인',
 'admin@example.com 메일 확인',
 'e.g. example, i.e. explanation',
 'U.S. NIST 기준과 Fig. 2 참조',
 'F(x) = O(n log n) + 3.14',
 'F = A · B',
 'API 호출 (예: A. B. C.) 결과',
 '중첩 (A [B. C.] D. E.) 참조',
 '고객·경쟁사·자사 분석',
 '쉼표로 이어진 설명, 중간 문구, 마지막 문구',
 '기술 코드 '+String.fromCharCode(96)+'if (x) { f(); }'+String.fromCharCode(96)+' 보호',
 '정규식 \\(x. y.\\) 보호',
 '$$\\sum_{i=1}^n x_i. y_i$$ 계산',
 '값 = A +\n B',
 '첫 행 (아직 닫히지 않은 괄호\n2. 다음 표기\n문장.'
];
for(const raw of protectedCases)test('protected '+raw.replace(/\n/g,' / '),()=>assert.equal(marks(verify(raw)).length,0));
test('outer verified display-list delimiters only',()=>{
 const p=verify('고객 니즈 분석 · 시장 규모 분석 · 구매 행동 분석',{},['고객 니즈 분석','시장 규모 분석','구매 행동 분석']);
 assert.deepEqual(marks(p).map(x=>x.slice(1)),[['item',600],['item',600]]);
 assert.equal(marks(verify('수식 = A · B',{},['수식 = A','B'])).length,0);
 assert.equal(marks(verify('원본 · 데이터',{},['원본','변경된 데이터'])).length,0);
 assert.equal(marks(verify('항목 (A · B) 의미',{},['항목 (A','B) 의미'])).length,0);
});
test('option defaults, zero, invalid storage values, and disabled mode',()=>{
 assert.deepEqual(pauseOptions({}),PAUSE_DEFAULTS);
 assert.deepEqual(pauseOptions({smartPauses:false,pauseItem:0,pauseSentence:'300',pauseParagraph:-1,pauseField:100000}),{...PAUSE_DEFAULTS,smartPauses:false,pauseItem:0});
 assert.equal(marks(verify(userExample,{smartPauses:false})).length,0);
 assert.deepEqual(marks(verify('1. 고객\n2. 경쟁사',{pauseItem:1500})).map(x=>x.slice(1)),[['item',1500]]);
 assert.ok(verify(userExample,{pauseItem:0}).filter(x=>x.kind==='item').every(x=>x.pauseAfter===0));
});
test('code blocks, blank text, unicode, and unavoidable length splitting',()=>{
 const fence=String.fromCharCode(96).repeat(3);
 const raw=fence+'js\n1. const x = 3.14;\n2. f(x);\n'+fence;
 assert.equal(marks(verify(raw)).length,0);
 for(const v of ['','  \r\n  ','😀'.repeat(401),'a'.repeat(1000),'단어 '.repeat(400),userExample.repeat(200)])verify(v);
 const long='한글 기술 요소 설명 '.repeat(100);
 assert.equal(marks(verify(long)).length,0);
});
test('seeded generated combinations preserve every character and configured range',()=>{
 let seed=20261202;
 const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
 const atoms=['기술 요소','1. 고객','2. 경쟁사','3.14','99.99%','\r\n','\n','\n\n','(API. v2.0)','https://example.com/v1.2','·','😀','A = B + C','\t','  ','문장. ','?','①항목','다) 내용','**소제목:**'];
 for(let i=0;i<4000;i++){
   const raw=Array.from({length:1+Math.floor(next()*60)},()=>atoms[Math.floor(next()*atoms.length)]).join(next()>.5?' ':'');
   verify(raw,{smartPauses:next()>.1,pauseItem:next()>.5?600:0});
 }
});

test('compact and hierarchical authored lists preserve number-label pairs',()=>{
 for(const raw of ['1.고객\n2.경쟁사\n3.자사','1)고객 2)경쟁사 3)자사','(1)고객 (2)경쟁사 (3)자사','가.고객\n나.경쟁사\n다.자사','①고객②경쟁사③자사','A. 고객\nB. 경쟁사\nC. 자사','a) 고객 b) 경쟁사 c) 자사','1.1. 고객\n1.2. 경쟁사\n1.3. 자사']){
   const p=verify(raw);
   assert.deepEqual(marks(p).map(x=>x.slice(1)),[['item',600],['item',600]],raw);
 }
 for(const raw of ['v1.2.3 릴리스','1.25 Gbps','1.2.3.4 IP','A.B.C. 약어','①②③ 번호 기호']){
   assert.equal(marks(verify(raw)).length,0,raw);
 }
});

test('all eight study headings use the actual UI labels and retain exact source bodies',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const {FIELDS,withFieldHeading}=require('./controller.js');
 const html=fs.readFileSync(path.resolve(__dirname,'../../study-note.html'),'utf8');
 assert.deepEqual(FIELDS.slice(1).map(f=>f[2]),['개념','등장배경','필요성','특징','기술요소/구성요소','키워드','암기법','관련토픽']);
 assert.equal(new Set(FIELDS.map(f=>f[0])).size,9);
 for(const field of FIELDS.slice(1)){
   assert.ok(html.includes('<h3>'+field[2]+'</h3>'));
   assert.ok(html.includes('id="'+field[3]+'"'));
   const raw=' 1. 원문\n2. 데이터 (API 1.2)\n ';
   const parts=verify(raw);
   const snapshot=JSON.stringify(parts);
   const result=withFieldHeading(field,parts,{});
   assert.deepEqual(result[0],{text:field[2],kind:'fieldHeading',pauseAfter:400});
   assert.equal(result.slice(1).map(x=>x.text).join(''),raw);
   assert.equal(JSON.stringify(parts),snapshot);
   assert.deepEqual(withFieldHeading(field,[],{}),[]);
   assert.equal(withFieldHeading(field,parts,{smartPauses:false})[0].pauseAfter,0);
   assert.equal(withFieldHeading(field,parts,{pauseItem:200})[0].pauseAfter,200);
 }
 const title=verify('3C 분석');
 assert.equal(withFieldHeading(FIELDS[0],title,{}),title);
});
