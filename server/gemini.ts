import { localLLM } from "./local-llm";
import {ANSWER_POLICY_VERSION,exactPolicyAnswer,guardDraftActions} from './answer-safety';
import {generateStagedAnswer,STAGED_VERSION} from './staged-answer';
import {OllamaClient} from './ollama-client';
import { buildVocGroundedPrompt, missingVocEvidenceReply } from './voc-grounded-prompt';
import { fallbackLLM } from "./local-llm-fallback";
import { retrievePetitionGrounding, getDepartmentRecommendation } from './milvus-vector-store';
import { storage } from "./storage";
import { getDepartmentPrompt, matchCategory, getCategoryGuidelines, type DepartmentPromptConfig } from "@shared/department-prompts";
// V3 imports
import { classifyQuestionType } from './question-type-classifier';
import { classifyDepartmentEnsemble } from './ensemble-classifier';
import { getCachedResponse, setCachedResponse } from './response-cache';
import { RemoteLLMUnavailableError, isReplitLLMConfigured } from "./remote-llm";


export interface AIAnalysis {
  sentiment: string;
  urgency: string;
  processingTime: string;
  confidence: number;
}

// Helper functions for length-based response customization
function getLengthGuidance(length: string): string {
  switch (length) {
    case 'short':
      return '핵심만 간결(300~500자 이내)';
    case 'long':
      return '매우 상세(1,500~2,500자)';
    default: // medium
      return '적절히 상세(800~1,200자)';
  }
}

function getLengthDetailLevel(length: string): string {
  switch (length) {
    case 'short':
      return '간략하게';
    case 'long':
      return '매우 구체적으로';
    default: // medium
      return '적절히';
  }
}

function getLengthSpecificInstructions(length: string): string {
  switch (length) {
    case 'short':
      return '7. 답변은 1,000자 이내로 핵심만 간결하게 작성하세요\n8. 필수 정보만 포함하고 부가 설명은 최소화하세요';
    case 'long':
      return '7. 필요시 예시나 참고사항을 충분히 제공하세요\n8. 답변은 2,000자 이상 작성하되, 5,000자 이내로 작성하세요\n9. 관련 법령과 절차를 매우 상세히 설명하세요';
    default: // medium
      return '7. 필요시 예시나 참고사항을 제공하세요\n8. 답변은 1,000~2,000자 정도로 적절한 길이로 작성하세요';
  }
}

// Explanation data interface
export interface ExplanationData {
  stagedGeneration?: Awaited<ReturnType<typeof generateStagedAnswer>>['trace'];
  stagedGenerationIncomplete?:boolean;
  answerPolicy?: {version:string;mode:string;actionAssertionRemoved:boolean};
  similarCases: Array<{
    petitionNumber: string;
    title: string;
    department: string;
    similarity: number;
    excerpt: string;
    responseContent?: string;
  }>;
  departmentReasoning: {
    primary: string;
    reasons: string[];
    confidence: number;
    collaborative?: string[];
  };
  confidenceFactors: {
    vectorSimilarity: number;
    patternMatch: number;
    historicalAccuracy: number;
    keywordRelevance: number;
  };
  keywords: string[];
  referencedRegulations?: string[];
  referencedDocuments?: Array<{ id: string; fileName: string; startPage: number; endPage: number; similarity: number; excerpt: string }>;
}

export interface CategoryHierarchy {
  categoryMain?: string;
  categorySub?: string;
  categoryDetail?: string;
}

// 민원 의도 감지 (제안/건의를 예매·예약보다 우선 분류)
function detectPetitionIntent(content: string): string {
  const suggestionKw = ['제안', '건의', '아이디어', '개선안', '개선해', '개선되', 'UI', 'UX', '재구성', '재설계', '디자인', '폰트', '글씨', '색깔', '접근성', '시니어', '고령층을 위한', '불편을 해소'];
  if (suggestionKw.some(k => content.includes(k))) return '서비스 개선 제안';
  if (content.includes('칭찬') || content.includes('훌륭')) return '칭찬/감사';
  if (content.includes('환불') || content.includes('취소')) return '환불/취소 문의';
  if (content.includes('지연') || content.includes('연착')) return '열차 지연 불편';
  if (content.includes('불만') || content.includes('불편') || content.includes('항의')) return '서비스 불만';
  if ((content.includes('예약') || content.includes('예매')) && !content.includes('어려')) return '예약/예매 문의';
  if (content.includes('할인') || content.includes('혜택')) return '할인/요금 문의';
  if (content.includes('문의') || content.includes('질문') || content.includes('알려')) return '일반 문의';
  return '일반 민원';
}

// 민원 유형별 Ollama 응답 지침 생성
function getPetitionTypeInstruction(type: string): string {
  switch (type) {
    case '서비스 개선 제안':
      return `이 민원은 서비스 개선을 위한 '제안/건의' 유형입니다.
- 예약/예매 방법 안내 금지 (제안자가 원하는 정보가 아님)
- 고객의 제안 내용을 구체적으로 언급하며 진지하게 받아들이는 표현 사용
- AI-PMP가 고객 의견을 소중히 여긴다는 메시지 포함
- 제안 내용이 검토되어 서비스 개선에 반영될 수 있음을 안내
- 담당 부서에 전달하여 검토하겠다는 내용 포함
- 감사 인사와 함께 격려의 메시지로 마무리`;
    case '칭찬/감사':
      return `이 민원은 '칭찬/감사' 유형입니다.
- 고객의 긍정적인 평가에 진심으로 감사 표현
- 해당 직원 또는 서비스에 대한 격려 메시지 전달 안내
- 지속적인 서비스 개선을 약속하는 내용 포함`;
    case '환불/취소 문의':
      return `이 민원은 '환불/취소' 유형입니다.
- 취소 수수료 기준과 환불 절차를 명확히 안내
- AI-PMP앱/홈페이지/역창구 환불 방법 안내`;
    case '열차 지연 불편':
      return `이 민원은 '열차 지연 불편' 유형입니다.
- 먼저 진심 어린 사과 표현 필수
- 지연 보상 기준(20분·60분 이상)과 지연교통비 신청 방법 안내`;
    case '서비스 불만':
      return `이 민원은 '서비스 불만' 유형입니다.
- 먼저 불편에 대해 진심으로 사과
- 구체적인 개선 조치와 재발 방지 약속 포함`;
    case '예약/예매 문의':
      return `이 민원은 '예약/예매 문의' 유형입니다.
- AI-PMP앱, 홈페이지, 역창구 예매 방법 안내
- 예매 기간, 좌석 선택 방법 등 실용적 정보 제공`;
    default:
      return `민원 내용을 정확히 파악하여 고객이 실제로 필요로 하는 정보를 중심으로 답변하세요.
- 민원의 핵심 요청사항이 무엇인지 먼저 파악 후 답변 작성
- 관련 없는 일반 안내(예매 방법 등)를 무작정 나열하지 말 것`;
  }
}

