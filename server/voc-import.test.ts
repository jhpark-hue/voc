import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseVocReplyCsv } from './voc-csv';
import { readVocVectorSnapshot, writeVocVectorSnapshot } from './voc-vector-snapshot';
import { MilvusVectorStore } from './milvus-vector-store';
import { localLLM } from './local-llm';

test('CSV requires actual replies and preserves long multiline answers',()=>{
 const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
 const reply='실제 회신 내용입니다.\n'.repeat(200);
 const text=[['민원제목명','민원담당부서','민원내용','회신내용'],['앱 오류','정보사업처','앱 접속 오류에 대한 문의입니다.',reply],['누락','정보사업처','앱 오류 관련 문의입니다.','']].map(r=>r.map(quote).join(',')).join('\n');
 const result=parseVocReplyCsv(Buffer.from(text),new Set(['디지털혁신처']));
 assert.equal(result.records.length,1);assert.equal(result.rejected,1);
 assert.equal(result.records[0].response,reply.trim());assert.equal(result.records[0].department,'디지털혁신처');
 assert.throws(()=>parseVocReplyCsv(Buffer.from('민원제목명,민원담당부서,민원내용\na,b,c'),new Set()),/회신내용/);
});

test('snapshot is complete, model-bound, and atomically keeps last good version',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'voc-snapshot-'));const file=path.join(dir,'snapshot.jsonl');
 const vectors=[{embedding:[1,0,0],response:'회신\n'.repeat(1000)}];
 await writeVocVectorSnapshot(file,'MINON-test',3,vectors);
 assert.deepEqual(await readVocVectorSnapshot(file,'MINON-test',3),vectors);
 await assert.rejects(readVocVectorSnapshot(file,'another-model',3),/mismatch/);
 await assert.rejects(writeVocVectorSnapshot(file,'MINON-test',3,[{embedding:[1,0]}]));
 assert.deepEqual(await readVocVectorSnapshot(file,'MINON-test',3),vectors);
 await fs.appendFile(file,'{}\n');await assert.rejects(readVocVectorSnapshot(file,'MINON-test',3));
});

test('VOC fallback import preserves replies, deduplicates, and reloads a small index',async()=>{
 const cwd=process.cwd(),dir=await fs.mkdtemp(path.join(os.tmpdir(),'voc-import-'));
 const originalBatch=localLLM.generateEmbeddingBatch,originalName=localLLM.getLoadedModelName;
 try {
  process.chdir(dir);
  localLLM.getLoadedModelName=()=> 'fixture-model';
  localLLM.generateEmbeddingBatch=async texts=>texts.map(()=>Array(1024).fill(1/32));
  const store=new MilvusVectorStore() as any;
  store.isInitialized=true;store.isFallbackMode=true;store.embeddingDimension=1024;
  const row={petition_number:'fixture',title:'문의',content:'민원 내용입니다.'.repeat(200),department:'디지털혁신처',category_main:'앱',category_sub:'로그인',response:'실제 답변입니다.'.repeat(300)};
  const first=await store.bulkImportVocData([row,row]);
  assert.equal(first.imported,1);assert.equal(first.skipped,1);
  assert.equal((await store.getVectors())[0].response,row.response);
  assert.equal((await store.getVectors())[0].content,row.content);
  assert.equal(store.getTopKFast(Array(1024).fill(1/32),5,'고객홍보처').length,0);
  assert.equal(store.getTopKFast(Array(1024).fill(1/32),5,'디지털혁신처').length,1);
  const second=await store.bulkImportVocData([row]);assert.equal(second.imported,0);assert.equal(second.skipped,1);
  const restored=new MilvusVectorStore() as any;restored.embeddingDimension=1024;
  assert.equal(await restored.loadFallbackVectorsFromDisk(),true);assert.equal(restored.vectorCount,1);
  assert.equal(restored.fallbackVectors[0].response,row.response);
 } finally {process.chdir(cwd);localLLM.generateEmbeddingBatch=originalBatch;localLLM.getLoadedModelName=originalName;}
});
