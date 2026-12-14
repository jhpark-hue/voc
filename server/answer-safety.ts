export const ANSWER_POLICY_VERSION = process.env.VOC_RAG_HYBRID_EVIDENCE === '1'
  ? process.env.VOC_RAG_SCOPE_CHECK === '1' ? 'draft-evidence-v6-unit-scope' : 'draft-evidence-v4-hybrid-policy-bundles'
  : 'draft-evidence-v3-source-selection';
const normalize = (s:string) => s.normalize('NFKC').replace(/\s+/g,' ').trim();
const completed = /(?:접수|신청|지급|보상|조치|전달|처리|등록|환불|반영|승인)[을를이가]?\s*(?:이미\s*)?(?:완료(?:했|하였|되었|됐|해)|하였|했|해드렸|해\s*드렸)|(?:완료|지급)되었/;
/** Draft generation does not execute actions. Never assert that it did. */
export function guardDraftActions(answer:string) {
 let changed=false;
 const content=answer.split(/(?<=[.!?。])\s+|\n+/).map(sentence=>{
  if(!completed.test(sentence))return sentence;
  changed=true;return '해당 조치의 실제 접수·처리 여부는 담당 부서 확인이 필요합니다.';
 }).filter((s,i,a)=>s!==a[i-1]).join('\n\n');
 return {content:changed?content:answer,changed};
}
/** Only verbatim, unambiguous policy answers to the exact same question qualify.
 * Near matches always use the normal generator. Gold files are never inputs here. */
export function exactPolicyAnswer(question:string,department:string,cases:Array<{content:string;department:string;response?:string;exactQuestionAmbiguous?:boolean}>,documents:number) {
 if(documents)return null;
 const matches=cases.filter(c=>c.department===department&&normalize(c.content)===normalize(question)&&c.response?.trim());
 if(matches.some(c=>c.exactQuestionAmbiguous))return null;
 if(!matches.length||new Set(matches.map(c=>normalize(c.response!))).size!==1)return null;
 const answer=matches[0].response!.trim();
 const identityProbe=answer.replace(/(?:직접|해당)\s+고객님/g,'고객님');
 if(/[가-힣]{2,4}\s*고객님/.test(identityProbe))return null;
 if(completed.test(answer)||/\d{2,4}[-.)]\d{3,4}[-.]\d{4}|\d+\s*년|\d+\s*월|\d+\s*일자|담당자|드림|팀장|과장|센터장|지난|금일|어제|오늘|내일|개인정보/.test(answer))return null;
 if(answer.length<20)return null;
 return answer;
}