export async function generatePetitionResponse(
  petitionContent: string,
  department: string,
  category: string,
  tone: string = "formal",
  length: string = "medium",
  categoryHierarchy?: CategoryHierarchy
): Promise<{ response: string; analysis: AIAnalysis; explanationData: ExplanationData }> {
  try {

    // ── V3: 질문 유형 선행 분류 ──────────────────────────────────
    const questionTypeResult = classifyQuestionType(petitionContent);
    console.log(`[v3-pipeline] Question type: ${questionTypeResult.label} (conf=${questionTypeResult.confidence.toFixed(2)}, topK=${questionTypeResult.dynamicTopK}, strategy=${questionTypeResult.strategy})`);

    // ── V3: 응답 캐시 조회 ──────────────────────────────────────
    // Remote model settings are shared across instances; do not reuse a local
    // response cache that may have been populated before an administrator switch.
    const modelsForCache = await storage.getAllLanguageModels();
    const useResponseCache = !isReplitLLMConfigured() && !modelsForCache.some(m =>
      m.isActive === "true" && ["replit", "openai-compatible"].includes(m.config?.provider));
    // Initialize local LLM if needed
    await localLLM.initialize();

    // Get similar petition context (V3: topK hint logged but signature unchanged)
    console.log(`[v3-pipeline] Dynamic topK=${questionTypeResult.dynamicTopK} for RAG retrieval`);
    const grounding = await retrievePetitionGrounding(petitionContent, department, category, questionTypeResult.dynamicTopK);
    const similarContext = grounding.context;
    
    // Get department-specific response templates
    let templateContext = "";
    try {
      const allTemplates = await storage.getAllResponseTemplates();
      const departmentTemplates = allTemplates.filter(t => t.department === department);
      if (departmentTemplates && departmentTemplates.length > 0) {
        const relevantTemplates = departmentTemplates
          .filter(t => (t.category === category || !category) && t.responseContent?.trim())
          .slice(0, 3);
        
        if (relevantTemplates.length > 0) {
          templateContext = `\n\n【${department} 부서 표준 답변 템플릿】\n`;
          relevantTemplates.forEach((t: { inquiryContent: string; responseContent: string }, idx: number) => {
            templateContext += `\n템플릿 ${idx + 1}:\n- 유형: ${t.inquiryContent}\n- 답변: ${t.responseContent}\n`;
          });
          templateContext += `\n위 템플릿을 참고하여 일관성 있는 답변을 작성하세요.\n`;
        }
      }
    } catch (e) {
      console.log("[gemini] 템플릿 조회 생략:", e);
    }
    
    // No evidence must never reach a generative model or an older answer cache.
    const missingEvidence = missingVocEvidenceReply({ ...grounding, templateText: templateContext });
    if (missingEvidence) {
      return { response: missingEvidence,
        analysis: { sentiment: '중립', urgency: '보통', processingTime: '담당 부서 확인 필요', confidence: 0 },
        explanationData: { similarCases: [],
          departmentReasoning: { primary: department, reasons: ['등록된 답변 근거가 없어 담당 부서의 추가 확인이 필요합니다.'], confidence: 0 },
          confidenceFactors: { vectorSimilarity: 0, patternMatch: 0, historicalAccuracy: 0, keywordRelevance: 0 },
          keywords: extractKeywords(petitionContent), referencedRegulations: [], referencedDocuments: [] } };
    }

    // Retrieval and template content participate in the key so source changes
    // cannot reuse an answer grounded in an older knowledge base.
    const stagedEnabled=process.env.VOC_STAGED_RESPONSE==='true'&&!!process.env.MINON_MODEL&&useResponseCache;
    const cacheScope = JSON.stringify({ staged:stagedEnabled?STAGED_VERSION:false,policy:ANSWER_POLICY_VERSION, category, categoryHierarchy, similarContext, templateContext, models: modelsForCache });
    const cached = useResponseCache ? getCachedResponse(petitionContent, department, tone, length, cacheScope) : null;
    if (cached?.analysis && cached.explanationData) {
      return structuredClone({ response: cached.response, analysis: cached.analysis, explanationData: cached.explanationData });
    }

    // Get department-specific prompt configuration (VOC 표준화 양식)
    const deptPrompt = getDepartmentPrompt(department);
    const matchedCategory = matchCategory(department, petitionContent);
    const responsePrompt = buildVocGroundedPrompt({ question: petitionContent, department, tone, length,
      cases: grounding.cases, documents: grounding.documents, templateText: templateContext });

    const analysisPrompt = `다음 문의 내용을 분석하여 JSON 형식으로 결과를 제공해주세요:

문의 내용: "${petitionContent}"

분석 항목:
1. sentiment: "긍정적", "중립", "부정적", "불만" 중 하나
2. urgency: "낮음", "보통", "높음", "긴급" 중 하나  
3. processingTime: "1-2일", "3-5일", "1-2주", "2-4주" 중 하나
4. confidence: 0-100 사이의 신뢰도 점수

JSON 형식으로만 응답해주세요.`;

    // Generate response with length-based token limits
    // 간단함 (short): 300~500자 = 250 토큰
    // 보통 (medium): 800~1200자 = 600 토큰  
    // 상세함 (long): 1500~2500자 = 1250 토큰
    const tokenLimits: { [key: string]: number } = {
      'short': 250,
      'medium': 600,
      'long': 1250
    };
    
    const maxTokens = tokenLimits[length] || 1000; // Default to medium
    // 폐쇄망 LLM 체인: vLLM → Ollama → VOC 유사도 폴백 → 기본 답변
    // (vLLM/Ollama는 localLLM.generateText 내부에서 순서대로 시도)
    let response: string;
    let generationMode='generated';
    let staged:Awaited<ReturnType<typeof generateStagedAnswer>>|undefined;
    let cacheableAnswer = true;
    try {
      console.log("[petition-llm] 오프라인 LLM으로 민원 답변 생성 중...");
      const policy = exactPolicyAnswer(petitionContent, department, grounding.cases, grounding.documents.length);
      if(policy)generationMode='exact-policy';
      if(policy&&!stagedEnabled)response=policy;
      else if(stagedEnabled){
        const client=new OllamaClient(process.env.OLLAMA_HOST,process.env.OLLAMA_MODEL||'qwen2.5:3b');
        staged=await generateStagedAnswer({question:petitionContent,department,cases:grounding.cases,documents:grounding.documents,templateText:templateContext,exactPolicy:policy||undefined},
          (prompt,tokens)=>client.generateDetailed(prompt,{num_predict:tokens,num_ctx:4096,num_gpu:0,temperature:0.2}));
        response=staged.response;generationMode=STAGED_VERSION;cacheableAnswer=!staged.incomplete;
      }else response=await localLLM.generateText(responsePrompt, maxTokens);
      if (!response || !response.trim()) {
        throw new Error("LLM 응답이 비어 있습니다.");
      }
      console.log(`[petition-llm] ✓ 응답 생성 완료: ${response.length}자`);
    } catch (llmError) {
      if (llmError instanceof RemoteLLMUnavailableError) throw llmError;
      cacheableAnswer = false;
      console.warn("[petition-llm] LLM 실패, VOC 유사도 폴백으로 전환:", llmError);
      try {
        response = await fallbackLLM.generateText(responsePrompt, maxTokens);
        if (!response?.trim()) throw new Error("Fallback response is empty");
      } catch (fallbackError) {
        console.warn("[petition-llm] 폴백도 실패, 기본 답변 생성:", fallbackError);
        response = buildDefaultResponse(petitionContent, department, category || matchedCategory?.category || '일반민원', deptPrompt, tone);
      }
    }

    const guarded = guardDraftActions(response);
    response = guarded.content;

    // ── V3: 응답 캐시 저장 ──────────────────────────────────────


    // Generate analysis using local LLM  
    const metadata = typeof localLLM.analyzePetitionMetadata === 'function'
      ? localLLM.analyzePetitionMetadata(petitionContent) : null;
    const [sentimentAttempt, urgencyAttempt] = await Promise.allSettled([
      metadata ? metadata.then(m=>m.sentiment) : localLLM.analyzeSentiment(petitionContent),
      metadata ? metadata.then(m=>m.urgency) : localLLM.assessUrgency(petitionContent),
    ] as const);
    const sentimentResult = sentimentAttempt.status === 'fulfilled' ? sentimentAttempt.value : { sentiment: '중립', confidence: 0 };
    const urgency = urgencyAttempt.status === 'fulfilled' ? urgencyAttempt.value : '보통';
    
    const analysis: AIAnalysis = {
      sentiment: sentimentResult.sentiment,
      urgency: urgency,
      processingTime: estimateProcessingTime(urgency),
      confidence: Math.round(sentimentResult.confidence * 100),
    };
    
    // Explain the same cases used in the prompt, without a second retrieval.
    const similarPetitions = grounding.cases;
    
    // Extract keywords from content
    const keywords = extractKeywords(petitionContent);
    
    // Build explanation data
    const explanationData: ExplanationData = {
      answerPolicy:{version:ANSWER_POLICY_VERSION,mode:generationMode,actionAssertionRemoved:guarded.changed},
      ...(staged?{stagedGeneration:staged.trace,stagedGenerationIncomplete:staged.incomplete}:{}),
      similarCases: similarPetitions.map(p => ({
        petitionNumber: p.petitionNumber || '알 수 없음',
        title: p.title,
        department: p.department,
        similarity: Math.round((p.similarity || 0) * 100),
        excerpt: p.content,
        responseContent: p.response || undefined
      })),
      departmentReasoning: {
        primary: department,
        reasons: [
          `벡터 유사도 분석 결과 ${department}와 가장 관련성이 높음`,
          similarPetitions.length > 0 
            ? `유사 사례 ${similarPetitions.length}건이 ${department}에서 처리됨`
            : '과거 유사 사례 기반',
          `민원 카테고리: ${category}`
        ],
        confidence: similarPetitions.length > 0 
          ? Math.round((similarPetitions[0].similarity || 0.5) * 100)
          : 50
      },
      confidenceFactors: {
        vectorSimilarity: similarPetitions.length > 0 
          ? Math.round((similarPetitions[0].similarity || 0) * 100)
          : 0,
        patternMatch: similarPetitions.length > 0 ? 85 : 50,
        historicalAccuracy: 78,
        keywordRelevance: keywords.length > 0 ? 82 : 60
      },
      keywords: keywords,
      referencedRegulations: extractRegulations(petitionContent),
      referencedDocuments: grounding.documents.map(doc => ({ id: doc.id, fileName: doc.fileName,
        startPage: doc.startPage, endPage: doc.endPage, similarity: Math.round(doc.similarity * 100), excerpt: doc.text.slice(0, 2000) })),
    };
    
    if (useResponseCache && cacheableAnswer) setCachedResponse(petitionContent, department, tone, length, response, questionTypeResult.type, { analysis, explanationData }, cacheScope);
    return { response, analysis, explanationData };
  } catch (error) {
    if (error instanceof RemoteLLMUnavailableError) throw error;
    console.error("[gemini] generatePetitionResponse 전체 오류, 최종 폴백 사용:", error);
    const deptPromptFallback = getDepartmentPrompt(department);
    const fallbackResponse = buildDefaultResponse(petitionContent, department, category || '일반민원', deptPromptFallback, tone);
    const analysis: AIAnalysis = {
      sentiment: "중립",
      urgency: "보통",
      processingTime: "3-5일",
      confidence: 40,
    };
    const explanationData: ExplanationData = {
      similarCases: [],
      departmentReasoning: { primary: department, reasons: ['기본 폴백 답변 생성'], confidence: 40 },
      confidenceFactors: { vectorSimilarity: 0, patternMatch: 0, historicalAccuracy: 0, keywordRelevance: 0 },
      keywords: [],
    };
    return { response: fallbackResponse, analysis, explanationData };
  }
}

