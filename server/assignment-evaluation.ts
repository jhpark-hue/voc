export function evaluateAssignments(petitions:Array<{petitionNumber?:string;title?:string;content?:string;department?:string|null}>,records:Record<string,unknown>[]){
 const text=(v:unknown)=>String(v??'').normalize('NFKC').replace(/\s+/g,' ').trim();
 const dept=(v:unknown)=>{const d=text(v);return ['정보사업처','IT사업처'].includes(d)?'디지털혁신처':d;};
 const value=(r:Record<string,unknown>,keys:string[])=>keys.map(k=>text(r[k])).find(Boolean)||'';
 const byNumber=new Map(petitions.filter(p=>p.petitionNumber).map(p=>[p.petitionNumber!,p]));
 const byText=new Map<string,typeof petitions>();
 const key=(title:unknown,content:unknown)=>JSON.stringify([text(title),text(content)]);
 for(const p of petitions){const k=key(p.title,p.content);byText.set(k,[...(byText.get(k)||[]),p]);}
 let invalidRows=0,unmatchedRows=0,ambiguousRows=0,totalCorrect=0,totalPetitions=0;
 const stats=new Map<string,{total:number;correct:number}>();
 for(const r of records){const expected=dept(value(r,['correctDepartment','정답부서','correct_department','민원담당부서','담당부서','부서']));const number=value(r,['petitionNumber','민원번호','petition_number','번호']);const title=value(r,['title','민원제목명','민원제목','제목']);const content=value(r,['content','민원내용','내용']);
  if(!expected||(!number&&(!title||!content))){invalidRows++;continue;}
  let candidates=number&&byNumber.has(number)?[byNumber.get(number)!]:byText.get(key(title,content))||[];
  if(!candidates.length){unmatchedRows++;continue;}if(candidates.length!==1){ambiguousRows++;continue;}
  const p=candidates[0];if(!p.department){unmatchedRows++;continue;}
  const s=stats.get(expected)||{total:0,correct:0};s.total++;totalPetitions++;if(dept(p.department)===expected){s.correct++;totalCorrect++;}stats.set(expected,s);
 }
 return {totalRows:records.length,invalidRows,unmatchedRows,ambiguousRows,totalPetitions,totalCorrect,overallAccuracy:totalPetitions?Math.round(totalCorrect/totalPetitions*10000)/100:0,departmentResults:[...stats].map(([department,s])=>({department,...s,accuracy:s.correct/s.total*100})).sort((a,b)=>b.total-a.total)};
}
