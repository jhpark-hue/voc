import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {renderUnitApplicability} from '../../server/evidence-scope-check';
const [root,cohort,cache]=process.argv.slice(2);
if(!root||!cohort||!cache)throw Error('Usage: tsx score-unit-evaluation.ts <prediction-dir> <cohort-dir> <dense-cache-dir>');
const read=(p:string)=>fs.readFileSync(p,'utf8').trim().split('\n').map(s=>JSON.parse(s));
const contexts=read(root+'/contexts-private.jsonl'),answers=read(root+'/answers-private.jsonl');
const expected=contexts.flatMap(c=>c.prepared.units.map((u:any)=>c.id+'::'+u.id));
if(contexts.length!==24||answers.length!==expected.length||new Set(answers.map(a=>a.id)).size!==expected.length||answers.some(a=>!expected.includes(a.id)))throw Error('Refuse incomplete/mismatched unit predictions');
const seal=Object.fromEntries(['contexts-private.jsonl','inputs-private.jsonl','answers-private.jsonl'].map(f=>[f,createHash('sha256').update(fs.readFileSync(root+'/'+f)).digest('hex')]));
fs.writeFileSync(root+'/prediction-seal.json',JSON.stringify(seal,null,2));
// Gold is opened only after complete blind predictions have been sealed.
const gold=new Map(read(cohort+'/gold-private.jsonl').map(r=>[r.id,r]));
const timing=new Map(JSON.parse(fs.readFileSync(cache+'/query-timing.json','utf8')).map((r:any)=>[r.id,r]));
const sum=(v:number[])=>v.reduce((a,b)=>a+b,0);
const quantile=(v:number[],p:number)=>{if(!v.length)return null;const s=[...v].sort((a,b)=>a-b),i=(s.length-1)*p;return s[Math.floor(i)]+(s[Math.ceil(i)]-s[Math.floor(i)])*(i-Math.floor(i));};
const rows=contexts.map(c=>{
 const calls=answers.filter(a=>a.id.startsWith(c.id+'::'));
 const results=calls.map(a=>({id:a.id.split('::')[1],raw:a.content||'',truncated:!!a.error||a.finishReason==='length'}));
 const start=performance.now(),rendered=renderUnitApplicability(c.prepared,results),renderMs=performance.now()-start;
 const modelSeconds=sum(calls.map(a=>a.seconds));
 return {case:c.case,id:c.id,question:c.question,reference:gold.get(c.id).response,prepared:c.prepared,results,...rendered,
  modelSeconds,seconds:modelSeconds+(c.retrievalMs+c.preparationMs+renderMs)/1000,vectorQuerySeconds:timing.get(c.id).seconds,
  modelCalls:calls.length,outputTokens:sum(calls.map(a=>a.usage?.completion_tokens||0)),errors:calls.filter(a=>a.error).length};
});
fs.writeFileSync(root+'/review-private.json',JSON.stringify(rows,null,2));
const metrics={n:rows.length,modelCalls:answers.length,withSelectedEvidence:rows.filter(r=>!r.abstained).length,abstained:rows.filter(r=>r.abstained).length,
 noCandidates:rows.filter(r=>!r.prepared.units.length).length,invalidSelection:rows.filter(r=>r.invalidSelection).length,invalidScopeChecks:sum(rows.map(r=>r.invalidScopeChecks)),
 errors:answers.filter(a=>a.error).length,totalSeconds:sum(rows.map(r=>r.seconds)),p50Seconds:quantile(rows.map(r=>r.seconds),.5),p95Seconds:quantile(rows.map(r=>r.seconds),.95),
 modelCallP50Seconds:quantile(answers.map(a=>a.seconds),.5),modelCallP95Seconds:quantile(answers.map(a=>a.seconds),.95),
 modelOnlyTotalSeconds:sum(answers.map(a=>a.seconds)),vectorQuerySeconds:sum(rows.map(r=>r.vectorQuerySeconds)),retrievalInclusiveTotalSeconds:sum(rows.map(r=>r.seconds+r.vectorQuerySeconds)),
 outputTokens:sum(rows.map(r=>r.outputTokens)),maxPromptTokens:Math.max(...answers.map(a=>a.usage?.prompt_tokens||0)),truncated:answers.filter(a=>a.finishReason==='length').length};
fs.writeFileSync(root+'/automatic-metrics.json',JSON.stringify({metrics,predictionSeal:seal},null,2));
console.log(JSON.stringify(metrics));