function buildDefaultResponse(
  petitionContent: string,
  department: string,
  category: string,
  deptPrompt: DepartmentPromptConfig,
  tone: string
): string {
  const toneText = tone === 'friendly' ? '친근하고 따뜻한' : tone === 'empathetic' ? '공감하고 배려하는' : '정중한';
  const summary = petitionContent.length > 60
    ? petitionContent.substring(0, 60) + '...'
    : petitionContent;

  return `안녕하세요. ${department} 담당자입니다.

문의주신 내용은 "${summary}"으로 이해하였으며, 다음과 같이 답변 드립니다.

고객님의 민원을 접수하였으며, 담당 부서(${department})에서 면밀히 검토하겠습니다.

현재 확인된 근거만으로 구체적인 처리 방법과 기한을 확정하기 어려워 담당 부서의 추가 확인이 필요합니다.

문의해 주셔서 감사합니다.
${department} 드림`;
}

// Extract keywords from text
function extractKeywords(text: string): string[] {
  const keywords: string[] = [];
  
  // Common Korean government/safety keywords
  const keywordPatterns = [
    /안전점검/g, /안전관리/g, /시설물/g, /점검/g, /진단/g,
    /내진/g, /보강/g, /설계/g, /성능평가/g, /유지관리/g,
    /교량/g, /터널/g, /승강기/g, /제방/g, /옹벽/g,
    /안전관리계획서/g, /CSI/g, /정밀점검/g, /정밀안전진단/g
  ];
  
  keywordPatterns.forEach(pattern => {
    const matches = text.match(pattern);
    if (matches) {
      keywords.push(...Array.from(new Set(matches)));
    }
  });
  
  return Array.from(new Set(keywords)).slice(0, 10); // Top 10 unique keywords
}

