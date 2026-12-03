// Fallback implementation for when transformers.js models are not available
import { findSimilarTemplates, adaptTemplateToQuery } from "./similarity-search";
import { loadTrainingData } from "./training-data-loader";
import { type ResponseTemplate } from "../shared/schema";
import { getDepartmentPrompt } from "../shared/department-prompts";
import { milvusVectorStore } from "./milvus-vector-store";

export class FallbackLLM {
  private initialized = false;
  private embeddingDimension: number = 384; // 기본값 (하위 호환성), 런타임에 동적 감지됨

  async initialize() {
    if (this.initialized) return;
    this.initialized = true;
  }

  async generateText(prompt: string, maxLength: number = 512): Promise<string> {
    try {
      console.log('[fallback-llm] Generating Korean response with AI-PMP VOC template');
      
      // 1단계: 유사도 기반 답변 시도 (고품질 답변)
      const similarityResponse = await this.generateSimilarityBasedResponse(prompt);
      if (similarityResponse && similarityResponse.length > 50) {
        console.log(`[fallback-llm] ✓ Generated high-quality similarity-based response (${similarityResponse.length} chars)`);
        return similarityResponse;
      }
      
      // 2단계: VOC 표준 양식 기반 답변 생성
      const contextualResponse = this.generateContextualResponse(prompt);
      console.log(`[fallback-llm] ✓ Generated AI-PMP VOC contextual response (${contextualResponse.length} chars)`);
      return contextualResponse;
      
    } catch (error) {
      console.error('[fallback-llm] Response generation failed:', error);
      return this.getDefaultResponse();
    }
  }

  private async generateSimilarityBasedResponse(prompt: string): Promise<string | null> {
    try {
      const analysis = this.analyzePrompt(prompt);
      if (!analysis.petitionContent || analysis.petitionContent.length < 5) {
        return null;
      }
      
      // 1단계: Milvus 벡터 스토어에서 유사한 VOC 데이터 검색 (4,866개 벡터)
      let vocContext: { keywords: string[], keyPoints: string[], category: string, department: string } = {
        keywords: [],
        keyPoints: [],
        category: "",
        department: analysis.department || "영업기획처"
      };
      
      try {
        const vocResults = await milvusVectorStore.searchSimilarByDepartment(
          analysis.petitionContent,
          analysis.department,
          5
        );
        
        console.log(`[similarity-search] Milvus VOC search returned ${vocResults.length} results`);
        
        if (vocResults.length > 0) {
          // VOC 데이터에서 핵심 정보 추출 (직접 복사하지 않음)
          vocContext = this.extractVocContext(vocResults, analysis);
          console.log(`[similarity-search] Extracted VOC context: ${vocContext.keywords.length} keywords, ${vocContext.keyPoints.length} key points`);
        }
      } catch (vocError) {
        console.warn('[similarity-search] Milvus VOC search failed:', vocError);
      }
      
      // 2단계: 학습 데이터 템플릿에서 추가 컨텍스트 수집
      const trainingData = loadTrainingData();
      if (trainingData.length > 0) {
        const similarTemplates = findSimilarTemplates(
          analysis.petitionContent,
          trainingData,
          analysis.department,
          3
        );
        
        if (similarTemplates.length > 0) {
          // 템플릿에서 추가 키워드 추출
          similarTemplates.forEach(template => {
            if (template.keywords) {
              vocContext.keywords.push(...template.keywords.filter(k => !vocContext.keywords.includes(k)));
            }
          });
        }
      }
      
      // 3단계: 컨텍스트를 기반으로 새로운 응답 생성 (RAG 방식)
      const synthesizedResponse = this.synthesizeResponseFromContext(analysis, vocContext);
      
      if (synthesizedResponse && synthesizedResponse.length > 50) {
        console.log(`[similarity-search] ✓ Synthesized new response from VOC context (${synthesizedResponse.length} chars)`);
        return synthesizedResponse;
      }
      
      return null;
      
    } catch (error) {
      console.error('[similarity-search] Failed to generate similarity-based response:', error);
      return null;
    }
  }
  
  // VOC 검색 결과에서 핵심 정보 추출 (직접 복사하지 않고 학습용으로 활용)
  private extractVocContext(vocResults: any[], analysis: any): { keywords: string[], keyPoints: string[], category: string, department: string } {
    const keywords: Set<string> = new Set();
    const keyPoints: Set<string> = new Set();
    let category = "";
    let department = analysis.department || "영업기획처";
    
    vocResults.forEach((voc, index) => {
      // 부서 정보 추출
      if (index === 0 && voc.department) {
        department = voc.department;
      }
      
      // 카테고리 정보 추출
      if (index === 0 && voc.category) {
        category = voc.category;
      }
      
      // 민원 제목에서 키워드 추출
      if (voc.title) {
        this.extractKeywordsFromText(voc.title).forEach(k => keywords.add(k));
      }
      
      // 민원 내용에서 핵심 포인트 추출 (문장 복사 X, 주제만 추출)
      if (voc.content) {
        this.extractTopicsFromContent(voc.content).forEach(t => keyPoints.add(t));
      }
      
      // 응답에서 핵심 처리 방식 추출 (문장 복사 X, 처리 방향만 추출)
      if (voc.response) {
        this.extractResolutionApproach(voc.response).forEach(r => keyPoints.add(r));
      }
    });
    
    return {
      keywords: Array.from(keywords).slice(0, 10),
      keyPoints: Array.from(keyPoints).slice(0, 5),
      category,
      department
    };
  }
  
  // 텍스트에서 키워드 추출
  private extractKeywordsFromText(text: string): string[] {
    const keywords: string[] = [];
    
    // AI-PMP 관련 키워드
    const aiPmpKeywords = ['환불', '예약', '좌석', '결제', '취소', '지연', '배차', '할인', '정기권', '회원',
                        '승차권', '수수료', '카드', '포인트', '마일리지', '앱', '모바일', '예매', '변경',
                        '열차', '운행', '시간표', '노선', '역', '플랫폼', '승객', '서비스', '고객센터'];
    
    const lowerText = text.toLowerCase();
    aiPmpKeywords.forEach(keyword => {
      if (lowerText.includes(keyword)) {
        keywords.push(keyword);
      }
    });
    
    return keywords;
  }
  
  // 민원 내용에서 주제 추출 (문장 복사 X)
  private extractTopicsFromContent(content: string): string[] {
    const topics: string[] = [];
    
    // 제안/건의 유형 먼저 감지 (최우선)
    if (content.includes('제안') || content.includes('건의')) topics.push('서비스 개선 제안');
    if (content.includes('UI') || content.includes('UX') || content.includes('디자인')) topics.push('디지털 UX/UI 개선 제안');
    if (content.includes('접근성') || content.includes('고령') || content.includes('시니어')) topics.push('고령층 접근성 개선 제안');

    // 거래/서비스 유형
    if (content.includes('환불') || content.includes('취소')) topics.push('환불/취소 관련 문의');
    if (content.includes('지연') || content.includes('연착')) topics.push('열차 지연 관련 문의');
    if (content.includes('예약') || content.includes('예매')) topics.push('예약/예매 관련 문의');
    if (content.includes('좌석') || content.includes('자리')) topics.push('좌석 관련 문의');
    if (content.includes('결제') || content.includes('카드')) topics.push('결제 관련 문의');
    if (content.includes('할인') || content.includes('혜택')) topics.push('할인/혜택 관련 문의');
    if (content.includes('불만') || content.includes('불편')) topics.push('서비스 개선 요청');
    if (content.includes('칭찬') || content.includes('감사')) topics.push('칭찬/감사 의견');
    if (content.includes('앱') || content.includes('홈페이지')) topics.push('디지털 서비스 관련 문의');
    
    return topics;
  }
  
