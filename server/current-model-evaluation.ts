import { createHash } from 'node:crypto';
export async function evaluateCurrentClassifier(records:Record<string,unknown>[],limit:number,predict:(text:string)=>Promise<{department:string;reasoning?:string}>) {
 const norm=(v:unknown)=>String(v??'').normalize('NFKC').replace(/\s+/g,' ').trim();
 const dept=(v:unknown)=>['정보사업처','IT사업처'].includes(norm(v))?'디지털혁신처':norm(v);
 const get=(r:Record<string,unknown>,keys:string[])=>keys.map(k=>norm(r[k])).find(Boolean)||'';
 let invalidRows=0,duplicateRows=0,ambiguousQuestions=0;const blocked=new Set<string>();const unique=new Map<string,{text:string;expected:string;hash:string}>();
 for(const r of records){const content=get(r,['content','민원내용','내용']);const title=get(r,['title','민원제목명','민원제목','제목']);const expected=dept(get(r,['correctDepartment','정답부서','correct_department','민원담당부서','담당부서','부서']));if(!content||!expected){invalidRows++;continue;}const text=title+' '+content,key=JSON.stringify([title,content]);if(blocked.has(key)){duplicateRows++;continue;}if(unique.has(key)){duplicateRows++;if(unique.get(key)!.expected!==expected){unique.delete(key);blocked.add(key);ambiguousQuestions++;}continue;}unique.set(key,{text,expected,hash:createHash('sha256').update(key).digest('hex')});}
 const sample=[...unique.values()].sort((a,b)=>a.hash.localeCompare(b.hash)).slice(0,limit);let totalCorrect=0,failedRows=0,fallbackRows=0;const stats=new Map<string,{total:number;correct:number}>();
 for(const r of sample){const s=stats.get(r.expected)||{total:0,correct:0};s.total++;try{const predicted=await predict(r.text);if(/폴백|분류 실패|기본 부서/.test(predicted.reasoning||''))fallbackRows++;if(dept(predicted.department)===r.expected){s.correct++;totalCorrect++;}}catch{failedRows++;}stats.set(r.expected,s);}
 const sampleHash=createHash('sha256').update(JSON.stringify(sample.map(r=>createHash('sha256').update(r.text).digest('hex')))).digest('hex');
 return {totalRows:records.length,invalidRows,duplicateRows,ambiguousQuestions,fallbackRows,eligibleRows:unique.size,failedRows,sampleHash,totalPetitions:sample.length,totalCorrect,overallAccuracy:sample.length?Math.round(totalCorrect/sample.length*10000)/100:0,departmentResults:[...stats].map(([department,s])=>({department,...s,accuracy:s.correct/s.total*100})).sort((a,b)=>b.total-a.total)};
}
