import fs from 'node:fs';import crypto from 'node:crypto';import {PDFParse} from 'pdf-parse';
const root=process.argv[2]||'.runtime/primary-knowledge';
const pdfUrl='https://www.law.go.kr/LSW/flDownload.do?bylClsCd=110201&flSeq=168210491';
const response=await fetch(pdfUrl);if(!response.ok)throw Error('Appendix download failed');const data=Buffer.from(await response.arrayBuffer());
fs.writeFileSync(root+'/facilities-annex.pdf',data);const parser=new PDFParse({data});const pdf=await parser.getText();await parser.destroy();
const manifest=JSON.parse(fs.readFileSync(root+'/law-downloads.json','utf8')).filter(r=>r.textChars>1000);const docs=[];
for(const source of manifest){
 let text=fs.readFileSync(root+'/'+source.name+'-law.txt','utf8');
 text=text.replace(/<개정[^>]*>/g,'').replace(/\[본조신설[^\]]*\]/g,'');
 const parts=[...text.matchAll(/^제\d+조(?:의\d+)?\([^\n]+\)/gm)];
 for(let i=0;i<parts.length;i++){
  const block=text.slice(parts[i].index,i+1<parts.length?parts[i+1].index:undefined).split(/파일형식 선택|제\d+조의?\d*\s+[가-힣]+\n/)[0].replace(/\s+/g,' ').trim();
  if(block.length<30||block.length>2300)continue;
  const title=parts[i][0];docs.push({id:crypto.createHash('sha256').update(source.name+block).digest('hex').slice(0,20),title,content:title+' '+block,response:block,department:'공통',sourceUrl:source.url,sourceSha256:source.sha256,fileName:source.name+'-'+title.replace(/[()]/g,'-')+'.txt'});
 }
}
const appendix=pdf.text.replace(/<개정[^>]*>/g,'').replace(/-- \d+ of \d+ --/g,'').replace(/\s+/g,' ').trim();
if(appendix.length>2300||!appendix.includes('그 밖에 중앙행정기관'))throw Error('Unexpected appendix extraction '+appendix.length);
docs.push({id:'law-facilities-annex-1-2',title:'시설물안전법 시행령 별표1의2 제3종시설물의 범위',content:'시설물안전법 시행령 별표1의2 제3종시설물의 범위 '+appendix,response:appendix,department:'공통',sourceUrl:pdfUrl,sourceSha256:crypto.createHash('sha256').update(data).digest('hex'),fileName:'facilities-annex-1-2.txt'});
const output=docs.map(d=>JSON.stringify(d)).join('\n')+'\n';fs.writeFileSync(root+'/primary-law-pack.jsonl',output);
fs.writeFileSync(root+'/primary-law-pack-manifest.json',JSON.stringify({retrievedAt:new Date().toISOString(),purpose:'Independent primary statutory/guideline sources, not FAQ answers or gold rows',sourceDocuments:manifest.map(({name,url,sha256,textChars})=>({name,url,sha256,textChars})).concat([{name:'facilities-annex',url:pdfUrl,sha256:crypto.createHash('sha256').update(data).digest('hex'),textChars:appendix.length}]),chunks:docs.length,packSha256:crypto.createHash('sha256').update(output).digest('hex')},null,2));
console.log(JSON.stringify({chunks:docs.length,titles:docs.map(d=>d.title),appendixChars:appendix.length}));
