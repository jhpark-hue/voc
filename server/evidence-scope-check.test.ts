import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBoundEvidence} from './evidence-bound-answer-hybrid';
import {prepareEvidenceScopeCheck,renderScopeCheckedAnswer,renderUnitApplicability} from './evidence-scope-check';
import {generateEvidenceBoundAnswer} from './evidence-bound-answer';
const prepared=()=>prepareBoundEvidence({question:'안전점검 신청 절차는 무엇인가요?',department:'시설',cases:[],documents:[{text:'안전점검 신청은 관련 서류를 제출하여야 합니다.'}],templateText:''});

test('scope checks require both the subject and the issue to agree',()=>{
 const p=prepared();
 assert.equal(prepareEvidenceScopeCheck(p,'질문').schema.properties.checks.minItems,1);
 for(const [sameSubject,answersIssue] of [[false,true],[true,false],[false,false]]){
  assert.equal(renderScopeCheckedAnswer(p,JSON.stringify({checks:[{id:'E1',sameSubject,answersIssue}]})).abstained,true);
 }
 const r=renderScopeCheckedAnswer(p,JSON.stringify({checks:[{id:'E1',sameSubject:true,answersIssue:true}]}));
 assert.equal(r.abstained,false);assert.equal(r.sources[0].text,p.units[0].text);
});

test('incomplete, duplicate, invented and non-boolean checks fail closed',()=>{
 const p=prepared();
 for(const checks of [[],[{id:'E9',sameSubject:true,answersIssue:true}],[{id:'E1',sameSubject:'true',answersIssue:true}],[{id:'E1',sameSubject:true,answersIssue:true,answer:'처리 완료'}],[{id:'E1',sameSubject:true,answersIssue:true},{id:'E1',sameSubject:true,answersIssue:true}]]){
  const r=renderScopeCheckedAnswer(p,JSON.stringify({checks}));assert.equal(r.abstained,true);assert.equal(r.invalidSelection,true);
 }
 assert.equal(renderScopeCheckedAnswer(p,'{"selected":["E1"]}').abstained,true);
 assert.equal(renderScopeCheckedAnswer(p,'{}',true).abstained,true);
});

test('experimental generation requires opt-in and the scope format cannot become customer text',async()=>{
 const saved=[process.env.VOC_RAG_HYBRID_EVIDENCE,process.env.VOC_RAG_SCOPE_CHECK];
 try{
  const input={question:'안전점검 신청 절차는 무엇인가요?',department:'시설',cases:[],documents:[{text:'안전점검 신청은 관련 서류를 제출하여야 합니다.'}],templateText:''};
  delete process.env.VOC_RAG_HYBRID_EVIDENCE;delete process.env.VOC_RAG_SCOPE_CHECK;
  const baseline=await generateEvidenceBoundAnswer(input,async(_p,t)=>{assert.equal(t,96);return '{"selected":["E1"]}';});
  assert.equal(baseline.version,'source-selection-v1');
  process.env.VOC_RAG_HYBRID_EVIDENCE='1';process.env.VOC_RAG_SCOPE_CHECK='1';
  const checked=await generateEvidenceBoundAnswer(input,async(p,t)=>{
   assert.equal(t,32);assert.match(p,/direct/);
   return '{"decision":"direct"}';
  });
  assert.equal(checked.abstained,false);assert.doesNotMatch(checked.response,/checks|sameSubject/);
 }finally{
  for(const [i,key] of ['VOC_RAG_HYBRID_EVIDENCE','VOC_RAG_SCOPE_CHECK'].entries()){
   if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i];
  }
 }
});

test('unit enum decisions admit direct evidence only and never customer text',()=>{
 const p=prepared();
 for(const raw of ['{"decision":"other"}','{"decision":"unknown"}','{"decision":"direct","answer":"처리 완료"}','{"decision":true}','not json'])assert.equal(renderUnitApplicability(p,[{id:'E1',raw}]).abstained,true);
 const r=renderUnitApplicability(p,[{id:'E1',raw:'{"decision":"direct"}'}]);
 assert.equal(r.abstained,false);assert.equal(r.sources[0].text,p.units[0].text);
 assert.equal(renderUnitApplicability(p,[]).invalidScopeChecks,1);
 assert.equal(renderUnitApplicability(p,[{id:'E9',raw:'{"decision":"direct"}'}]).abstained,true);
 assert.equal(renderUnitApplicability(p,[{id:'E1',raw:'{"decision":"direct"}',truncated:true}]).abstained,true);
 assert.equal(renderUnitApplicability(p,[{id:'E1',raw:'{"decision":"direct"}'},{id:'E1',raw:'{"decision":"other"}'}]).abstained,true);
});
