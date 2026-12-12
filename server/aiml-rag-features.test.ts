import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs/dist/exceljs.js';
import iconv from 'iconv-lite';
import {extractRagTable} from './rag-table';
import {LocalRagStore} from './local-rag-store';
import {evaluateAssignments} from './assignment-evaluation';
test('CSV keeps column associations, quoted line breaks, CP949 and rejects invalid data',async()=>{
 const result=await extractRagTable(iconv.encode('질문,답변\r\n"예약 문의","첫 줄\n둘째 줄"\r\n','cp949'),'정책.CSV');
 assert.equal(result.metadata.rowCount,1);assert.match(result.chunks[0].text,/답변: 첫 줄\n둘째 줄/);
 for(const text of ['질문,질문\n내용,답변','질문,답변\n','질문,\n내용,답변'])await assert.rejects(()=>extractRagTable(Buffer.from(text),'bad.csv'));
 await assert.rejects(()=>extractRagTable(Buffer.from('not excel'),'bad.xlsx'));
 await assert.rejects(()=>extractRagTable(Buffer.from('old'),'old.xls'));
});
test('XLSX imports visible sheets, cached formula values and row provenance; missing/error cache fails',async()=>{
 const book=new ExcelJS.Workbook();const a=book.addWorksheet('업무');a.addRow(['질문','답변']);a.addRow(['접수기한',{formula:'1+2',result:3}]);
 const b=book.addWorksheet('추가');b.addRow(['질문','답변']);b.addRow(['예약문의','답변 내용']);const hidden=book.addWorksheet('비공개',{state:'hidden'});hidden.addRow(['열']);hidden.addRow(['숨김 내용']);
 const read=await extractRagTable(Buffer.from(await book.xlsx.writeBuffer()),'test.xlsx');assert.equal(read.metadata.rowCount,2);assert.match(read.chunks[0].text,/시트: 업무 \/ 행: 2/);assert.match(read.chunks[0].text,/답변: 3/);assert.ok(!read.chunks.some(x=>x.text.includes('숨김 내용')));
 a.getCell('B2').value={formula:'1+2'};await assert.rejects(()=>book.xlsx.writeBuffer().then(v=>extractRagTable(Buffer.from(v),'bad.xlsx')),/수식 결과/);
});
test('Local document RAG survives reload and isolates department/category and model space',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rag-store-'));const file=path.join(dir,'docs.jsonl');
 try{let store=new LocalRagStore(file);await store.upsert([{id:'a',ragDataId:'doc',chunkIndex:0,department:'부서A',category:'문의',fileName:'a.csv',text:'답변 원문',startPage:0,endPage:0,embedding:[1,0]}],'m',2);
 store=new LocalRagStore(file);assert.equal((await store.search([1,0],'m',2,{department:'부서A',category:'문의'}))[0].text,'답변 원문');assert.deepEqual(await store.search([1,0],'m',2,{department:'부서B'}),[]);assert.deepEqual(await store.search([1,0],'m',2,{category:'칭찬'}),[]);
 await assert.rejects(()=>new LocalRagStore(file).search([1,0],'different',2,{}));await store.remove('doc','m',2);assert.deepEqual(await new LocalRagStore(file).search([1,0],'m',2,{}),[]);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('Assignment scoring uses exact gold labels, excludes unmatched/ambiguous/invalid rows and scores zero honestly',()=>{
 const p=[{petitionNumber:'1',title:'질문',content:'문의 내용',department:'고객홍보처'},{petitionNumber:'2',title:'질문2',content:'내용2',department:'정보사업처'},{title:'중복',content:'중복내용',department:'A'},{title:'중복',content:'중복내용',department:'B'}];
 const r=evaluateAssignments(p,[{민원번호:'1',정답부서:'고객홍보처'},{민원제목명:'질문2',민원내용:'내용2',민원담당부서:'디지털혁신처'},{민원번호:'1',정답부서:'홍보처'},{민원번호:'없음',정답부서:'A'},{민원제목명:'중복',민원내용:'중복내용',민원담당부서:'A'},{부서:'A'}]);
 assert.equal(r.totalPetitions,3);assert.equal(r.totalCorrect,2);assert.equal(r.overallAccuracy,66.67);assert.equal(r.unmatchedRows,1);assert.equal(r.ambiguousRows,1);assert.equal(r.invalidRows,1);
 assert.equal(evaluateAssignments(p,[{민원번호:'1',정답부서:'틀린부서'}]).overallAccuracy,0);
});

import {evaluateCurrentClassifier} from './current-model-evaluation';
test('Current-model evaluation never sends gold departments into prediction and counts failures honestly',async()=>{
 const inputs:string[]=[];const rows=[{민원제목명:'질문A',민원내용:'환불 문의',민원담당부서:'정답A'},{민원제목명:'질문B',민원내용:'앱 문의',민원담당부서:'정답B'},{민원제목명:'질문A',민원내용:'환불 문의',민원담당부서:'정답A'}];
 const result=await evaluateCurrentClassifier(rows,100,async text=>{inputs.push(text);if(text.includes('질문B'))throw Error('model outage');return {department:'정답A'};});
 assert.equal(result.totalPetitions,2);assert.equal(result.totalCorrect,1);assert.equal(result.failedRows,1);assert.equal(result.duplicateRows,1);assert.equal(result.overallAccuracy,50);assert.ok(inputs.every(x=>!x.includes('정답')));
});

test('Conflicting gold labels for the same question are excluded from current-model sampling',async()=>{
 let called=0;const result=await evaluateCurrentClassifier([{content:'동일 질문',부서:'A'},{content:'동일 질문',부서:'B'}],100,async()=>{called++;return {department:'A'};});
 assert.equal(result.ambiguousQuestions,1);assert.equal(result.totalPetitions,0);assert.equal(called,0);
});

test('Current-model cohort hash is stable across input ordering and classifier changes',async()=>{
 const rows=[{content:'첫 질문',부서:'A'},{content:'다음 질문',부서:'B'}];
 const before=await evaluateCurrentClassifier(rows,100,async()=>({department:'A'}));
 const after=await evaluateCurrentClassifier([...rows].reverse(),100,async()=>({department:'B'}));
 assert.match(before.sampleHash,/^[a-f0-9]{64}$/);assert.equal(before.sampleHash,after.sampleHash);
});
import test from 'node:test';
import assert from 'node:assert/strict';
import {extractRagTable} from './rag-table';
test('Long table cells retain the row reference on every UTF-8-safe chunk',async()=>{
 const long='긴 회신 문자열입니다. '.repeat(500);const r=await extractRagTable(Buffer.from('질문,답변\n문의,'+long),'long.csv');assert.ok(r.chunks.length>1);assert.ok(r.chunks.every(c=>c.text.startsWith('시트: CSV / 행: 2\n')&&Buffer.byteLength(c.text)<=2000));
});
