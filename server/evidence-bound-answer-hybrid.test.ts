import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBoundEvidence, renderBoundAnswer, generateEvidenceBoundAnswer, type BoundInput} from './evidence-bound-answer-hybrid';
const input: BoundInput={question:'시설 안전점검 신청 대상과 절차를 알려 주세요.',department:'시설관리',cases:[],documents:[],templateText:''};
test('historical people, places and completed/ongoing actions cannot become selectable evidence',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,response:[
  '김민수 고객님께 안전점검 신청 절차를 안내하였습니다.',
  '서울시 강남구에서 안전점검 신청을 완료했습니다.',
  '안전점검 신청은 현재 처리 중입니다.',
  '안전점검 신청 결과는 김민수 담당자에게 확인해야 합니다.',
  '안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'
 ].join('\n')}]});
 assert.equal(p.units.length,1);assert.doesNotMatch(p.prompt!,/김민수|서울시|처리 중|완료했습니다/);
 const r=renderBoundAnswer(p,'{"selected":["E1"]}');assert.equal(r.abstained,false);assert.match(r.response,/관련 서류를 제출/);
 assert.doesNotMatch(r.response,/김민수|강남구|완료했습니다/);
});
test('the model cannot introduce a name, place, deadline or completion through arbitrary output',()=>{
 const p=prepareBoundEvidence({...input,documents:[{text:'안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'}]});
 for(const raw of ['{"selected":["E99"]}','{"selected":["E1"],"answer":"서울시 김민수 환불 완료"}','서울시에서 처리를 완료했습니다.','{"selected":["E1"]} 추가 내용','{"selected":["E1",42]}']){
  const r=renderBoundAnswer(p,raw);assert.equal(r.abstained,true);assert.doesNotMatch(r.response,/서울시|김민수|환불 완료/);
 }
 assert.equal(renderBoundAnswer(p,'{"selected":["E1"]}',true).abstained,true);
});
test('conditional policy preserves its exception as one indivisible unit',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,response:'가. 안전점검 신청 후 서류 검토가 완료되면 점검 일정을 협의할 수 있습니다.\n나. 다만, 예산이 소진된 경우 신청이 불가합니다.'}]});
 assert.equal(p.units.length,1);const r=renderBoundAnswer(p,'{"selected":["E1"]}');
 assert.match(r.response,/완료되면/);assert.match(r.response,/예산이 소진/);assert.equal(r.abstained,false);
});
test('no evidence and unrelated or cross-department evidence abstain without a model call',async()=>{
 let calls=0;const r=await generateEvidenceBoundAnswer({...input,cases:[{department:'다른부서',response:'안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'}],documents:[{text:'보험 접수 후 보험사에서 보상 여부를 판단할 수 있습니다.'}]},async()=>{calls++;return '{}';});
 assert.equal(calls,0);assert.equal(r.abstained,true);assert.equal(r.reviewRequired,true);
});
test('selection context excludes old inquiry/title and retains source identifiers',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,response:'안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'}]});
 const r=renderBoundAnswer(p,'{"selected":["E1","E1"]}');assert.equal(r.sources.length,1);assert.equal(r.sources[0].source,'case-1');
 assert.equal(r.sources[0].text,p.units[0].text);assert.equal(r.reviewRequired,true);
});
test('anonymization, line wrapping and historical shorthand cannot escape the evidence filter',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,response:[
  '○ ○○회사는 안전점검 신청에 따라 잔금을 지급할 수 없는 상태이고,',
  '이 사건에 관하여 별도로 소송을 제기함.',
  '○ 민원요구사항에 따라 현장으로 이첩함',
  '○ 앞으로 안전점검 신청 관련 안내를 철저히 하겠습니다.',
  '○ 안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'
 ].join('\n')}]});
 assert.equal(p.units.length,1);assert.doesNotMatch(p.prompt!,/지급할 수 없는|이첩함|소송|하겠습니다/);
});
test('an oversized question is withheld rather than silently losing its final condition',async()=>{
 let calls=0;
 const r=await generateEvidenceBoundAnswer({...input,question:input.question.repeat(120)+'단, 위 신청은 취소합니다.',documents:[{text:'안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.'}]},async()=>{calls++;return '{"selected":["E1"]}';});
 assert.equal(calls,0);assert.equal(r.abstained,true);assert.equal(r.questionOverBudget,true);
});
test('the exact-policy CPU fast path requires an unambiguous and wholly preserved policy',async()=>{
 const question='안전점검 신청 절차를 알려 주세요.',response='안전점검 신청은 대상 시설의 관리자가 관련 서류를 제출해야 합니다.';let calls=0;
 const exact={...input,question,cases:[{content:question,department:input.department,response}]};
 const r=await generateEvidenceBoundAnswer(exact,async()=>{calls++;return '{"selected":["E1"]}';});
 assert.equal(r.exactPolicy,true);assert.equal(calls,0);assert.match(r.response,/관련 서류를 제출/);
 const ambiguous=await generateEvidenceBoundAnswer({...exact,cases:[{...exact.cases[0],exactQuestionAmbiguous:true}]},async()=>{calls++;return '{"selected":["E1"]}';});
 assert.equal(ambiguous.exactPolicy,false);assert.equal(calls,1);
 const historical=await generateEvidenceBoundAnswer({...exact,cases:[{...exact.cases[0],response:response+'\n서울시에서 신청 처리를 완료했습니다.'}]},async()=>{calls++;return '{"selected":["E1"]}';});
 assert.equal(historical.exactPolicy,false);assert.doesNotMatch(historical.response,/서울시|완료했습니다/);
});
test('one source bundle retains separate procedural steps and their numbered exception',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,content:'안전점검 신청과 서류 확인 절차',response:'가. 안전점검 신청은 관련 서류를 제출하여야 합니다. 나. 안전점검 신청 서류는 관리자가 확인하여야 합니다. 다. 다만, 대상 시설이 아닌 경우 신청이 불가합니다.'}]});
 assert.equal(p.units.length,1);const r=renderBoundAnswer(p,'{"selected":["E1"]}');
 assert.match(r.response,/서류를 제출/);assert.match(r.response,/관리자가 확인/);assert.match(r.response,/아닌 경우 신청이 불가/);
 assert.equal(p.units[0].scopeQuestion,'안전점검 신청과 서류 확인 절차');
});

test('wider retrieval still excludes another village, company and historical site',()=>{
 const p=prepareBoundEvidence({...input,cases:[{department:input.department,response:[
  '영흥면 주민은 안전점검 신청에 필요한 서류를 제출해야 합니다.',
  '당사는 안전점검 신청에 필요한 서류를 제출해야 합니다.',
  '해당 사업장은 안전점검 신청이 불가합니다.',
  '안전점검 신청 관리 절차에 따라 서류를 제출하여야 합니다.'
 ].join('\n')}]});
 assert.equal(p.units.length,1);assert.doesNotMatch(p.prompt!,/영흥면|당사는|해당 사업장/);
 assert.match(p.units[0].text,/신청 관리 절차/);
});

test('a normative investigation requirement is not a completed investigation of this petition',()=>{
 const text='시설 안전점검 신청 자료는 조사 결과와 평가 기준을 포함하여 제출하여야 합니다.';
 const p=prepareBoundEvidence({...input,documents:[{text}]});
 assert.equal(p.units.length,1);assert.equal(p.units[0].text,text);
 const historical=prepareBoundEvidence({...input,cases:[{department:input.department,response:text}]});
 assert.equal(historical.units.length,0);
});