  // 응답에서 처리 방향 추출 (문장 복사 X)
  private extractResolutionApproach(response: string): string[] {
    const approaches: string[] = [];
    
    if (response.includes('확인') && response.includes('처리')) approaches.push('확인 후 처리 진행');
    if (response.includes('안내') || response.includes('설명')) approaches.push('상세 안내 제공');
    if (response.includes('개선') || response.includes('반영')) approaches.push('서비스 개선 반영');
    if (response.includes('환불') || response.includes('보상')) approaches.push('환불/보상 처리');
    if (response.includes('담당') && response.includes('전달')) approaches.push('담당 부서 전달');
    if (response.includes('죄송') || response.includes('사과')) approaches.push('사과 및 재발 방지');
    
    return approaches;
  }
  
  // 컨텍스트를 기반으로 새로운 응답 합성 (VOC 표준화 양식 기반)
  private synthesizeResponseFromContext(analysis: any, vocContext: { keywords: string[], keyPoints: string[], category: string, department: string }): string {
    const petitionContent = analysis.petitionContent || "";
    const department = vocContext.department || analysis.department || "영업기획처";
    const tone = analysis.tone || 'formal';
    const length = analysis.length || 'medium';

    // 민원 유형 분석
    const petitionType = this.analyzePetitionType(petitionContent);

    // 민원 내용에서 핵심 정보 추출
    const contentDetails = this.extractContentDetails(petitionContent);

    // 톤별 인사말
    const greeting = this.getToneGreeting(department, petitionType, tone);

    // 톤별 감사/사과 메시지
    const thankYou = this.getToneThankYou(petitionType, tone);

    // 문의 이해 확인
    const categorySummary = this.generateCategorySummary(petitionContent, contentDetails, vocContext, petitionType);
    const understanding = `문의주신 내용은 [${categorySummary}]으로 이해하였으며, 다음과 같이 답변 드립니다.`;

    // 본문 응답 생성 (길이 반영)
    const mainResponse = this.generateVocBasedMainResponse(petitionContent, contentDetails, vocContext, petitionType, length);

    // 톤별 마무리
    const closing = this.getToneClosing(tone);

    // 서명
    const signature = `AI-PMP ${department} [담당자명] 드림`;

    return `${greeting}\n${thankYou}\n\n${understanding}\n\n${mainResponse}\n\n${closing}\n\n${signature}`;
  }

  // 톤별 인사말
  private getToneGreeting(department: string, petitionType: string, tone: string): string {
    switch (tone) {
      case 'friendly':
        return `안녕하세요, 고객님! AI-PMP ${department}입니다. 연락 주셔서 반갑습니다.`;
      case 'empathetic':
        return petitionType === 'complaint' || petitionType === 'delay'
          ? `안녕하십니까, 고객님. 먼저 불편을 드려 진심으로 사과드립니다. AI-PMP ${department} 담당자입니다.`
          : `안녕하십니까, 고객님. AI-PMP ${department} 담당자입니다. 고객님의 소중한 의견에 깊이 감사드립니다.`;
      case 'professional':
        return `안녕하십니까. AI-PMP ${department}입니다.`;
      default: // formal
        return `안녕하십니까, 고객님. AI-PMP ${department} 담당자입니다.`;
    }
  }

  // 톤별 감사/사과 메시지
  private getToneThankYou(petitionType: string, tone: string): string {
    switch (tone) {
      case 'friendly':
        return petitionType === 'compliment'
          ? "따뜻한 격려의 말씀 정말 감사해요! 앞으로도 더 좋은 서비스로 보답하겠습니다."
          : "소중한 의견 남겨주셔서 진심으로 감사드려요!";
      case 'empathetic':
        return petitionType === 'complaint' || petitionType === 'delay'
          ? "고객님께서 겪으신 불편한 상황에 대해 충분히 공감하며, 더 나은 서비스를 제공하지 못한 점 거듭 사과드립니다."
          : "AI-PMP를 이용해 주시고 소중한 시간을 내어 의견을 남겨주셔서 깊이 감사드립니다.";
      default:
        return "AI-PMP를 이용해 주시고 소중한 의견을 보내주셔서 감사드립니다.";
    }
  }

  // 톤별 마무리 문구
  private getToneClosing(tone: string): string {
    switch (tone) {
      case 'friendly':
        return "더 궁금하신 점이 있으시면 언제든지 AI-PMP고객센터(1800-1472)로 연락 주세요! 항상 도움드리겠습니다 😊";
      case 'empathetic':
        return "고객님의 불편이 하루빨리 해소되길 바라며, 추가 도움이 필요하시면 AI-PMP고객센터(1800-1472)로 언제든지 연락 주십시오. 진심으로 감사드립니다.";
      case 'professional':
        return "추가 문의사항은 AI-PMP고객센터(1800-1472)로 연락하시기 바랍니다. 감사합니다.";
      default: // formal
        return "더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.";
    }
  }
  
  // 분류 기반 문의 요약 생성
  private generateCategorySummary(content: string, details: any, vocContext: any, petitionType: string): string {
    // 카테고리가 있으면 사용
    if (vocContext.category) {
      return `${vocContext.category} 관련 문의`;
    }
    
    // 민원 내용에서 핵심 주제 추출
    const topics: string[] = [];
    
    // 날짜/구간 정보 포함
    if (details.dates.length > 0 || details.stations.length > 0) {
      let routeInfo = "";
      if (details.dates.length > 0) routeInfo += details.dates[0] + " ";
      if (details.stations.length > 0) routeInfo += details.stations.join("-") + " 구간 ";
      if (details.trainInfo.length > 0) routeInfo += details.trainInfo[0] + " ";
      topics.push(routeInfo.trim());
    }
    
    // 민원 유형별 요약
    switch (petitionType) {
      case 'suggestion':
        topics.push('서비스 개선 제안');
        break;
      case 'refund':
        topics.push('환불/취소 처리 문의');
        break;
      case 'delay':
        topics.push('열차 지연 관련 문의');
        break;
      case 'reservation':
        topics.push('예약/예매 문의');
        break;
      case 'complaint':
        topics.push('서비스 불편 접수');
        break;
      case 'compliment':
        topics.push('감사 및 격려 의견');
        break;
      case 'inquiry':
        if (vocContext.keywords.length > 0) {
          topics.push(`${vocContext.keywords.slice(0, 2).join(', ')} 관련 문의`);
        } else {
          topics.push('일반 문의');
        }
        break;
      default:
        if (vocContext.keywords.length > 0) {
          topics.push(`${vocContext.keywords.slice(0, 2).join(', ')} 관련 문의`);
        } else {
          topics.push('고객 의견');
        }
    }
    
    return topics.filter(t => t).join(' - ');
  }
  