// Extract regulation references from text
function extractRegulations(text: string): string[] {
  const regulations: string[] = [];
  
  const regPatterns = [
    /시설물의 안전 및 유지관리에 관한 특별법/g,
    /건설기술 진흥법/g,
    /건축법/g,
    /시설물안전법/g,
    /건설안전특별법/g
  ];
  
  regPatterns.forEach(pattern => {
    const matches = text.match(pattern);
    if (matches) {
      regulations.push(...Array.from(new Set(matches)));
    }
  });
  
  return Array.from(new Set(regulations));
}

// Helper function to estimate processing time based on urgency
function estimateProcessingTime(urgency: string): string {
  switch (urgency) {
    case "긴급": return "1-2일";
    case "높음": return "3-5일"; 
    case "보통": return "1-2주";
    case "낮음": return "2-4주";
    default: return "3-5일";
  }
}

export async function classifyDepartment(petitionContent: string, petitionType?: string): Promise<string> {
  try {
    
    // First, get vector-based recommendation
    const vectorRecommendation = await getDepartmentRecommendation(petitionContent);
    
    // If vector recommendation has reasonable confidence, use it (lowered threshold for better vector utilization)
    if (vectorRecommendation.confidence > 0.6) {
      return vectorRecommendation.department;
    }
    
    // Otherwise, combine with LLM classification
    try {
      await localLLM.initialize();
      
      const classificationPrompt = `다음 AI-PMP 고객의 소리 내용을 분석하여 적절한 처리 부서를 선택해주세요.

민원 내용: "${petitionContent}"
민원 유형: "${petitionType || ''}"
벡터 검색 추천: "${vectorRecommendation.department}" (신뢰도: ${(vectorRecommendation.confidence * 100).toFixed(1)}%)
추천 이유: ${vectorRecommendation.reasoning}

처리 부서 옵션:
1. 영업기획처 - 환불, 취소, 변경, 할인, 청소년, 경로, 장애인, 요금, 운임, 정기권, 회수권, 마일리지, 쿠폰
2. 영업운영처 - 특실 서비스, 간식, 담요, 좌석안내, 승무원 칭찬, 서비스 응대
3. 승무처 - 지연, 연착, 운행, 배차, 시간표, 증편, 막차, 첫차
4. 디지털혁신처 - 앱, 어플, 홈페이지, 로그인, 회원가입, 비밀번호, 휴면, 결제오류, 시스템
5. 고객홍보처 - 지연 배상, 보상, 안내방송, 홍보, 이벤트, 일반 민원, 문의
6. 차량기술처 - 차량, 객차, 의자, 좌석 고장, 소음, 진동, 에어컨, 냉방, 난방, 콘센트
7. 시설기술처 - 역사 시설, 청소, 와이파이, 편의시설, 엘리베이터
8. 정보보안센터 - 보안, 개인정보, 해킹, 유출
9. 안전경영처 - 안전, 위험, 사고, 비상
10. 수서승무센터 - 수서역 승무원, 탑승 안내, 발권, 부가운임, 검표
11. 부산승무센터 - 부산역 승무원, 탑승 안내
12. 광주승무센터 - 광주송정역 승무원, 탑승 안내
13. 수서관리역 - 수서역 시설, 대합실, 화장실, 엘리베이터, 택시, 버스, 주차
14. 동탄역 - 동탄역 시설, 안내, 직원
15. 평택지제역 - 평택지제역 시설, 안내
16. 분당IDC - 서버, 네트워크, 시스템 장애
17. 전략기획처 - 경영, 전략, 기획, 정책
18. 재무계약처 - 계약, 재무, 회계, 예산
19. 인재경영처 - 채용, 인사, 직원 채용
20. 혁신상생처 - 상생, 협력업체, 동반성장
21. 산업재난안전처 - 재난, 산업재해, 재해
22. 운영상황센터 - 운행 상황, 실시간 운행
23. 인재개발원 - 연수, 직무교육
24. 운전교육센터 - 기관사, 운전교육
25. 감사실 - 감사, 비리, 부정

벡터 검색 결과와 내용 분석을 종합하여 가장 적절한 부서명만 응답해주세요. (예: 영업기획처)`;

      const response = await localLLM.generateText(classificationPrompt, 50);
      
      const departmentMatch = response.match(/(영업기획처|영업운영처|승무처|디지털혁신처|고객홍보처|차량기술처|시설기술처|정보보안센터|안전경영처|산업재난안전처|수서승무센터|부산승무센터|광주승무센터|수서관리역|동탄역|평택지제역|분당IDC|전략기획처|혁신상생처|재무계약처|인재경영처|운영상황센터|인재개발원|운전교육센터|감사실)/);
      if (departmentMatch) {
        return departmentMatch[1];
      }
    } catch (llmError) {
    }
    
    // AI-PMP VOC 점수 기반 분류 - 전체 25개 부서
    const t = (petitionContent + ' ' + (petitionType || '')).replace(/\s+/g, '');
    const kw: Record<string, { p: string[]; s: string[]; r: string[]; pat?: string[] }> = {
      '영업기획처': {
        p: ['환불','취소','예약','변경','승차권','요금','운임','할인','쿠폰'],
        s: ['정기권','회수권','마일리지','포인트','결제','카드','프로모션','경로','장애인','청소년'],
        r: ['구매','판매','영수증','청구','가격','비용','위약금','수수료'],
        pat: ['승차권.환불','환불.방법','취소.수수료','요금.문의','할인.적용','마일리지.사용','예약.변경']
      },
      '영업운영처': {
        p: ['특실','간식','담요','베개','서비스품질','승무원서비스'],
        s: ['좌석안내','배정','좌석등급','일반실','특실서비스','칭찬','친절'],
        r: ['서비스','응대','불친절','직원태도','승무원태도'],
        pat: ['특실.서비스','승무원.칭찬','서비스.불만']
      },
      '승무처': {
        p: ['지연','연착','운행','시간표','배차','증편','막차','첫차'],
        s: ['출발지연','도착지연','지연배상','운행취소','임시열차','운행변경'],
        r: ['열차시간','시간변경','배차간격','운행횟수','노선변경'],
        pat: ['열차.지연','지연.배상','운행.시간','시간표.문의','지연.교통비']
      },
      '디지털혁신처': {
        p: ['앱','어플','홈페이지','로그인','회원가입','비밀번호','결제오류'],
        s: ['오류','접속','시스템','인증','휴면','탈퇴','계정','아이디'],
        r: ['업데이트','설치','다운로드','알림','푸시','모바일','웹','온라인'],
        pat: ['앱.오류','로그인.안','홈페이지.접속','결제.오류','비밀번호.찾기']
      },
      '정보보안센터': {
        p: ['개인정보','보안','해킹','유출','정보유출','사기'],
        s: ['계정도용','불법접근','CCTV','정보보호'],
        r: ['피싱','스미싱','명의도용'],
        pat: ['개인정보.유출','계정.해킹']
      },
      '차량기술처': {
        p: ['냉방','난방','에어컨','좌석고장','의자고장','콘센트','전등'],
        s: ['소음','진동','흔들림','냄새','객실','화장실고장','창문'],
        r: ['차량','열차내부','시설고장','열차시설'],
        pat: ['냉방.안','좌석.고장','의자.고장','콘센트.불량','객실.소음']
      },
      '시설기술처': {
        p: ['역사','대합실','역내','와이파이','wifi','청소','편의시설'],
        s: ['엘리베이터','에스컬레이터','화장실','수유실','휠체어','장애인시설'],
        r: ['역구내','편의점','물품보관함','주차장'],
        pat: ['역사.청소','역내.시설','와이파이.안','엘리베이터.고장']
      },
      '수서승무센터': {
        p: ['수서역승무원','수서승무','수서역탑승','수서역검표','수서역발권'],
        s: ['수서역직원','부가운임'],
        r: ['수서역안내'],
        pat: ['수서역.승무원','수서.검표','수서.부가운임']
      },
      '부산승무센터': {
        p: ['부산역승무원','부산승무','부산역탑승','부산역검표'],
        s: ['부산역직원','부산역발권'],
        r: ['부산역안내'],
        pat: ['부산역.승무원','부산.검표']
      },
      '광주승무센터': {
        p: ['광주송정역승무원','광주승무','광주역승무원','광주탑승'],
        s: ['광주역직원','광주역검표'],
        r: ['광주역안내'],
        pat: ['광주송정.승무원','광주.검표']
      },
      '수서관리역': {
        p: ['수서역시설','수서대합실','수서역주차'],
        s: ['수서역화장실','수서역엘리베이터','수서역청소','수서역택시','수서역버스'],
        r: ['수서역편의','수서역환경'],
        pat: ['수서역.시설','수서역.대합실','수서역.주차']
      },
      '동탄역': {
        p: ['동탄역','동탄역시설','동탄역승무원'],
        s: ['동탄역안내','동탄역직원'],
        r: ['동탄역주차','동탄역화장실'],
        pat: ['동탄역.시설','동탄역.문의']
      },
      '평택지제역': {
        p: ['평택지제역','평택지제','지제역'],
        s: ['평택지제역시설','평택지제역승무원','평택지제역안내'],
        r: ['평택지제역주차'],
        pat: ['평택지제.시설','지제역.문의']
      },
      '고객홍보처': {
        p: ['민원','불만','건의','칭찬','제안','홍보','이벤트','배상','보상'],
        s: ['지연배상','지연교통비','안내방송','공지','광고','캠페인'],
        r: ['고객의소리','VOC','피드백','의견','일반문의'],
        pat: ['지연.배상','지연.교통비','민원.접수','보상.요청']
      },
      '안전경영처': {
        p: ['안전','위험','사고','비상'],
        s: ['안전관리','안전점검','안전교육','안전사고','비상상황'],
        r: ['위험신고','안전신고','화재','긴급'],
        pat: ['안전.사고','위험.신고']
      },
      '산업재난안전처': {
        p: ['재난','산업재해','재해','직업병'],
        s: ['자연재해','재난대응','재난안전','산업안전'],
        r: ['재난관리','위기관리'],
        pat: ['재난.신고','산업.재해']
      },
      '분당IDC': {
        p: ['서버','IDC','데이터센터','네트워크장애'],
        s: ['시스템장애','서버다운','네트워크오류','DB장애'],
        r: ['인프라','클라우드'],
        pat: ['서버.장애','네트워크.오류','시스템.다운']
      },
      '전략기획처': {
        p: ['전략','기획','경영계획','사업계획'],
        s: ['중장기계획','전략수립','기업전략'],
        r: ['비전','목표'],
        pat: []
      },
      '혁신상생처': {
        p: ['상생','협력업체','동반성장','외주'],
        s: ['협력','혁신','벤처','스타트업'],
        r: ['파트너십','협업'],
        pat: []
      },
      '재무계약처': {
        p: ['계약','재무','회계','예산','결산'],
        s: ['구매계약','용역계약','재정','자금'],
        r: ['계약서','입찰','낙찰'],
        pat: []
      },
      '인재경영처': {
        p: ['채용','인사','직원채용','입사지원'],
        s: ['임직원','채용문의','채용절차','근무'],
        r: ['인력','조직','HR'],
        pat: []
      },
      '운영상황센터': {
        p: ['운행상황','실시간운행','긴급운행','상황관제'],
        s: ['열차운행현황','운행정보'],
        r: ['통제','관제'],
        pat: []
      },
      '인재개발원': {
        p: ['직무교육','연수원','연수'],
        s: ['교육프로그램','직원교육','훈련'],
        r: ['자격증','교육훈련'],
        pat: []
      },
      '운전교육센터': {
        p: ['기관사','운전교육','열차운전'],
        s: ['운전훈련','운전자격','기관사교육'],
        r: ['면허','운전자'],
        pat: []
      },
      '감사실': {
        p: ['감사','내부감사','비리','부정'],
        s: ['감사지적','공익신고','내부고발'],
        r: ['신고'],
        pat: []
      },
    };

    const scores: Record<string, number> = {};
    for (const [dept, v] of Object.entries(kw)) {
      let score = 0;
      for (const k of v.p) { if (t.includes(k)) score += 0.45; }
      for (const k of v.s) { if (t.includes(k)) score += 0.20; }
      for (const k of v.r) { if (t.includes(k)) score += 0.10; }
      for (const p of (v.pat || [])) { if (new RegExp(p, 'i').test(petitionContent)) score += 0.35; }
      scores[dept] = score;
    }
    const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [topDept, topScore] = sorted[0];
    return topScore > 0 ? topDept : '고객홍보처';
  } catch (error) {
    console.error('[department-classification] Classification failed:', error);
    return '영업기획처'; // Default department
  }
}

