import fs from 'node:fs';
import path from 'node:path';
import { readVocVectorSnapshot,writeVocVectorSnapshot } from './voc-vector-snapshot';
export type LocalRagChunk={id:string;ragDataId:string;chunkIndex:number;department:string;category:string;fileName:string;startPage:number;endPage:number;text:string;embedding:number[]};
export class LocalRagStore {
 private records:LocalRagChunk[]=[];private loaded=false;private identity='';private queue:Promise<void>=Promise.resolve();
 constructor(private file='./data/rag_document_vectors.jsonl'){}
 private async load(model:string,dimension:number){const identity=`${model}:${dimension}`;if(this.loaded){if(this.identity!==identity)throw Error('문서 RAG 모델이 변경됐습니다. 기존 문서를 같은 모델로 재등록하세요.');return;}this.records=fs.existsSync(this.file)?await readVocVectorSnapshot<LocalRagChunk>(this.file,model,dimension):[];this.loaded=true;this.identity=identity;}
 private mutate(model:string,dim:number,change:(rows:LocalRagChunk[])=>LocalRagChunk[]){const operation=this.queue.catch(()=>{}).then(async()=>{await this.load(model,dim);const next=change(this.records);fs.mkdirSync(path.dirname(this.file),{recursive:true});await writeVocVectorSnapshot(this.file,model,dim,next);this.records=next;});this.queue=operation;return operation;}
 async upsert(rows:LocalRagChunk[],model:string,dim:number){if(rows.some(r=>r.embedding.length!==dim||r.embedding.some(v=>!Number.isFinite(v))||!r.embedding.some(v=>v!==0)))throw Error('Invalid document embedding');const ids=new Set(rows.map(r=>r.ragDataId));await this.mutate(model,dim,old=>old.filter(r=>!ids.has(r.ragDataId)).concat(rows));}
 async remove(id:string,model:string,dim:number){await this.mutate(model,dim,old=>old.filter(r=>r.ragDataId!==id));}
 async search(vector:number[],model:string,dim:number,options:{department?:string;category?:string;topK?:number}){await this.queue.catch(()=>{});await this.load(model,dim);const qnorm=Math.sqrt(vector.reduce((s,v)=>s+v*v,0));if(vector.length!==dim||!qnorm||vector.some(v=>!Number.isFinite(v)))return [];
 return this.records.filter(r=>(!options.department||r.department===options.department)&&(!options.category||r.category===options.category)).map(({embedding,...r})=>{let dot=0,norm=0;for(let i=0;i<dim;i++){dot+=vector[i]*embedding[i];norm+=embedding[i]**2;}return {...r,similarity:norm?dot/qnorm/Math.sqrt(norm):0};}).sort((a,b)=>b.similarity-a.similarity).slice(0,Math.min(50,Math.max(1,options.topK||5)));}
}