  // VOC 학습 데이터 기반 본문 응답 생성
  private generateVocBasedMainResponse(content: string, details: any, vocContext: any, petitionType: string, length: string = 'medium'): string {
    const keyPoints = vocContext.keyPoints || [];
    const keywords = vocContext.keywords || [];
    const isShort = length === 'short';
    const isLong = length === 'long';
    let response = "";
    
    // 민원 유형별 기본 구조 + VOC 컨텍스트 활용
    switch (petitionType) {
      case 'refund':
        response = "■ 환불/취소 처리 안내\n\n";
        if (details.amounts.length > 0) {
          response += `${details.amounts[0]} 금액에 대한 `;
        }
        if (details.dates.length > 0) {
          response += `${details.dates[0]} 이용분 `;
        }
        response += "승차권의 취소 및 환불 처리에 대해 안내드립니다.\n\n";
        response += "• 환불 수수료 안내\n";
        response += "  - 출발 3시간 전까지: 400원\n";
        response += "  - 출발 3시간 이내: 운임의 5%\n";
        response += "  - 출발 이후: 운임의 15%\n\n";
        response += "• 환불 신청 방법\n";
        response += "  - AI-PMP앱 → 승차권 → 승차권 확인/취소\n";
        response += "  - AI-PMP홈페이지 → 마이페이지 → 승차권 확인/취소\n";
        response += "  - 역 창구 방문 (영업시간 내)";
        if (keyPoints.length > 0) {
          response += `\n\n고객님의 요청사항에 대해 ${keyPoints[0]}을(를) 통해 처리해 드리겠습니다.`;
        }
        break;
        
      case 'delay':
        response = "■ 열차 지연 관련 안내\n\n";
        response += "먼저 열차 지연으로 불편을 드려 대단히 죄송합니다.\n\n";
        if (details.dates.length > 0 || details.stations.length > 0) {
          response += `${details.dates[0] || ''} ${details.stations.join('-') || ''} `;
          if (details.trainInfo.length > 0) response += `${details.trainInfo[0]} `;
          response += "이용 시 발생한 지연에 대해 안내드립니다.\n\n";
        }
        response += "• 지연 보상 안내\n";
        response += "  - 20분 이상 지연: 지연증명서 발급 및 운임 일부 환불 가능\n";
        response += "  - 60분 이상 지연: 운임 전액 환불 가능\n\n";
        response += "• 지연교통비 신청\n";
        response += "  - AI-PMP홈페이지 → 이용안내 → 지연교통비 신청\n";
        response += "  - 필요서류: 지연증명서, 대체교통 영수증";
        if (keyPoints.length > 0) {
          response += `\n\n${keyPoints[0]}을(를) 통해 고객님의 불편을 해소해 드리겠습니다.`;
        }
        break;
        
      case 'reservation':
        response = "■ 예약/예매 관련 안내\n\n";
        if (details.dates.length > 0 || details.stations.length > 0) {
          response += `${details.dates[0] || ''} ${details.stations.join('-') || ''} 구간 `;
          response += "예약에 관해 안내드립니다.\n\n";
        } else {
          response += "승차권 예약/예매에 관해 안내드립니다.\n\n";
        }
        response += "• 예매 방법\n";
        response += "  - AI-PMP앱에서 실시간 예매 (가장 빠른 방법)\n";
        response += "  - AI-PMP홈페이지(etk.aipmp.example.com) 예매\n";
        response += "  - 역 창구 방문 구매\n\n";
        response += "• 예매 기간\n";
        response += "  - 출발 1개월 전부터 예매 가능\n";
        response += "  - 예약대기 서비스 이용 가능";
        if (details.userAction) {
          response += `\n\n고객님께서 요청하신 "${details.userAction}" 사항은 확인 후 처리해 드리겠습니다.`;
        }
        break;
        
      case 'complaint':
        response = "■ 고객 의견 접수\n\n";
        response += "먼저 불편을 끼쳐드린 점 진심으로 사과드립니다.\n\n";
        if (details.specificIssue) {
          response += `고객님께서 말씀해 주신 "${details.specificIssue.substring(0, 40)}..." 관련 사항은 `;
          response += "담당 부서에 전달하여 서비스 개선에 적극 반영하도록 하겠습니다.\n\n";
        } else {
          response += "고객님의 소중한 의견은 담당 부서에 전달하여 서비스 개선에 반영하겠습니다.\n\n";
        }
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]} 방향으로 개선하도록 하겠습니다.\n\n`;
        }
        response += "고객님의 의견이 더 나은 AI-PMP를 만드는 데 큰 힘이 됩니다.";
        break;
        
      case 'compliment':
        response = "■ 감사 인사\n\n";
        response += "고객님의 따뜻한 격려에 저희 직원들이 큰 힘을 얻습니다.\n\n";
        if (details.stations.length > 0 || details.dates.length > 0) {
          response += `${details.dates[0] || ''} ${details.stations.join(', ') || ''} `;
          response += "이용 시 좋은 경험을 하셨다니 기쁩니다.\n\n";
        }
        response += "앞으로도 고객님께 더욱 만족스러운 서비스를 제공하기 위해 최선을 다하겠습니다.\n";
        response += "말씀해 주신 내용은 해당 직원에게 전달하여 격려하도록 하겠습니다.";
        break;
        
      case 'inquiry':
        response = "■ 문의 답변\n\n";
        if (keywords.length > 0) {
          response += `${keywords.slice(0, 3).join(', ')} 관련하여 `;
        }
        if (details.specificIssue) {
          response += `"${details.specificIssue.substring(0, 30)}..." 문의에 대해 안내드립니다.\n\n`;
        } else {
          response += "문의하신 내용에 대해 안내드립니다.\n\n";
        }
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]}을(를) 통해 안내해 드리겠습니다.\n\n`;
        }
        response += "보다 상세한 안내가 필요하시면 AI-PMP고객센터(1800-1472)로 문의 부탁드립니다.";
        break;
        
      case 'suggestion':
        response = "■ 서비스 개선 제안 접수\n\n";
        response += "고객님의 소중한 서비스 개선 제안을 감사히 받았습니다.\n\n";
        if (details.specificIssue) {
          response += `고객님께서 제안해 주신 "${details.specificIssue.substring(0, 60)}..." 내용을 면밀히 검토하겠습니다.\n\n`;
        } else {
          response += "제안해 주신 내용을 담당 부서에서 면밀히 검토하겠습니다.\n\n";
        }
        response += "• 제안 처리 절차\n";
        response += "  - 고객 제안 접수 및 내용 검토\n";
        response += "  - 담당 부서 전달 및 실현 가능성 분석 (약 1~2주 소요)\n";
        response += "  - 검토 결과 및 반영 여부 안내\n\n";
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]} 방향으로 적극 검토하겠습니다.\n\n`;
        }
        response += "고객님의 아이디어와 참여가 더 나은 AI-PMP 서비스를 만드는 데 큰 힘이 됩니다.";
        break;

      default:
        response = "■ 답변 안내\n\n";
        response += "고객님께서 보내주신 의견 감사드립니다.\n\n";
        if (details.specificIssue) {
          response += `"${details.specificIssue.substring(0, 40)}..." 관련 `;
        }
        response += "말씀하신 내용을 검토하여 신속하게 처리하겠습니다.";
        if (keyPoints.length > 0) {
          response += `\n\n${keyPoints[0]} 방향으로 검토하겠습니다.`;
        }
    }

    // ── 길이 조절 ──
    if (isShort) {
      // 간단함: 불릿 상세 항목 제거, 핵심 문단만 유지 (첫 2~3 줄)
      const lines = response.split('\n');
      const essential: string[] = [];
      for (const line of lines) {
        if (line.startsWith('  -') || line.startsWith('  ─')) continue; // 세부 항목 제거
        essential.push(line);
        if (essential.filter(l => l.trim().length > 0).length >= 6) break; // 비어 있지 않은 줄 6개
      }
      response = essential.join('\n').trimEnd();
    } else if (isLong) {
      // 상세함: VOC keyPoints 전부 포함 + 추가 안내 문단
      if (keyPoints.length > 1) {
        response += '\n\n■ 추가 안내\n';
        keyPoints.slice(1).forEach((pt: string) => {
          response += `• ${pt}\n`;
        });
      }
      response += '\n\n■ 이용 방법 요약\n';
      response += '• AI-PMP앱 또는 홈페이지(etk.aipmp.example.com)에서 24시간 처리 가능합니다.\n';
      response += '• 역 창구 방문 시에는 운영시간(오전 6시~익일 오전 1시)을 확인 부탁드립니다.\n';
      response += '• 자세한 사항은 AI-PMP고객센터(1800-1472) 또는 AI-PMP 홈페이지 FAQ를 참고해 주십시오.';
    }

    return response;
  }
  
  // 민원 내용에서 구체적인 세부 정보 추출
  private extractContentDetails(content: string): { 
    dates: string[], 
    stations: string[], 
    trainInfo: string[], 
    amounts: string[],
    specificIssue: string,
    userAction: string
  } {
    const dates: string[] = [];
    const stations: string[] = [];
    const trainInfo: string[] = [];
    const amounts: string[] = [];
    
    // 날짜 추출 (다양한 형식)
    const datePatterns = [
      /(\d{4}[-./]\d{1,2}[-./]\d{1,2})/g,
      /(\d{1,2}월\s*\d{1,2}일)/g,
      /(오늘|어제|내일|지난\s*주|이번\s*주)/g
    ];
    datePatterns.forEach(pattern => {
      const matches = content.match(pattern);
      if (matches) dates.push(...matches);
    });
    
    // 역 이름 추출
    const stationPattern = /(수서|동탄|평택지제|천안아산|오송|대전|김천구미|동대구|신경주|울산|부산|광주송정|목포|익산|전주|여수엑스포|공주|정읍|순천|나주)/g;
    const stationMatches = content.match(stationPattern);
    if (stationMatches) stations.push(...Array.from(new Set(stationMatches)));
    
    // 열차 정보 추출
    const trainPattern = /(AI-PMP\s*\d+호|열차\s*번호\s*\d+|\d+호\s*열차)/g;
    const trainMatches = content.match(trainPattern);
    if (trainMatches) trainInfo.push(...trainMatches);
    
    // 금액 추출
    const amountPattern = /(\d{1,3}(,\d{3})*원|\d+만\s*원)/g;
    const amountMatches = content.match(amountPattern);
    if (amountMatches) amounts.push(...amountMatches);
    
    // 구체적인 문제 상황 추출 (첫 50자 요약)
    let specificIssue = "";
    const issueKeywords = ['문제', '불편', '요청', '문의', '질문', '궁금', '안내', '확인'];
    for (const keyword of issueKeywords) {
      const idx = content.indexOf(keyword);
      if (idx !== -1) {
        specificIssue = content.substring(Math.max(0, idx - 20), Math.min(content.length, idx + 30)).trim();
        break;
      }
    }
    if (!specificIssue && content.length > 0) {
      specificIssue = content.substring(0, Math.min(50, content.length)).trim();
    }
    
    // 사용자가 원하는 조치 추출
    let userAction = "";
    const actionKeywords = ['원합니다', '해주세요', '바랍니다', '부탁드립니다', '요청합니다', '알려주세요'];
    for (const keyword of actionKeywords) {
      const idx = content.indexOf(keyword);
      if (idx !== -1) {
        userAction = content.substring(Math.max(0, idx - 30), idx + keyword.length).trim();
        break;
      }
    }
    
    return { dates, stations, trainInfo, amounts, specificIssue, userAction };
  }
  
  // 동적 이해 표현 생성 (실제 민원 내용 반영)
  private generateDynamicUnderstanding(content: string, details: any, keywords: string[], petitionType: string): string {
    let understanding = "고객님께서 ";
    
    // 날짜/역/열차 정보가 있으면 포함
    if (details.dates.length > 0) {
      understanding += `${details.dates[0]} `;
    }
    if (details.stations.length > 0) {
      understanding += `${details.stations.join('-')} 구간 `;
    }
    if (details.trainInfo.length > 0) {
      understanding += `${details.trainInfo[0]} `;
    }
    
    // 민원 유형별 이해 표현
    switch (petitionType) {
      case 'refund':
        understanding += "이용 관련 환불/취소 처리에 대해 문의해 주셨습니다.";
        break;
      case 'delay':
        understanding += "열차 지연으로 인한 불편 사항을 접수해 주셨습니다.";
        break;
      case 'reservation':
        understanding += "예약/예매에 대해 문의해 주셨습니다.";
        break;
      case 'complaint':
        if (details.specificIssue) {
          understanding += `"${details.specificIssue.substring(0, 30)}..." 관련 불편 사항을 말씀해 주셨습니다.`;
        } else {
          understanding += "서비스 이용 중 불편하셨던 점을 말씀해 주셨습니다.";
        }
        break;
      case 'compliment':
        understanding += "저희 서비스에 대해 따뜻한 말씀을 보내주셨습니다.";
        break;
      default:
        if (keywords.length > 0) {
          understanding += `${keywords.slice(0, 2).join(', ')} 관련하여 문의해 주셨습니다.`;
        } else {
          understanding += "소중한 의견을 보내주셨습니다.";
        }
    }
    
    return understanding;
  }
  
  // 민원 유형 분석 (제안/건의 유형을 최우선 체크 — 예매·예약 키워드보다 의도가 중요)
  private analyzePetitionType(content: string): string {
    // 1순위: 제안/건의 (내용에 "예매" 같은 단어가 있어도 제안이 실제 의도일 수 있음)
    const suggestionKeywords = ['제안', '건의', '아이디어', '개선안', '개선해', '개선되', '개선이', 'UI', 'UX', '재구성', '재설계', '디자인', '폰트', '글씨', '색깔', '접근성', '시니어', '고령층을 위한', '불편을 해소'];
    if (suggestionKeywords.some(k => content.includes(k))) return 'suggestion';

    // 2순위: 칭찬/감사 (긍정 의도)
    if (content.includes('칭찬') || content.includes('감사') || content.includes('훌륭')) return 'compliment';

    // 3순위: 거래 유형 (환불·지연·예약은 명확한 트랜잭션 민원)
    if (content.includes('환불') || content.includes('취소')) return 'refund';
    if (content.includes('지연') || content.includes('연착')) return 'delay';
    if ((content.includes('예약') || content.includes('예매')) && !content.includes('어려')) return 'reservation';

    // 4순위: 불만/불편
    if (content.includes('불만') || content.includes('불편') || content.includes('항의')) return 'complaint';

    // 5순위: 일반 문의
    if (content.includes('문의') || content.includes('질문') || content.includes('알려')) return 'inquiry';

    return 'general';
  }
  
  // 감사 메시지 생성
  private getThankYouMessage(petitionType: string): string {
    switch (petitionType) {
      case 'compliment':
        return "AI-PMP를 이용해 주시고 따뜻한 격려의 말씀까지 보내주셔서 진심으로 감사드립니다.";
      case 'complaint':
        return "먼저 불편을 끼쳐드린 점 진심으로 사과드리며, 소중한 의견에 감사드립니다.";
      case 'delay':
        return "열차 이용에 불편을 드려 대단히 죄송합니다. 고객님의 양해에 감사드립니다.";
      default:
        return "AI-PMP를 이용해 주시고 소중한 의견을 보내주셔서 감사드립니다.";
    }
  }
  
  // 이해 표현 생성
  private generateUnderstandingStatement(content: string, keywords: string[], petitionType: string): string {
    const relevantKeywords = keywords.slice(0, 3).join(', ');
    
    switch (petitionType) {
      case 'refund':
        return `고객님께서 ${relevantKeywords ? relevantKeywords + ' 관련 ' : ''}환불/취소 처리에 대해 문의해 주셨습니다.`;
      case 'delay':
        return `고객님께서 열차 지연으로 인한 불편 사항을 접수해 주셨습니다.`;
      case 'reservation':
        return `고객님께서 ${relevantKeywords ? relevantKeywords + ' 관련 ' : ''}예약/예매에 대해 문의해 주셨습니다.`;
      case 'complaint':
        return `고객님께서 서비스 이용 중 불편하셨던 점을 말씀해 주셨습니다.`;
      case 'compliment':
        return `고객님께서 저희 서비스에 대해 따뜻한 말씀을 보내주셨습니다.`;
      case 'inquiry':
        return `고객님께서 ${relevantKeywords ? relevantKeywords + '에 대해 ' : ''}문의해 주셨습니다.`;
      default:
        return `고객님께서 보내주신 의견을 확인하였습니다.`;
    }
  }
  
  // 동적 본문 응답 생성 (민원 내용 + VOC 컨텍스트 기반)
  private generateDynamicMainResponse(content: string, details: any, vocContext: { keywords: string[], keyPoints: string[], category: string, department: string }, petitionType: string): string {
    const keyPoints = vocContext.keyPoints;
    const keywords = vocContext.keywords;
    let response = "";
    
    switch (petitionType) {
      case 'refund':
        response = "환불/취소 관련 문의에 대해 답변드립니다.\n\n";
        if (details.amounts.length > 0) {
          response += `${details.amounts[0]} 금액에 대한 `;
        }
        if (details.dates.length > 0) {
          response += `${details.dates[0]} 이용분 `;
        }
        response += "승차권 취소 및 환불은 열차 출발 전까지 AI-PMP 앱, 홈페이지 또는 역 창구에서 가능합니다. ";
        response += "취소 수수료는 취소 시점에 따라 차등 적용됩니다.\n\n";
        if (details.userAction) {
          response += `고객님께서 "${details.userAction}" 하신 요청사항에 대해 `;
        }
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]} 방향으로 처리해 드리겠습니다.`;
        } else {
          response += "담당자 확인 후 신속히 처리해 드리겠습니다.";
        }
        break;
        
      case 'delay':
        response = "열차 지연으로 인한 불편에 대해 깊이 사과드립니다.\n\n";
        if (details.dates.length > 0) {
          response += `${details.dates[0]} `;
        }
        if (details.stations.length > 0) {
          response += `${details.stations.join('-')} 구간 `;
        }
        if (details.trainInfo.length > 0) {
          response += `${details.trainInfo[0]} `;
        }
        response += "이용 시 발생한 지연에 대해 안내드립니다.\n\n";
        response += "지연 시간에 따른 보상 규정에 따라 처리해 드리겠습니다. ";
        response += "20분 이상 지연 시 지연 증명서 발급 및 운임 일부 환불이 가능합니다.";
        if (keyPoints.length > 0) {
          response += `\n\n${keyPoints[0]}을(를) 통해 고객님의 불편을 해소해 드리겠습니다.`;
        }
        break;
        
      case 'reservation':
        response = "예약/예매 관련 문의에 답변드립니다.\n\n";
        if (details.dates.length > 0) {
          response += `${details.dates[0]} `;
        }
        if (details.stations.length > 0) {
          response += `${details.stations.join('-')} 구간 `;
        }
        response += "예약에 관해 안내드립니다.\n\n";
        response += "AI-PMP 승차권은 출발 1개월 전부터 예매 가능하며, AI-PMP 앱, 홈페이지, 또는 역 창구에서 예약하실 수 있습니다.";
        if (details.userAction) {
          response += `\n\n고객님께서 요청하신 "${details.userAction}" 사항은 확인 후 처리해 드리겠습니다.`;
        }
        break;
        
      case 'complaint':
        response = "고객님께서 불편을 겪으신 점에 대해 다시 한번 사과드립니다.\n\n";
        if (details.specificIssue) {
          response += `"${details.specificIssue.substring(0, 40)}..." 관련하여 `;
        }
        response += "말씀해 주신 내용은 담당 부서에 전달하여 서비스 개선에 적극 반영하도록 하겠습니다.\n\n";
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]} 방향으로 개선하도록 하겠습니다. `;
        }
        response += "고객님의 소중한 의견이 더 나은 AI-PMP를 만드는 데 큰 힘이 됩니다.";
        break;
        
      case 'compliment':
        response = "고객님의 따뜻한 격려에 저희 직원들에게 큰 힘이 됩니다.\n\n";
        if (details.stations.length > 0) {
          response += `${details.stations.join(', ')} 역 `;
        }
        if (details.dates.length > 0) {
          response += `${details.dates[0]} `;
        }
        response += "이용 시 좋은 경험을 하셨다니 기쁩니다. ";
        response += "앞으로도 고객님께 더욱 만족스러운 서비스를 제공하기 위해 최선을 다하겠습니다.";
        break;
        
      case 'inquiry':
        response = "문의하신 내용에 대해 답변드립니다.\n\n";
        if (keywords.length > 0) {
          response += `${keywords.slice(0, 3).join(', ')} 관련하여 `;
        }
        if (details.specificIssue) {
          response += `"${details.specificIssue.substring(0, 30)}..." 문의에 대해 안내드립니다.\n\n`;
        }
        if (keyPoints.length > 0) {
          response += `${keyPoints[0]}을(를) 통해 안내해 드리겠습니다. `;
        }
        response += "추가 문의 사항이 있으시면 AI-PMP 고객센터(1800-8787)로 연락 주시기 바랍니다.";
        break;
        
      default:
        response = "고객님께서 보내주신 의견 감사드립니다.\n\n";
        if (details.specificIssue) {
          response += `"${details.specificIssue.substring(0, 40)}..." 관련 `;
        }
        response += "말씀하신 내용을 검토하여 신속하게 처리하겠습니다.";
        if (keyPoints.length > 0) {
          response += `\n\n${keyPoints[0]} 방향으로 검토하겠습니다.`;
        }
    }
    
    return response;
  }
  
  // 마무리 메시지 생성
  private getClosingMessage(department: string): string {
    return `앞으로도 고객님의 기대에 부응하는 AI-PMP가 되도록 최선을 다하겠습니다.\n감사합니다.\n\n${department} 드림`;
  }
  
  private generateContextualResponse(prompt: string): string {
    const analysis = this.analyzePrompt(prompt);
    
    if (analysis.isResponseRequest) {
      return this.generateDetailedResponse(analysis);
    }
    
    if (analysis.isTitleRequest) {
      return this.generateTitle(analysis);
    }
    
    return this.getDefaultResponse();
  }

  private analyzePrompt(prompt: string): any {
    const lowerPrompt = prompt.toLowerCase();
    
    const isResponseRequest = lowerPrompt.includes("답변:") || 
                             lowerPrompt.includes("답변 구조") || 
                             lowerPrompt.includes("답변을 작성");
    
    const isTitleRequest = lowerPrompt.includes("제목:");
    
    // AI-PMP 부서 추출
    let department = "영업기획처";
    const deptMatch = prompt.match(/담당\s*부서:\s*([^\n\r]+)/) || 
                     prompt.match(/부서:\s*([^\n\r]+)/);
    if (deptMatch && deptMatch[1]) {
      department = deptMatch[1].trim();
    } else {
      // AI-PMP 부서 키워드 감지
      if (lowerPrompt.includes("영업운영")) department = "영업운영처";
      else if (lowerPrompt.includes("고객홍보")) department = "고객홍보처";
      else if (lowerPrompt.includes("디지털혁신")) department = "디지털혁신처";
      else if (lowerPrompt.includes("차량기술")) department = "차량기술처";
      else if (lowerPrompt.includes("승무")) department = "승무처";
      else if (lowerPrompt.includes("시설기술")) department = "시설기술처";
    }
    
    // 민원 내용 추출
    let petitionContent = "";
    const contentMatch = prompt.match(/문의 내용[:\s]*[""]([^""]+)[""]/) || 
                        prompt.match(/문의내용[:\s]*[""]([^""]+)[""]/) ||
                        prompt.match(/질의내용[:\s]*[""]([^""]+)[""]/) ||
                        prompt.match(/내용[:\s]*[""]([^""]+)[""]/) ||
                        prompt.match(/[""]([^""]{20,})[""]/) ||
                        [];
    
    if (contentMatch && contentMatch[1]) {
      petitionContent = contentMatch[1].trim();
    }
    
    // AI-PMP VOC 카테고리 분류
    const content = (petitionContent + " " + prompt).toLowerCase();
    let category = "일반문의";
    let keywords: string[] = [];
    
    if (content.includes("환불") || content.includes("취소")) {
      category = "환불관련문의";
      keywords = ["환불", "취소", "반환", "수수료"];
    } else if (content.includes("지연") || content.includes("연착")) {
      category = "지연관련문의";
      keywords = ["지연", "연착", "도착지연", "운행장애"];
    } else if (content.includes("할인") || content.includes("청소년") || content.includes("경로")) {
      category = "할인관련문의";
      keywords = ["할인", "청소년할인", "경로할인", "장애인할인"];
    } else if (content.includes("정기권") || content.includes("회수권")) {
      category = "정기/회수승차권";
      keywords = ["정기권", "회수권", "10회권", "30회권"];
    } else if (content.includes("결제") || content.includes("카드")) {
      category = "결제관련문의";
      keywords = ["결제", "카드결제", "간편결제", "결제오류"];
    } else if (content.includes("회원") || content.includes("비밀번호") || content.includes("휴면")) {
      category = "회원제도관련문의";
      keywords = ["회원가입", "비밀번호", "휴면", "마일리지"];
    } else if (content.includes("예약") || content.includes("좌석")) {
      category = "예약관련문의";
      keywords = ["예약", "좌석", "좌석변경", "예약변경"];
    } else if (content.includes("공공할인") || content.includes("다자녀") || content.includes("임산부")) {
      category = "공공할인상품";
      keywords = ["공공할인", "다자녀", "청소년", "임산부"];
    } else if (content.includes("배차") || content.includes("증차") || content.includes("운행시간")) {
      category = "배차간격/증차";
      keywords = ["배차", "증차", "운행시간", "운행간격"];
    } else if (content.includes("교통비") || content.includes("보상")) {
      category = "지연교통비문의";
      keywords = ["지연교통비", "보상", "배상", "택시비"];
    }
    
    // 답변 톤 추출 (프롬프트 내 톤 지침 텍스트로 판단)
    let tone = 'formal';
    if (prompt.includes('친근하고 따뜻하게')) tone = 'friendly';
    else if (prompt.includes('공감하고 배려하는')) tone = 'empathetic';
    else if (prompt.includes('전문적이고 명확하게')) tone = 'professional';

    // 답변 길이 추출 (프롬프트 내 자 수 범위로 판단)
    let length = 'medium';
    if (prompt.includes('300~500자') || prompt.includes('핵심만 간결')) length = 'short';
    else if (prompt.includes('1,500~2,500자') || prompt.includes('매우 상세')) length = 'long';

    return {
      isResponseRequest,
      isTitleRequest,
      department,
      petitionContent,
      category,
      keywords,
      tone,
      length,
      originalPrompt: prompt
    };
  }

  private generateDetailedResponse(analysis: any): string {
    const { department, petitionContent, category, keywords, tone = 'formal', length = 'medium' } = analysis;
    
    // 부서별 프롬프트 설정 가져오기
    const deptConfig = getDepartmentPrompt(department);
    
    // 카테고리별 가이드라인 생성
    const guidelines = this.generateCategoryGuidelines(category, petitionContent, department);
    
    // 문의 내용 요약
    let contentSummary = category;
    if (petitionContent && petitionContent.length > 0) {
      contentSummary = petitionContent.length > 100 
        ? petitionContent.substring(0, 100) + '...' 
        : petitionContent;
    }

    // 톤별 인사말/마무리
    const petitionType = this.analyzePetitionType(petitionContent);
    const greeting = this.getToneGreeting(department, petitionType, tone);
    const closing = this.getToneClosing(tone);
    
    // AI-PMP VOC 표준 양식 적용
    const response = `${greeting}