/**
 * Classify petition content into appropriate category type
 * Analyzes the content and returns the most appropriate category
 */
export function classifyPetitionType(petitionContent: string): string {
  try {
    const content = petitionContent.toLowerCase();
    
    // Priority 1: 승차권 환불/취소
    if (content.includes('환불') || content.includes('취소') || content.includes('변경')) {
      return '승차권 환불/취소';
    }
    
    // Priority 2: 할인 문의
    if (content.includes('할인') || content.includes('청소년') || content.includes('경로') ||
        content.includes('장애인') || content.includes('요금') || content.includes('운임')) {
      return '할인 문의';
    }
    
    // Priority 3: 열차 지연
    if (content.includes('지연') || content.includes('연착') || content.includes('배상') || content.includes('보상')) {
      return '열차 지연';
    }
    
    // Priority 4: 시설 불편
    if (content.includes('냉방') || content.includes('난방') || content.includes('에어컨') ||
        content.includes('화장실') || content.includes('청소') || content.includes('소음') ||
        content.includes('시설') || content.includes('역사')) {
      return '시설 불편';
    }
    
    // Priority 5: 서비스 불만
    if (content.includes('불만') || content.includes('불친절') || content.includes('응대') ||
        content.includes('안내')) {
      return '서비스 불만';
    }
    
    // Priority 6: 칭찬
    if (content.includes('칭찬') || content.includes('친절') || content.includes('감사')) {
      return '칭찬';
    }
    
    // Priority 7: 앱/홈페이지 문의
    if (content.includes('앱') || content.includes('어플') || content.includes('홈페이지') ||
        content.includes('로그인') || content.includes('회원') || content.includes('오류')) {
      return '앱/홈페이지 문의';
    }
    
    // Priority 8: 분실물
    if (content.includes('분실') || content.includes('잃어버린') || content.includes('두고')) {
      return '분실물';
    }
    
    // Default: 기타
    return '기타';
  } catch (error) {
    console.error('[petition-type-classification] Classification failed:', error);
    return '기타';
  }
}

