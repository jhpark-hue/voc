/** Read-only XLSX/CSV extraction for the supplied multi-domain evaluation.
 * Usage: node scripts/evaluations/build-civil-cohort.mjs INPUT_DIR PRIVATE_OUTPUT_DIR
 * Original workbooks are never modified. Raw outputs must not be committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import iconv from 'iconv-lite';
import {parse} from 'csv-parse/sync';

const [inputDir, outputDir] = process.argv.slice(2);
if (!inputDir || !outputDir) throw Error('Specify input directory and private output directory');
process.umask(0o077);
fs.mkdirSync(outputDir, {recursive:true});
const files = [
  ['연번45. 민원 주요 Q&A(2016년)_정부3.0 제출용.xlsx','actual_question_reply'],
  ['민원주요Q&A.xlsx','actual_question_reply'],
  ['민원접수 및 처리내역_2014년.xlsx','actual_question_reply'],
  ['민원내용 및 처리결과_2015년.xlsx','actual_question_reply'],
  ['민원관련 조사 및 처리결과(2017)_상생협력부.xlsx','actual_question_reply'],
  ['10. 민원 주요 Q&A.xlsx','actual_question_reply'],
  ['충청남도_민원현황_20251130.csv','aggregate_only'],
  ['제주특별자치도_상하수도민원안내_20260909.csv','procedure_guide'],
  ['울산광역시도시공사_민원 상세 가공처리 데이터_20261208.csv','routing_only'],
  ['서울특별시 금천구_민원 접수처리 현황_20261130.csv','aggregate_only'],
  ['대구광역시 달서구_민원편람_20250507.csv','procedure_guide'],
  ['국토안전관리원_민원데이터_20250101.csv','actual_question_reply'],
  ['국민권익위원회_고충민원 처리결과현황_20251231.csv','aggregate_only'],
  ['경찰청_법정 민원 현황_20190909.csv','routing_only'],
  ['경기도 고양시_동별 민원_20251231.csv','aggregate_only'],
];
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
const norm = s => s.normalize('NFKC').replace(/<[^>]+>/g,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const manifest=[], pairs=[], auxiliary=[];
for (const [fi,[file,kind]] of files.entries()) {
  const bytes=fs.readFileSync(path.join(inputDir,file)), digest=hash(bytes), sheets=[];
  if (file.endsWith('.xlsx')) {
    const workbook=new ExcelJS.Workbook(); await workbook.xlsx.load(bytes);
    for (const sheet of workbook.worksheets) {
      const rows=[];
      sheet.eachRow({includeEmpty:false},(r,row)=>rows.push({row,values:r.values.slice(1).map(v=>
        v===null||v===undefined?'':typeof v==='object'?(v.richText?v.richText.map(t=>t.text).join(''):v.result??v.text??v):v)}));
      sheets.push({sheet:sheet.name,rows});
    }
  } else {
    let text=iconv.decode(bytes,'utf8'),encoding='utf8';
    if (text.includes('\uFFFD')) { text=iconv.decode(bytes,'cp949');encoding='cp949'; }
    sheets.push({sheet:'CSV',encoding,rows:parse(text,{bom:true,relax_column_count:true,skip_empty_lines:true}).map((values,i)=>({row:i+1,values}))});
  }
  let count=0;
  for (const sheet of sheets) {
    if (kind!=='actual_question_reply') { auxiliary.push({file,sheet:sheet.sheet,kind,rows:sheet.rows});continue; }
    let start=0,q=0,a=0,t=-1,d=-1;
    if (fi===0) {start=sheet.sheet==='Sheet1'?0:2;q=2;a=3;}
    if (fi===1) {start=3;q=2;a=3;}
    if (fi===2||fi===3) {start=2;q=3;a=4;t=2;}
    if (fi===4) {start=4;q=3;a=4;}
    if (fi===5) {start=2;q=3;a=4;}
    if (fi===11) {start=1;q=3;a=5;t=2;d=4;}
    for (const row of sheet.rows.slice(start)) {
      const v=row.values,question=String(v[q]??'').trim(),reply=String(v[a]??'').trim();
      if (norm(question).length<15||norm(reply).length<10||/^(민원내용|내용요약|문의내용)$/.test(question)) continue;
      count++;
      pairs.push({id:hash(digest+sheet.sheet+row.row).slice(0,20),file,fileIndex:fi,sheet:sheet.sheet,row:row.row,
        organization:fi===11?'국토안전관리원':'발전 공기업',department:d>=0?String(v[d]??''):'미제공',
        title:t>=0?String(v[t]??''):question.slice(0,80),content:question,response:reply});
    }
  }
  manifest.push({file,sha256:digest,kind,nonemptyRows:sheets.reduce((n,s)=>n+s.rows.length,0),actualPairs:count,
    sheets:sheets.map(s=>({sheet:s.sheet,nonemptyRows:s.rows.length}))});
}
const groups=new Map();
for (const r of pairs) {const k=norm(r.content);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
let conflicts=0,duplicates=0;const unique=[];
for (const group of groups.values()) {
  if (new Set(group.map(r=>norm(r.response))).size>1) {conflicts+=group.length;continue;}
  duplicates+=group.length-1;unique.push(group[0]);
}
const queries=[];
for (const fi of [0,1,2,3,4,5,11]) {
  const pool=unique.filter(r=>r.fileIndex===fi&&r.content.length<=1000&&r.response.length<=5000)
    .sort((a,b)=>hash('civil-v1:'+a.id).localeCompare(hash('civil-v1:'+b.id)));
  queries.push(...pool.slice(0,fi===11?12:2));
}
const grams=s=>new Set(Array.from({length:Math.max(0,s.length-4)},(_,i)=>s.slice(i,i+5)));
const qcache=queries.map(q=>({n:norm(q.content),g:grams(norm(q.content))}));
function near(r) {
  const n=norm(r.content),g=grams(n);
  return qcache.some(q=>{
    if (n===q.n||(n.length>=120&&q.n.length>=120&&n.slice(0,120)===q.n.slice(0,120))) return true;
    let inter=0;for(const v of g)if(q.g.has(v))inter++;
    return inter/(g.size+q.g.size-inter)>=.8;
  });
}
const refs=unique.filter(r=>!near(r)), selected=new Set(queries.map(q=>q.id));
for (const [name,rows] of [['all-pairs-private.jsonl',pairs],['queries-private.jsonl',queries.map(({response,...q})=>q)],
  ['gold-private.jsonl',queries.map(q=>({id:q.id,response:q.response,department:q.department}))],['references-private.jsonl',refs],['auxiliary-private.json',auxiliary]]) {
  fs.writeFileSync(path.join(outputDir,name),name.endsWith('.jsonl')?rows.map(r=>JSON.stringify(r)).join('\n')+'\n':JSON.stringify(rows),{flag:'wx'});
}
const protocol={version:'civil-v1',sourceFiles:manifest,rawPairs:pairs.length,conflictingRowsExcluded:conflicts,
  duplicateRowsCollapsed:duplicates,uniquePairs:unique.length,queryCount:queries.length,referenceCount:refs.length,
  nearOrExactReferenceRowsExcluded:unique.length-refs.length,additionalNearRowsExcluded:unique.filter(r=>!selected.has(r.id)&&near(r)).length,
  selection:'SHA256(civil-v1:+row-hash), 2 per supplied XLSX, 12 from safety institute, question<=1000 and reply<=5000 chars; selected before inference; gold never in retrieval',
  exclusion:'NFKC+alphanumeric exact body; shared first120 if both>=120; char5gram Jaccard>=0.8 globally',
  hashes:Object.fromEntries(['queries-private.jsonl','gold-private.jsonl','references-private.jsonl'].map(f=>[f.replace('-private.jsonl',''),hash(fs.readFileSync(path.join(outputDir,f)))]))};
fs.writeFileSync(path.join(outputDir,'protocol.json'),JSON.stringify(protocol,null,2),{flag:'wx'});
console.log(JSON.stringify({rawPairs:pairs.length,queries:queries.length,references:refs.length,hashes:protocol.hashes}));