문의주신 내용은 [${contentSummary}] 관련으로 이해하였으며, 다음과 같이 답변 드립니다.

${guidelines}

${closing}

${deptConfig.signature}`;

    return response;
  }

  private generateCategoryGuidelines(category: string, petitionContent: string, department: string): string {
    // 유사도 기반 답변 시도
    try {
      const trainingData = loadTrainingData();
      if (trainingData.length > 0) {
        const similarTemplates = findSimilarTemplates(
          petitionContent,
          trainingData,
          department,
          1
        );
        
        if (similarTemplates.length > 0 && similarTemplates[0].similarity > 0.2) {
          const fullResponse = similarTemplates[0].responseContent;
          // 답변 본문 부분 추출 (인사말과 마무리 사이)
          const bodyMatch = fullResponse.match(/다음과 같이 답변 드립니다\.([\s\S]*?)(?:더 궁금한 점|감사합니다)/);
          
          if (bodyMatch && bodyMatch[1]) {
            const body = bodyMatch[1].trim();
            console.log('[similarity-search] ✓ Using similarity-based response body');
            return body;
          }
        }
      }
    } catch (error) {
      console.warn('[similarity-search] Failed to extract body from training data:', error);
    }
    
    // 카테고리별 기본 가이드라인
    const lowerContent = petitionContent.toLowerCase();
    
    switch (category) {
      case "환불관련문의":
        return `■ 환불 수수료 안내