export async function generatePetitionTitle(petitionContent: string): Promise<string> {
  try {
    
    // AI-PMP VOC 패턴 기반 제목 생성
    const patterns = [
      { keywords: ['환불', '취소'], title: '승차권 환불/취소 문의' },
      { keywords: ['변경', '좌석변경'], title: '승차권 변경 문의' },
      { keywords: ['할인', '청소년', '경로', '장애인'], title: '할인 적용 문의' },
      { keywords: ['요금', '운임', '부가운임'], title: '요금 관련 문의' },
      { keywords: ['정기권', '회수권'], title: '정기권/회수권 문의' },
      { keywords: ['마일리지', '포인트', '쿠폰'], title: '마일리지/쿠폰 문의' },
      { keywords: ['지연', '연착', '배상', '보상'], title: '열차 지연 관련 문의' },
      { keywords: ['앱', '어플', '홈페이지'], title: '앱/홈페이지 이용 문의' },
      { keywords: ['로그인', '비밀번호', '휴면'], title: '계정 관련 문의' },
      { keywords: ['회원가입', '회원정보'], title: '회원 정보 문의' },
      { keywords: ['냉방', '난방', '에어컨'], title: '냉난방 관련 불편 신고' },
      { keywords: ['소음', '진동', '바퀴'], title: '열차 소음/진동 신고' },
      { keywords: ['좌석', '의자', '고장'], title: '좌석 관련 불편 신고' },
      { keywords: ['화장실', '청소', '청결'], title: '시설 청결 관련 문의' },
      { keywords: ['승무원', '칭찬', '친절'], title: '승무원 칭찬' },
      { keywords: ['승무원', '불친절', '불만'], title: '서비스 불만 신고' },
      { keywords: ['특실', '서비스'], title: '특실 서비스 문의' },
      { keywords: ['분실', '잃어버린'], title: '분실물 문의' },
      { keywords: ['시간표', '배차', '운행'], title: '운행 시간표 문의' },
      { keywords: ['역사', '시설', '편의시설'], title: '역사 시설 관련 문의' },
    ];
    
    // Find matching pattern with priority scoring
    let bestMatch = { score: 0, title: '' };
    for (const pattern of patterns) {
      const matchCount = pattern.keywords.filter(keyword => petitionContent.includes(keyword)).length;
      if (matchCount > bestMatch.score) {
        bestMatch = { score: matchCount, title: pattern.title };
      }
    }
    
    if (bestMatch.score > 0) {
      return bestMatch.title;
    }
    
    // Extract first sentence for title generation
    const sentences = petitionContent.split(/[.!?]/).filter(s => s.trim().length > 0);
    const firstSentence = sentences[0]?.trim() || petitionContent.substring(0, 50);
    
    // Generate title from first sentence with better Korean processing
    let title = firstSentence
      .replace(/^\s*안녕하세요\.?\s*/i, '')
      .replace(/\s*(문의|질문)드립니다\.?\s*$/i, ' 관련 문의')
      .replace(/\s*질문이\s*있습니다\.?\s*$/i, ' 관련 문의')
      .replace(/\s*궁금합니다\.?\s*$/i, ' 관련 문의')
      .replace(/\s*알고\s*싶습니다\.?\s*$/i, ' 관련 문의')
      .replace(/\s*확인하고\s*싶습니다\.?\s*$/i, ' 관련 문의')
      .replace(/에\s*대해\s*$/i, ' 관련 문의')
      .replace(/관련\s*$/i, ' 관련 문의')
      .trim();
    
    // Ensure title ends properly
    if (!title.endsWith('문의') && !title.endsWith('관련')) {
      title += ' 관련 문의';
    }
    
    // Limit length
    if (title.length > 35) {
      title = title.substring(0, 32) + '...';
    }
    
    const finalTitle = title || '민원 문의';
    return finalTitle;
  } catch (error) {
    console.error('[title-generation] Title generation failed:', error);
    return '민원 문의';
  }
}

