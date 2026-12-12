import test from 'node:test';import assert from 'node:assert/strict';
import {guardDraftActions,exactPolicyAnswer} from './answer-safety';
test('conditional guidance is unchanged; invented execution is removed',()=>{
 const policy='관련 사고급보 작성 시 보험 접수가 가능합니다.';
 assert.deepEqual(guardDraftActions(policy),{content:policy,changed:false});
 assert.equal(guardDraftActions('보험 접수 완료 후 보험사가 연락합니다.').changed,false);
 for(const text of ['보험 접수를 완료했습니다.','이미 보상금을 지급하였습니다.','담당 부서에 전달하였습니다.']){
  const result=guardDraftActions(text);assert.equal(result.changed,true);assert.match(result.content,/확인이 필요/);
 }
});
test('only exact, unambiguous policy evidence can bypass generation',()=>{
 const c={content:'보험 접수 방법',department:'승무처',response:'관련 사고급보 작성 시 보험 접수가 가능합니다.'};
 assert.equal(exactPolicyAnswer(c.content,c.department,[c],0),c.response);
 assert.equal(exactPolicyAnswer('다른 사고 보험 접수 방법',c.department,[c],0),null);
 assert.equal(exactPolicyAnswer(c.content,'다른부서',[c],0),null);
 for(const response of ['접수를 완료했습니다.','홍길동 고객님 안녕하십니까.','담당 연락처는 02-1234-5678 입니다.'])assert.equal(exactPolicyAnswer(c.content,c.department,[{...c,response}],0),null);
 assert.equal(exactPolicyAnswer(c.content,c.department,[c,{...c,response:'다른 정책 안내 내용입니다.'}],0),null);
 assert.equal(exactPolicyAnswer(c.content,c.department,[c],1),null);
 assert.equal(exactPolicyAnswer(c.content,c.department,[{...c,exactQuestionAmbiguous:true}],0),null);
});