- 출발 3시간 전까지: 400원
- 출발 3시간 이내: 운임의 5%
- 출발 이후: 운임의 15%

■ 환불 신청 방법
- AI-PMP 앱 → 승차권 → 승차권 확인/취소
- AI-PMP 홈페이지 → 마이페이지 → 승차권 확인/취소
- 역 창구 방문 (영업시간 내)

■ 환불 처리 기간
- 신용카드: 3~5 영업일
- 계좌이체: 2~3 영업일

※ 열차 지연으로 인한 환불 시에는 수수료가 면제됩니다.`;

      case "지연관련문의":
        return `금번 열차 지연으로 고객님께 불편을 드려 대단히 죄송합니다.

AI-PMP는 항상 정시운행을 위해 최선을 다하고 있으며, 향후 유사한 상황이 발생하지 않도록 더욱 노력하겠습니다.

■ 열차 운행정보 확인
- AI-PMP 앱 또는 홈페이지에서 실시간으로 확인하실 수 있습니다.

■ 지연 시 보상
- 20분 이상 지연 시 지연교통비 신청이 가능합니다.
- AI-PMP 홈페이지 → 고객센터 → 지연교통비 신청`;

      case "할인관련문의":
        return `■ AI-PMP 할인 종류
- 청소년 할인: 만 13세~18세, 일반석 20% 할인
- 경로 할인: 만 65세 이상, 일반석 30% 할인
- 장애인 할인: 장애인증 소지자, 동반 1인 포함 50% 할인
- 조기예매 할인: 출발 14일 전 예매 시 5~10% 할인
- 단체할인: 10인 이상 단체, 15% 할인