export interface CategoryClassification {
  petitionType: string;
  categoryMain: string;
  categorySub: string;
  categoryDetail: string;
  confidence: number;
}

const PETITION_TYPE_PATTERNS: Record<string, string[]> = {
  "궁금합니다": ["궁금", "어떻게", "방법", "알고 싶", "문의", "질문", "뭔가요", "언제", "얼마", "가능한가요", "되나요", "있나요", "어디서"],
  "불편했어요": ["불편", "불만", "화가", "짜증", "실망", "안됐", "못했", "안되", "왜", "개선", "고쳐", "문제", "심각", "최악", "나빠"],
  "제안합니다": ["제안", "건의", "의견", "좋겠", "하면", "어떨까", "추천", "바람", "요청합니다", "개선안", "아이디어"],
  "칭찬합니다": ["칭찬", "감사", "좋았", "친절", "만족", "최고", "훌륭", "고마", "잘했", "기분 좋", "행복", "감동"],
};

const CATEGORY_MAIN_PATTERNS: Record<string, string[]> = {
  "결제": ["결제", "카드", "영수증", "환급", "지불", "페이", "현금", "계좌", "이체", "결제오류", "결제내역"],
  "고객제안": ["제안", "건의", "의견", "아이디어", "개선안"],
  "공용역": ["공용역", "역사", "시설", "역 시설"],
  "기타민원": ["재민원", "반복", "동일민원", "취하", "특이"],
  "동탄역": ["동탄", "동탄역"],
  "반환": ["반환", "환불", "취소", "배상", "취소표", "부분취소"],
  "발권": ["발권", "예매", "승차권", "티켓", "구입", "구매", "스마트티켓", "홈티켓", "선물하기"],
  "수서관리역": ["수서", "수서역"],
  "앱/홈페이지": ["앱", "어플", "홈페이지", "웹사이트", "인터넷", "홈티켓", "모바일", "AI-PMP앱", "로그인"],
  "열차": ["열차", "차량", "기차", "객실", "좌석", "소음", "진동", "냉방", "난방", "화장실", "승무원", "열차 지연", "열차 환경"],
  "예약": ["예약", "예매", "명절", "좌석변경", "예약변경", "정기승차권", "회수승차권"],
  "유실물": ["유실물", "분실", "습득", "잃어버린", "두고 내림"],
  "정차역": ["정차역", "역", "승강장"],
  "직원": ["직원", "승무원", "역무원", "객실장", "친절", "불친절", "응대", "고객센터"],
  "평택지제역": ["평택", "지제", "평택지제"],
  "할인": ["할인", "요금", "운임", "쿠폰", "경로", "청소년", "장애인", "국가유공자", "다자녀", "임산부", "군장병"],
  "회원": ["회원", "가입", "탈회", "비밀번호", "등급", "마일리지", "회원가입", "회원정보", "휴대폰 인증"],
};

