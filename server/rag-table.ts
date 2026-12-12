import ExcelJS from 'exceljs/dist/exceljs.js';
import iconv from 'iconv-lite';
import { parse } from 'csv-parse/sync';
import { splitRagChunks, RAG_TEXT_MAX_BYTES } from './rag-chunks';
export class RagTableError extends Error {}
export async function extractRagTable(buffer:Buffer,fileName:string){
 const ext=fileName.toLowerCase().split('.').pop();
 const chunks:Array<{text:string;chunkIndex:number;startPage:number;endPage:number}>=[];
 let rowCount=0,totalBytes=0;
 const add=(name:string,rows:unknown[][],sheet:number)=>{
  const nonempty=rows.map((r,i)=>({cells:r.map(v=>String(v??'').trim()),row:i+1})).filter(r=>r.cells.some(Boolean));
  if(!nonempty.length)return;
  const header=nonempty[0].cells;
  if(header.some(v=>!v)||new Set(header).size!==header.length)throw new RagTableError(`${name}: 첫 행의 열 이름은 비어 있거나 중복될 수 없습니다.`);
  for(const r of nonempty.slice(1)){
   if(r.cells.length>header.length&&r.cells.slice(header.length).some(Boolean))throw new RagTableError(`${name} ${r.row}행: 열 개수가 머리글보다 많습니다.`);
   const prefix=`시트: ${name} / 행: ${r.row}\n`;
   const body=header.map((h,i)=>`${h}: ${r.cells[i]||''}`).join('\n');
   const text=prefix+body;
   totalBytes+=Buffer.byteLength(text);rowCount++;
   if(rowCount>10000||totalBytes>10*1024*1024)throw new RagTableError('표 파일은 최대 10,000개 데이터 행, 추출 텍스트 10MB까지 지원합니다. 파일을 나누어 등록하세요.');
   for (const chunk of splitRagChunks([{text:body,chunkIndex:0,startPage:sheet,endPage:sheet}], RAG_TEXT_MAX_BYTES-Buffer.byteLength(prefix))) {
    chunks.push({...chunk,text:prefix+chunk.text,chunkIndex:chunks.length});
   }
  }
 };
 if(ext==='csv'){
  let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}catch{text=iconv.decode(buffer,'cp949');}
  try{add('CSV',parse(text,{bom:true,skip_empty_lines:false,relax_column_count:true}),0);}catch(e){if(e instanceof RagTableError)throw e;throw new RagTableError('CSV 구분자·따옴표 형식을 확인하세요.');}
 }else if(ext==='xlsx'){
  const workbook=new ExcelJS.Workbook();try{await workbook.xlsx.load(buffer as any);}catch{throw new RagTableError('열 수 없는 XLSX 파일입니다. 암호화·손상 여부를 확인하세요.');}
  workbook.worksheets.forEach((sheet,index)=>{
   if(sheet.state!=='visible')return;
   const rows:unknown[][]=[];
   if(sheet.rowCount>10001||sheet.columnCount>200)throw new RagTableError('시트는 최대 10,001행, 200열까지 지원합니다.');
   sheet.eachRow({includeEmpty:true},(row)=>{const cells:unknown[]=[];for(let i=1;i<=sheet.columnCount;i++){
    const v=row.getCell(i).value;
    if(v&&typeof v==='object'&&'error' in v)throw new RagTableError(`${sheet.name} ${row.number}행: 오류 셀을 수정하세요.`);
    if(v&&typeof v==='object'&&('formula' in v||'sharedFormula' in v)){
     if(!('result' in v)||v.result===undefined)throw new RagTableError(`${sheet.name} ${row.number}행: 수식 결과를 저장하거나 값으로 변환하세요.`);
     if(v.result && typeof v.result==='object' && 'error' in v.result)throw new RagTableError(`${sheet.name} ${row.number}행: 수식 오류 셀을 수정하세요.`);
     cells.push(v.result instanceof Date?v.result.toISOString():v.result);
    }else cells.push(v instanceof Date?v.toISOString():row.getCell(i).text);
   }rows.push(cells);});
   add(sheet.name,rows,index+1);
  });
 }else throw new RagTableError('CSV 또는 XLSX 파일만 지원합니다. XLS 파일은 XLSX로 저장 후 등록하세요.');
 if(!rowCount)throw new RagTableError('등록할 데이터 행이 없습니다. 첫 행에 열 이름, 둘째 행부터 내용을 작성하세요.');
 return {chunks:splitRagChunks(chunks),totalPages:0,metadata:{format:ext,rowCount,provenance:'CSV는 행 번호, XLSX는 시트명·행 번호를 본문에 기록합니다.'}};
}