■ 할인 적용 방법
- 예매 시 할인 유형 선택
- 탑승 시 해당 증빙서류 지참 필수

■ 중복 할인
- 일부 할인은 중복 적용이 불가합니다.`;

      case "정기/회수승차권":
        return `■ 정기권/회수권 종류
- 10회권: 일반운임 대비 10% 할인
- 30회권: 일반운임 대비 15% 할인

■ 구매 방법
- AI-PMP 앱 → 승차권 예약 → 정기권/회수권 선택
- AI-PMP 홈페이지 → 승차권 예약 → 정기권/회수권

■ 유효기간
- 정기권: 구매일로부터 30일
- 회수권: 구매일로부터 60일

■ 잔여 횟수 확인
- AI-PMP 앱 → 마이페이지 → 정기권/회수권 관리`;

      case "결제관련문의":
        return `■ 이용 가능한 결제 수단
- 신용/체크카드
- 간편결제 (네이버페이, 카카오페이, 삼성페이 등)
- 계좌이체
- 휴대폰 결제

■ 결제 오류 시 조치
1. 인터넷 연결 상태 확인
2. 카드 한도 및 유효기간 확인
3. 다른 결제 수단으로 재시도
4. 지속적인 오류 시 고객센터 문의

■ 현금영수증 발급
- AI-PMP 홈페이지 → 마이페이지 → 현금영수증 신청`;

      case "회원제도관련문의":
        return `■ 회원가입
