/** Answer retrieval only. This does not change department classification scores. */
export const RAG_EVIDENCE_VERSION = 'hybrid-policy-rrf-v1';
export type RagSearchCase = {id?:string;title?:string;content:string;response?:string;department:string;similarity?:number};
const stop = /^(?:안녕하십니까|안녕하세요|감사합니다|문의|질의|답변|내용|관련|대한|경우|자료|고객|귀하|민원|것으로|있습니다|드립니다|바랍니다)$/;
function tokens(text:string) {
  const words=(text.normalize('NFKC').toLowerCase().replace(/([a-z0-9])([가-힣])/g,'$1 $2').replace(/([가-힣])([a-z0-9])/g,'$1 $2').match(/[가-힣a-z0-9]+/g)||[])
    .map(w=>w.replace(/(?:께서|에서|으로|에게|에는|하는|하여|하고|하며|은|는|을|를|의|에|가|이|과|와|로|도)$/,''))
    .filter(w=>w.length>=2&&!stop.test(w));
  const out:string[]=[];
  for(const word of words){out.push('w:'+word);if(word.length>=3)for(let i=0;i<word.length-2;i++)out.push('g:'+word.slice(i,i+3));if(/[가-힣]/.test(word))for(let i=0;i<word.length-1;i++)out.push('b:'+word.slice(i,i+2));}
  return out;
}
function searchable(text:string){return text.split(/(?:본\s*답변내용은|귀하의\s*질문에\s*대한\s*만족|끝으로\s*질의)/)[0];}

export class RagEvidenceIndex<T extends RagSearchCase> {
  private rows:T[];private postings=new Map<string,Array<[number,number]>>();private lengths:number[]=[];private avg=1;
  constructor(rows:T[]){
    this.rows=rows;
    rows.forEach((r,i)=>{
      const terms=tokens([r.title||'',r.content.slice(0,1600),searchable(r.response||'').slice(0,3000)].join('\n'));
      const tf=new Map<string,number>();for(const t of terms)if(tf.size<512||tf.has(t))tf.set(t,(tf.get(t)||0)+1);
      this.lengths.push(terms.length);
      for(const [t,n] of tf){if(!this.postings.has(t))this.postings.set(t,[]);this.postings.get(t)!.push([i,n]);}
    });
    this.avg=this.lengths.reduce((a,b)=>a+b,0)/Math.max(1,rows.length)||1;
  }
  search(question:string,department?:string,limit=40){
    const scores=new Map<number,number>();
    for(const t of new Set(tokens(question))){
      const posting=this.postings.get(t);if(!posting)continue;
      const idf=Math.log(1+(this.rows.length-posting.length+.5)/(posting.length+.5));
      for(const [i,tf] of posting){if(department&&this.rows[i].department!==department)continue;
        const bm=idf*tf*2.2/(tf+1.2*(.25+.75*this.lengths[i]/this.avg));
        scores.set(i,(scores.get(i)||0)+bm*(t.startsWith('w:')?2:t.startsWith('b:')?.35:1));}
    }
    return [...scores].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,limit).map(([i,score])=>({...this.rows[i],lexicalScore:score}));
  }
}

export function mergeRagEvidence<T extends RagSearchCase>(dense:T[],lexical:T[],limit=16):T[]{
  const key=(r:T)=>r.id||r.department+'\0'+r.content;
  const merged=new Map<string,{row:T;score:number;order:number}>();
  for(const list of [dense,lexical])list.forEach((row,i)=>{const k=key(row),found=merged.get(k);
    if(found)found.score+=1/(40+i+1);else merged.set(k,{row,score:1/(40+i+1),order:merged.size});});
  return [...merged.values()].sort((a,b)=>b.score-a.score||a.order-b.order).slice(0,limit).map(x=>x.row);
}