const CATEGORY_SUB_PATTERNS: Record<string, Record<string, string[]>> = {
  "결제": {
    "결제내역": ["구매이력", "영수증", "거래내역"],
    "결제수단": ["간편결제", "카드", "결제변경", "현금"],
    "기타수단": ["포인트", "현금영수증"],
    "신용/체크": ["개인카드", "법인카드", "체크카드"],
    "제휴카드": ["레일리지", "마일리지"],
  },
  "반환": {
    "취소": ["부분취소", "수수료", "앱 반환", "역 반환", "미등록"],
    "환불": ["결제 수단", "환불 요청", "환불 절차", "환불 확인"],
    "기타반환": ["배상", "영업배상"],
  },
  "발권": {
    "구간변경": ["도중하차", "열차내연장", "중간승차"],
    "선물하기": ["선물절차", "선물조회", "선물환불"],
    "스마트티켓": ["선물하기", "타스마트폰"],
    "승차권유형": ["스마트티켓", "역창구발권", "자동발매기", "홈티켓"],
    "차내발권": ["부가운임", "차내연장"],
  },
  "열차": {
    "열차 서비스": ["CCTV", "검표", "반려동물", "승무원호출", "유아동반", "차내영상", "특실 서비스"],
    "열차 시설": ["객실모니터", "무선인터넷", "자판기", "좌석", "화장실", "출입문", "블라인드"],
    "열차 지연": ["교통비신청", "지연보상", "지연확인증", "연착"],
    "열차 환경": ["냄새", "냉난방", "소란", "소음", "진동", "청결", "혼잡도", "온도"],
  },
  "예약": {
    "명절": ["대상자사전등록", "명절승차권", "명절예매", "전화예매"],
    "승차권": ["단체승차권", "일반승차권", "입석승차권", "정기승차권", "회수승차권"],
    "예매": ["예약대기", "여행변경", "미등록고객"],
    "예약변경": ["여행경로", "인원", "좌석변경"],
    "조회": ["승차권정보", "열차시각", "노선", "운임조회"],
  },
  "직원": {
    "객실장": ["객실장", "불친절", "친절"],
    "고객센터": ["고객센터", "응답지연", "상담원"],
    "승무원": ["승무원", "불친절", "친절"],
    "역무원": ["역무원", "업무미흡"],
  },
  "할인": {
    "공공할인": ["경로", "국가유공자", "군장병", "기초생활", "다자녀", "어린이", "유아", "임산부", "장애인", "청소년"],
    "기본할인": ["매체할인"],
    "열차운임": ["무임승차", "부과금", "정기권운임"],
    "영업할인": ["제휴할인", "특가할인"],
    "할인쿠폰": ["가입할인", "등급할인", "지연할인", "쿠폰사용방법"],
  },
  "회원": {
    "정보 수정": ["비밀번호 변경", "회원 가입", "탈회", "휴대폰 변경", "휴대폰 인증"],
    "정보 조회": ["미등록고객", "비밀번호", "회원번호"],
    "회원 등급": ["등급 기준", "실적 조회", "회원 쿠폰"],
  },
  "앱/홈페이지": {
    "앱": ["기능/서비스", "설정", "앱오류", "전산장애", "모바일"],
    "홈페이지": ["홈페이지오류", "웹사이트", "인터넷"],
  },
  "유실물": {
    "유실물 관리": ["유실물 습득", "유실물 신고", "분실물"],
  },
};

export function classifyCategoryHierarchy(petitionContent: string): CategoryClassification {
  const content = petitionContent.toLowerCase();
  
  let petitionType = "기타";
  let petitionTypeScore = 0;
  for (const [type, keywords] of Object.entries(PETITION_TYPE_PATTERNS)) {
    let score = 0;
    for (const keyword of keywords) {
      if (content.includes(keyword)) {
        score++;
      }
    }
    if (score > petitionTypeScore) {
      petitionTypeScore = score;
      petitionType = type;
    }
  }

  let categoryMain = "기타";
  let mainScore = 0;
  for (const [category, keywords] of Object.entries(CATEGORY_MAIN_PATTERNS)) {
    let score = 0;
    for (const keyword of keywords) {
      if (content.includes(keyword)) {
        score++;
      }
    }
    if (score > mainScore) {
      mainScore = score;
      categoryMain = category;
    }
  }

  let categorySub = "기타";
  let subScore = 0;
  const subPatterns = CATEGORY_SUB_PATTERNS[categoryMain];
  if (subPatterns) {
    for (const [sub, keywords] of Object.entries(subPatterns)) {
      let score = 0;
      for (const keyword of keywords) {
        if (content.includes(keyword)) {
          score++;
        }
      }
      if (score > subScore) {
        subScore = score;
        categorySub = sub;
      }
    }
  }

  const categoryDetail = "기타";

  const totalPossibleScore = 5;
  const actualScore = petitionTypeScore + mainScore + subScore;
  const confidence = Math.min(actualScore / totalPossibleScore, 1);

  return {
    petitionType,
    categoryMain,
    categorySub,
    categoryDetail,
    confidence: Math.round(confidence * 100) / 100,
  };
}