- AI-PMP 앱/홈페이지 → 회원가입 → 본인인증 → 정보입력 → 완료

■ 비밀번호 재설정
- AI-PMP 앱/홈페이지 → 로그인 → 비밀번호 찾기 → 본인인증 → 새 비밀번호 설정

■ 휴면 해제
- AI-PMP 앱/홈페이지 → 로그인 시도 → 휴면 해제 안내 → 본인인증 → 해제 완료
- 1년 이상 미이용 시 휴면 상태로 전환됩니다.

■ 마일리지 확인
- AI-PMP 앱 → 마이페이지 → 마일리지 조회/사용`;

      case "공공할인상품":
        return `■ 공공할인 등록 방법
AI-PMP 홈페이지 → 로그인 → 회원서비스 → 공공할인 이용신청 → 공공할인 등록

■ 주의사항
- 휴면회원 상태인 경우 정상 전환 후 이용 가능합니다.
- 중복신청은 불가합니다.

■ 공공할인 승차권 구매
AI-PMP홈페이지 → 이용안내 → 승차권 이용안내 → 공공할인상품이용안내`;

      case "배차간격/증차":
        return `■ 현재 운행 현황
AI-PMP는 고객님의 이동 편의를 위해 최선을 다하고 있습니다.

■ 시간표 확인
- AI-PMP 앱 → 열차시간표
- AI-PMP 홈페이지 → 열차시간표

■ 증편 관련
고객님의 소중한 의견은 향후 열차 운행계획 수립 시 참고하겠습니다.`;

      case "지연교통비문의":
        return `■ 지연교통비 지급 기준
- 열차 도착이 20분 이상 지연된 경우 지급 대상입니다.

■ 신청 방법
- AI-PMP 홈페이지 → 고객센터 → 지연교통비 신청
- 고객의 소리 게시판을 통한 신청

■ 필요 서류
- 승차권 사본 (또는 예약번호)
- 대체 교통수단 이용 영수증 (택시비 등)

■ 처리 기간
- 신청 후 7~14일 이내 처리`;

      default:
        return `고객님의 문의사항을 확인하였습니다.

해당 내용에 대해 담당 부서에서 검토 후 신속하게 안내해 드리겠습니다.

