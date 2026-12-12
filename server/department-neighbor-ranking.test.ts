import test from 'node:test';
import assert from 'node:assert/strict';
import { rankDepartmentNeighbors as rank } from './department-neighbor-ranking';

const n = (department: string, similarity: number, content: string) => ({
  department, similarity, content, title: '문의',
});

test('a close semantic neighbor outweighs numerous distant majority examples', () => {
  const result = rank([n('디지털혁신처', .97, '로그인 불가'),
    ...Array.from({ length: 29 }, (_, i) => n('영업기획처', .7, `요금 ${i}`))]);
  assert.equal(result?.department, '디지털혁신처');
  assert.equal(result?.candidates.reduce((s, c) => s + c.count, 0), 5);
  assert.ok(result!.confidence <= .95);
});

test('duplicate questions cannot manufacture a department majority', () => {
  const original = [n('A', .85, '첫 문의'), n('B', .9, '다른 문의')];
  const duplicated = [...original, ...Array.from({ length: 25 }, () => n('A', .85, '첫  문의'))];
  assert.deepEqual(rank(duplicated), rank(original));
});

test('same question with conflicting stored departments is excluded', () => {
  const result = rank([n('A', .99, '중복'), n('B', .99, '중복'), n('C', .8, '유효 문의')]);
  assert.equal(result?.department, 'C');
  assert.equal(result?.conflictingQuestions, 1);
});

test('invalid or missing evidence does not create a default department', () => {
  assert.equal(rank([]), null);
  assert.equal(rank([n('A', NaN, '문의'), n('A', -1, '문의'), n('B', 2, '문의'),
    n('', .9, '문의'), n('C', .9, '')]), null);
});

test('close votes are marked for review and ties do not depend on input order', () => {
  const inputs = [n('A', .9, '문의A'), n('B', .9, '문의B')];
  assert.equal(rank(inputs)?.needsReview, true);
  assert.deepEqual(rank(inputs), rank([...inputs].reverse()));
  assert.match(rank(inputs)!.reasoning, /확률 아님/);
});

test('a weak nearest neighbor requires review even with unanimous votes', () => {
  assert.equal(rank([n('A', .3, '약한 문의')])?.needsReview, true);
});

import { getDepartmentRecommendation, milvusVectorStore, MilvusVectorStore } from './milvus-vector-store';
import { localLLM } from './local-llm';

test('exact RAG lookup avoids reembedding and preserves conflicts beyond result limit',async()=>{
 const store:any=new MilvusVectorStore();
 store.fallbackVectors=[{id:'a',department:'승무처',content:'보험 접수',response:'첫 번째 정책',embedding:[1,0]}, {id:'b',department:'승무처',content:'보험 접수',response:'상충하는 정책',embedding:[0,1]}];
 store.buildPreNormedIndex();store.generateEmbedding=async()=>{throw Error('Unnecessary reembedding');};
 const rows=await store.searchSimilarByDepartmentFallback('보험   접수','승무처',1);
 assert.equal(rows.length,1);assert.equal(rows[0].exactQuestionAmbiguous,true);
 assert.equal(store.exactQuestions.has('다른부서\0보험 접수'),false);
});

test('configured MINON uses raw neighbors without invoking legacy keyword classification', async t => {
  const previousModel = process.env.MINON_MODEL;
  const originalSearch = milvusVectorStore.searchDepartmentNeighbors;
  const originalKeyword = localLLM.keywordClassifyDepartment;
  t.after(() => {
    if (previousModel === undefined) delete process.env.MINON_MODEL;
    else process.env.MINON_MODEL = previousModel;
    milvusVectorStore.searchDepartmentNeighbors = originalSearch;
    localLLM.keywordClassifyDepartment = originalKeyword;
  });
  process.env.MINON_MODEL = 'test-minon-1024';
  milvusVectorStore.searchDepartmentNeighbors = async () => [
    { ...n('디지털혁신처', .98, '앱에서 예약 조회 오류'), id: 'case', petitionNumber: '1', category: '', response: '', embedding: [] },
  ];
  localLLM.keywordClassifyDepartment = () => { throw new Error('Legacy keyword path called'); };
  const result = await getDepartmentRecommendation('예약 취소 앱 오류');
  assert.equal(result.department, '디지털혁신처');
  assert.match(result.reasoning, /거리 가중 투표/);
});

test('configured MINON propagates inference failure and rejects an empty index', async t => {
  const previousModel = process.env.MINON_MODEL;
  const originalSearch = milvusVectorStore.searchDepartmentNeighbors;
  t.after(() => {
    if (previousModel === undefined) delete process.env.MINON_MODEL;
    else process.env.MINON_MODEL = previousModel;
    milvusVectorStore.searchDepartmentNeighbors = originalSearch;
  });
  process.env.MINON_MODEL = 'test-minon-1024';
  milvusVectorStore.searchDepartmentNeighbors = async () => [];
  await assert.rejects(getDepartmentRecommendation('민원'), /분류 근거가 없습니다/);
  milvusVectorStore.searchDepartmentNeighbors = async () => { throw new Error('MINON unavailable'); };
  await assert.rejects(getDepartmentRecommendation('민원'), /MINON unavailable/);
});
