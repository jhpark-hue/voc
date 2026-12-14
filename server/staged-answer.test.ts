import test from 'node:test';import assert from 'node:assert/strict';
import {generateStagedAnswer,byteChunks} from './staged-answer';
const input={question:'보험 접수 절차를 알려 주세요.',department:'승무처',cases:[{response:'사고급보 작성 시 보험 접수가 가능합니다.'}],documents:[],templateText:''};
test('CPU sections preserve UTF-8, bound prompts and do not invent a law',async()=>{
 assert.equal(byteChunks('가나다🙂',6).join(''),'가나다🙂');let calls=0;
 const r=await generateStagedAnswer(input,async(p)=>{calls++;assert.ok(Buffer.byteLength(p)<3200);return {model:'fake',created_at:'',response:calls===1?'보험 접수 절차에 대한 문의입니다.':'사고급보 작성 시 보험 접수가 가능합니다.',done:true,done_reason:'stop'};});
 assert.equal(calls,2);assert.equal(r.incomplete,false);assert.match(r.response,/법적 근거를 확인하지 못/);assert.doesNotMatch(r.response,/접수를 완료/);
});
test('truncated content is discarded and retry is bounded',async()=>{
 let calls=0;const r=await generateStagedAnswer(input,async()=>({model:'fake',created_at:'',response:'유출되면 안 되는 미완성 문장',done:true,done_reason:'length',eval_count:++calls}));
 assert.equal(r.incomplete,true);assert.equal(calls,4);assert.doesNotMatch(r.response,/유출되면/);assert.equal(r.trace.filter(t=>t.status==='truncated').length,4);
});
test('hallucinated summary and deadline cannot contaminate later sections',async()=>{
 const r=await generateStagedAnswer({...input,cases:[{response:'보험 접수 후 보험사에서 3~5영업일 내 연락합니다.'}]},async()=>({model:'fake',created_at:'',response:'입원 서류를 보내면 보험사에서 1~2주 뒤 연락합니다.',done:true,done_reason:'stop'}));
 assert.doesNotMatch(r.response,/1~2주|입원 서류/);assert.match(r.response,/3~5영업일/);assert.match(r.response,/보험 접수 절차/);
 assert.ok(r.trace.some(t=>t.status==='source_quote_fallback'));
});
test('unrelated source legal labels are not promoted into an applicable law',async()=>{
 const r=await generateStagedAnswer({...input,documents:[{text:'예시법 제3조는 검증용 가상 법령 표기입니다.'}]},async()=>({model:'fake',created_at:'',response:'담당 부서 확인이 필요합니다.',done:true,done_reason:'stop'}));
 assert.doesNotMatch(r.response,/예시법 제3조/);assert.match(r.response,/법적 근거를 확인하지 못/);
});