추가 문의사항이 있으시면 언제든지 AI-PMP 고객센터(1800-1472) 또는 고객의 소리를 통해 문의해 주시기 바랍니다.`;
    }
  }

  private generateTitle(analysis: any): string {
    const { category, petitionContent, department } = analysis;
    
    if (petitionContent && petitionContent.length > 10) {
      const title = this.extractTitleFromContent(petitionContent, category);
      if (title) {
        return title;
      }
    }
    
    // 카테고리 기반 제목 반환
    switch (category) {
      case "환불관련문의": return "환불 관련 문의";
      case "지연관련문의": return "열차 지연 관련 문의";
      case "할인관련문의": return "할인 적용 관련 문의";
      case "정기/회수승차권": return "정기권/회수권 관련 문의";
      case "결제관련문의": return "결제 관련 문의";
      case "회원제도관련문의": return "회원 관련 문의";
      case "공공할인상품": return "공공할인 관련 문의";
      case "배차간격/증차": return "운행 관련 문의";
      case "지연교통비문의": return "지연교통비 신청 문의";
      default: return "고객 문의사항";
    }
  }

  private extractTitleFromContent(content: string, category: string): string | null {
    const patterns: Record<string, Array<{pattern: RegExp, template: string}>> = {
      "환불관련문의": [
        { pattern: /환불.*?수수료/g, template: "환불 수수료 문의" },
        { pattern: /취소.*?방법/g, template: "승차권 취소 방법 문의" },
        { pattern: /환불.*?신청/g, template: "환불 신청 문의" }
      ],
      "지연관련문의": [
        { pattern: /지연.*?안내/g, template: "열차 지연 안내 요청" },
        { pattern: /연착.*?사유/g, template: "열차 연착 사유 문의" }
      ],
      "할인관련문의": [
        { pattern: /청소년.*?할인/g, template: "청소년 할인 문의" },
        { pattern: /경로.*?할인/g, template: "경로 할인 문의" },
        { pattern: /장애인.*?할인/g, template: "장애인 할인 문의" }
      ],
      "정기/회수승차권": [
        { pattern: /정기권.*?구매/g, template: "정기권 구매 문의" },
        { pattern: /회수권.*?이용/g, template: "회수권 이용 문의" }
      ],
      "결제관련문의": [
        { pattern: /결제.*?오류/g, template: "결제 오류 문의" },
        { pattern: /카드.*?결제/g, template: "카드 결제 문의" }
      ],
      "회원제도관련문의": [
        { pattern: /비밀번호.*?재설정/g, template: "비밀번호 재설정 문의" },
        { pattern: /휴면.*?해제/g, template: "휴면 해제 문의" },
        { pattern: /회원가입/g, template: "회원가입 문의" }
      ],
      "공공할인상품": [
        { pattern: /다자녀.*?할인/g, template: "다자녀 할인 문의" },
        { pattern: /임산부.*?할인/g, template: "임산부 할인 문의" }
      ],
      "배차간격/증차": [
        { pattern: /배차.*?간격/g, template: "배차 간격 문의" },
        { pattern: /증차.*?요청/g, template: "증차 요청" }
      ],
      "지연교통비문의": [
        { pattern: /지연교통비.*?신청/g, template: "지연교통비 신청 문의" },
        { pattern: /보상.*?신청/g, template: "지연 보상 신청 문의" }
      ]
    };

    const categoryPatterns = patterns[category] || [];
    for (const { pattern, template } of categoryPatterns) {
      if (pattern.test(content)) {
        return template;
      }
    }

    const keyTerms = this.extractKeyTerms(content);
    if (keyTerms.length > 0) {
      const mainTerms = keyTerms.slice(0, 2).join(' ');
      return `${mainTerms} 관련 문의`;
    }

    return null;
  }

  private extractKeyTerms(content: string): string[] {
    const importantTerms = [
      '승차권', '예약', '환불', '취소', '결제', '지연', '연착',
      '할인', '정기권', '회수권', '마일리지', '회원가입', '비밀번호',
      '휴면', '좌석', '열차', '시간표', '운행', '배차', '증차',
      '공공할인', '다자녀', '임산부', '청소년', '경로', '장애인',
      '지연교통비', '보상', 'AI-PMP', 'AI-PMP'
    ];

    const foundTerms: string[] = [];
    const lowerContent = content.toLowerCase();

    for (const term of importantTerms) {
      if (lowerContent.includes(term.toLowerCase())) {
        foundTerms.push(term);
      }
    }

    return foundTerms;
  }

  private getDefaultResponse(): string {
    return `안녕하십니까, 고객님. AI-PMP 담당자입니다.

고객님의 문의사항을 확인하였습니다.

해당 내용에 대해 담당 부서에서 검토 후 신속하게 안내해 드리겠습니다.

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 담당자 드림`;
  }

  setEmbeddingDimension(dimension: number): void {
    if (dimension > 0 && dimension !== this.embeddingDimension) {
      this.embeddingDimension = dimension;
    }
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const words = text.toLowerCase().split(/\s+/);
    const embedding = new Array(this.embeddingDimension).fill(0);
    
    words.forEach((word, index) => {
      const hash = this.simpleHash(word);
      const pos = Math.abs(hash) % this.embeddingDimension;
      embedding[pos] += 1.0 / (index + 1);
    });

    const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
    if (magnitude > 0) {
      for (let i = 0; i < embedding.length; i++) {
        embedding[i] /= magnitude;
      }
    }

    return embedding;
  }

  async analyzeSentiment(text: string): Promise<{ sentiment: string; confidence: number }> {
    const lowerText = text.toLowerCase();
    
    const negativeWords = ['불만', '문제', '개선', '요구', '항의', '불편', '어려움', '지연', '오류'];
    const positiveWords = ['감사', '만족', '좋', '잘', '훌륭', '친절'];
    
    let negativeScore = 0;
    let positiveScore = 0;
    
    negativeWords.forEach(word => {
      if (lowerText.includes(word)) negativeScore++;
    });
    
    positiveWords.forEach(word => {
      if (lowerText.includes(word)) positiveScore++;
    });
    
    let sentiment = "중립적";
    if (negativeScore > positiveScore) sentiment = "부정적";
    else if (positiveScore > negativeScore) sentiment = "긍정적";
    
    const confidence = Math.min(0.9, 0.6 + Math.abs(negativeScore - positiveScore) * 0.1);
    
    return { sentiment, confidence };
  }

  async assessUrgency(text: string): Promise<string> {
    const lowerText = text.toLowerCase();
    
    const urgentWords = ['긴급', '즉시', '빨리', '급', '위험', '지금'];
    const highWords = ['중요', '심각', '문제', '불편', '오류', '지연'];
    const lowWords = ['문의', '궁금', '참고', '확인', '안내'];
    
    let urgentCount = 0;
    let highCount = 0;
    let lowCount = 0;
    
    urgentWords.forEach(word => {
      if (lowerText.includes(word)) urgentCount++;
    });
    
    highWords.forEach(word => {
      if (lowerText.includes(word)) highCount++;
    });
    
    lowWords.forEach(word => {
      if (lowerText.includes(word)) lowCount++;
    });
    
    if (urgentCount > 0) return "긴급";
    if (highCount > lowCount) return "높음";
    if (lowCount > 0) return "낮음";
    return "보통";
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return hash;
  }
  
  getEmbeddingDimension(): number {
    return this.embeddingDimension;
  }
}

export const fallbackLLM = new FallbackLLM();
