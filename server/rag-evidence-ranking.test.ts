import test from 'node:test';import assert from 'node:assert/strict';
import {RagEvidenceIndex,mergeRagEvidence} from './rag-evidence-ranking';
test('rare full-question terms and policy bodies are searchable without a gold file',()=>{
 const refs=[{id:'generic',department:'안전',content:'시설 안전 점검 문의',response:'안전점검은 관련 법규에 따라 실시하여야 합니다.'},
 {id:'specific',department:'안전',content:'구조적 안전성 확인 서류 문의',response:'고용되지 않은 기술사가 구조검토를 하고 구조계산서에는 시공사와 감리자가 서명 또는 날인하여야 합니다.'}];
 const index=new RagEvidenceIndex(refs);const r=index.search('구조계산서의 감리자 날인과 고용되지 않은 기술사의 확인이 필요한가요?','안전');
 assert.equal(r[0].id,'specific');assert.equal(refs.length,2);
});
test('department boundaries, immutable source rows and fusion deduplication are preserved',()=>{
 const a={id:'a',department:'부서1',content:'시설물 정기점검 제출 절차',response:'시설물 정기점검 신청은 서류를 제출해야 합니다.'};
 const b={...a,id:'b',department:'부서2'};const index=new RagEvidenceIndex([a,b]);
 assert.deepEqual(index.search('시설물 정기점검 신청','부서1').map(r=>r.id),['a']);
 const result=mergeRagEvidence([a,b],[a],4);assert.deepEqual(result.map(r=>r.id),['a','b']);assert.equal(a.response,result[0].response);
});
