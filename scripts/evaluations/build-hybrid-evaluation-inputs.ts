import fs from 'node:fs';import {createHash} from 'node:crypto';
import {RagEvidenceIndex,mergeRagEvidence} from '../../server/rag-evidence-ranking';import {prepareBoundEvidence} from '../../server/evidence-bound-answer-hybrid';
import {prepareEvidenceScopeCheck,prepareUnitApplicability} from '../../server/evidence-scope-check';
// No gold-file option: this command constructs predictions only.
const [old,cache,root,primaryPack,mode='selection']=process.argv.slice(2);
if(!['selection','scope-check','unit-check'].includes(mode))throw Error('Unknown mode');
if(!old||!cache||!root)throw Error('Usage: tsx build-hybrid-evaluation-inputs.ts <frozen-cohort-dir> <dense-cache-dir> <output-dir> [primary-pack.jsonl] [selection|scope-check|unit-check]');
fs.mkdirSync(root,{recursive:true});
if(fs.existsSync(root+'/inputs-private.jsonl'))throw Error('Refuse to overwrite prediction inputs');
const read=(p:string)=>fs.readFileSync(p,'utf8').trim().split('\n').map(s=>JSON.parse(s));
const refs=read(old+'/references-private.jsonl'),qs=read(old+'/queries-private.jsonl').map(r=>({id:r.id,content:r.content,organization:r.organization}));
const before=new Map(read(cache+'/baseline-context-private.jsonl').filter(r=>r.cohort==='civil').map(r=>[r.id,r]));
const first=JSON.parse(fs.readFileSync(cache+'/dense-first.json','utf8')),last=JSON.parse(fs.readFileSync(cache+'/dense-last.json','utf8'));
const hash=(path:string)=>createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const cacheSeal=JSON.parse(fs.readFileSync(cache+'/reference-seal.json','utf8'));
if(cacheSeal.queriesSha256!==hash(old+'/queries-private.jsonl')||cacheSeal.referencesSha256!==hash(old+'/references-private.jsonl'))throw Error('Dense cache belongs to another cohort');
if(first.length!==qs.length||last.length!==qs.length||first.some((v:number[])=>v.length!==refs.length)||last.some((v:number[])=>v.length&&v.length!==refs.length))throw Error('Invalid dense cache dimensions');
const laws=primaryPack?read(primaryPack):[],lawIndex=new RagEvidenceIndex(laws);
const indexes=new Map([...new Set(refs.map(r=>r.organization))].map(org=>[org,new RagEvidenceIndex(refs.filter(r=>r.organization===org))]));
const rows=qs.map((q,i)=>{
 const start=performance.now(),base=before.get(q.id),eligible=refs.map((r,j)=>({...r,j})).filter(r=>r.organization===q.organization&&r.department===base.department);
 const order=(scores:number[])=>eligible.map(r=>({...r,similarity:scores[r.j]})).sort((a,b)=>b.similarity-a.similarity||a.j-b.j).slice(0,40);
 const dense=mergeRagEvidence(order(first[i]),last[i].length?order(last[i]):[],40),sparse=indexes.get(q.organization)!.search(q.content,base.department,40);
 const cases=mergeRagEvidence(dense,sparse,16);
 const docs=lawIndex.search(q.content,undefined,12).filter(d=>{
  if(mode!=='selection')return true;
  const n=(s:string)=>s.replace(/[^가-힣a-z0-9]/gi,'').toLowerCase(),t=n(d.title.replace(/^제\d+조(?:의\d+)?/,'')),question=n(q.content);let common=0;
  for(let j=0;j<t.length-2;j++)if(question.includes(t.slice(j,j+3)))common++;
  return common>=2;
 }).slice(0,4).map(d=>({fileName:d.fileName,text:d.response,sourceUrl:d.sourceUrl,sourceSha256:d.sourceSha256}));
 const r={id:q.id,case:'C'+String(i+1).padStart(2,'0'),question:q.content,department:base.department,cases,documents:docs,templateText:'',tone:'formal',length:'medium'};
 const retrievalMs=performance.now()-start,t=performance.now(),prepared=prepareBoundEvidence(r);
 return {...r,prepared,retrievalMs,preparationMs:performance.now()-t};
});
const inputs=mode==='unit-check'?rows.flatMap(r=>r.prepared.units.map(u=>{
 const c=prepareUnitApplicability(r.question,u);return {id:r.id+'::'+u.id,prompt:c.prompt,responseFormat:{type:'json_schema',json_schema:{name:'unit_applicability',strict:true,schema:c.schema}}};
})):rows.map(r=>{const check=mode==='scope-check'?prepareEvidenceScopeCheck(r.prepared,r.question):null;return {id:r.id,prompt:check?check.prompt:r.prepared.prompt,responseFormat:r.prepared.prompt?{type:'json_schema',json_schema:{name:'evidence_selection',strict:true,schema:check?check.schema:r.prepared.schema}}:null};});
for(const [name,data] of [['contexts-private.jsonl',rows],['inputs-private.jsonl',inputs]])fs.writeFileSync(root+'/'+name,data.map(r=>JSON.stringify(r)).join('\n')+'\n');
fs.writeFileSync(root+'/prediction-input-seal.json',JSON.stringify({mode,goldOpened:false,queryCount:qs.length,referenceCount:refs.length,independentPrimaryChunks:laws.length,hashes:Object.fromEntries(['contexts-private.jsonl','inputs-private.jsonl'].map(f=>[f,createHash('sha256').update(fs.readFileSync(root+'/'+f)).digest('hex')])),primaryPackSha256:primaryPack?createHash('sha256').update(fs.readFileSync(primaryPack)).digest('hex'):null},null,2));
console.log(JSON.stringify({n:rows.length,candidates:rows.filter(r=>r.prepared.units.length).length,documents:rows.filter(r=>r.documents.length).map(r=>({case:r.case,docs:r.documents.length})),maxBytes:Math.max(...rows.map(r=>Buffer.byteLength(r.prepared.prompt||'')))}));
