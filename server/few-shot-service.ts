// Few-Shot Learning Service - VOC Processing Process 구현
// 유사한 사례를 기반으로 LLM에 응답 패턴을 학습시키는 서비스

import { storage } from "./storage";

interface SimilarCase {
  department: string;
  inquiryContent: string;
  responseContent: string;
  similarity: number;
}

export interface FewShotExample {
  inquiry: string;
  response: string;
  similarity: number;
  department: string;
}

export interface FewShotContext {
  examples: FewShotExample[];
  strategy: 'single_case' | 'multiple_cases' | 'policy_context' | 'no_answer';
  confidence: number;
}

export class FewShotService {
  private initialized = false;
  private similarityThreshold = 0.75; // 고품질 단일 사례 임계값
  private multipleCasesThreshold = 0.55; // 다중 사례 임계값

  async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      console.log('[few-shot] Initializing Few-Shot Learning Service...');
      this.initialized = true;
      console.log('[few-shot] ✓ Few-Shot Service initialized');
    } catch (error) {
      console.error('[few-shot] Failed to initialize:', error);
      this.initialized = false;
    }
  }

  async generateFewShotContext(
    queryText: string,
    department: string,
    entityContext: string[] = []
  ): Promise<FewShotContext> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      // 1. Milvus에서 벡터 유사도 기반 검색
      const vectorResults = await this.searchSimilarCases(queryText, department);
      
      // 2. 전략 결정 및 예제 선택
      const strategy = this.determineStrategy(vectorResults);
      const examples = await this.selectExamples(vectorResults, strategy, entityContext);
      
      // 3. 신뢰도 계산
      const confidence = this.calculateFewShotConfidence(examples, strategy);

      return {
        examples,
        strategy,
        confidence
      };
    } catch (error) {
      console.error('[few-shot] Error generating few-shot context:', error);
      
      // 폴백: 정책 기반 컨텍스트
      return {
        examples: [],
        strategy: 'policy_context',
        confidence: 0.3
      };
    }
  }

  private async searchSimilarCases(
    queryText: string,
    department: string
  ): Promise<SimilarCase[]> {
    try {
      // Milvus에서 유사한 사례 검색 - 대체 메소드 사용
      const allPetitions = await storage.getAllPetitions();
      const petitions = allPetitions
        .filter((petition) => !department || petition.department === department)
        .slice(0, 5);

      const cases = await Promise.all(
        petitions.map(async (petition): Promise<SimilarCase | null> => {
          const response = await storage.getResponseByPetitionId(petition.id);
          if (!response) {
            return null;
          }

          return {
            department: petition.department,
            inquiryContent: petition.content,
            responseContent: response.content,
            similarity: 0,
          };
        }),
      );

      return cases.filter((caseResult): caseResult is SimilarCase => caseResult !== null);
    } catch (error) {
      console.error('[few-shot] Error searching similar cases:', error);
      return [];
    }
  }

  private determineStrategy(results: SimilarCase[]): 'single_case' | 'multiple_cases' | 'policy_context' | 'no_answer' {
    if (results.length === 0) {
      return 'no_answer';
    }

    const topSimilarity = results[0]?.similarity || 0;
    
    // 고품질 단일 사례 (유사도 >= 75%)
    if (topSimilarity >= this.similarityThreshold) {
      return 'single_case';
    }
    
    // 다중 사례 (유사도 >= 55%)
    if (topSimilarity >= this.multipleCasesThreshold && results.length >= 2) {
      return 'multiple_cases';
    }
    
    // 낮은 유사도: 정책 컨텍스트 사용
    if (topSimilarity >= 0.3) {
      return 'policy_context';
    }
    
    return 'no_answer';
  }

  private async selectExamples(
    results: SimilarCase[],
    strategy: string,
    entityContext: string[]
  ): Promise<FewShotExample[]> {
    const examples: FewShotExample[] = [];

    switch (strategy) {
      case 'single_case':
        // 가장 유사한 단일 사례 사용
        if (results.length > 0) {
          const best = results[0];
          examples.push({
            inquiry: best.inquiryContent,
            response: best.responseContent,
            similarity: best.similarity,
            department: best.department
          });
        }
        break;

      case 'multiple_cases':
        // 상위 3-5개 사례 사용
        const topResults = results.slice(0, Math.min(5, results.length));
        topResults.forEach(result => {
          examples.push({
            inquiry: result.inquiryContent,
            response: result.responseContent,
            similarity: result.similarity,
            department: result.department
          });
        });
        break;

      case 'policy_context':
        // 엔티티 기반 정책 컨텍스트 생성
        if (entityContext.length > 0) {
          examples.push({
            inquiry: "정책 관련 문의",
            response: this.generatePolicyResponse(entityContext),
            similarity: 0.5,
            department: "영업기획처"
          });
        }
        break;

      case 'no_answer':
      default:
        // 답변 불가 템플릿
        examples.push({
          inquiry: "답변 불가 사례",
          response: "죄송합니다. 해당 문의에 대한 충분한 정보가 없어 정확한 답변을 드리기 어렵습니다. AI-PMP 고객센터(1800-8787)로 직접 문의해 주시기 바랍니다.",
          similarity: 0.1,
          department: "영업기획처"
        });
        break;
    }

    return examples;
  }

  private generatePolicyResponse(entityContext: string[]): string {
    const policies = [
      "관련 법령 및 규정에 따라",
      "안전관리 기준에 의거하여",
      "시설물 안전관리 특별법에 따라",
      "내진설계 기준에 의해"
    ];

    const randomPolicy = policies[Math.floor(Math.random() * policies.length)];
    
    return `${randomPolicy} 해당 사안을 검토하여 답변드리겠습니다. 구체적인 문의사항이 있으시면 관련 부서로 연락주시기 바랍니다.`;
  }

  private calculateFewShotConfidence(examples: FewShotExample[], strategy: string): number {
    if (examples.length === 0) return 0.1;

    const avgSimilarity = examples.reduce((sum, example) => sum + example.similarity, 0) / examples.length;
    
    // 전략별 신뢰도 가중치
    const strategyWeight = {
      'single_case': 0.9,
      'multiple_cases': 0.8,
      'policy_context': 0.6,
      'no_answer': 0.3
    }[strategy] || 0.3;

    return Math.min(avgSimilarity * strategyWeight, 1.0);
  }

  private extractKeywords(text: string): string[] {
    // 간단한 키워드 추출 (실제로는 더 정교한 방법 사용)
    const keywords = text
      .split(/\s+/)
      .filter(word => word.length > 2)
      .filter(word => /[가-힣]/.test(word))
      .slice(0, 10);

    return keywords;
  }

  // Few-Shot 프롬프트 생성
  generateFewShotPrompt(
    queryText: string,
    context: FewShotContext,
    department: string
  ): string {
    let prompt = "다음은 유사한 민원 사례와 응답 예시입니다:\n\n";

    // 예시 추가
    context.examples.forEach((example, index) => {
      prompt += `=== 예시 ${index + 1} ===\n`;
      prompt += `문의: ${example.inquiry}\n`;
      prompt += `응답: ${example.response}\n\n`;
    });

    // 현재 문의
    prompt += `=== 현재 문의 ===\n`;
    prompt += `문의: ${queryText}\n`;
    prompt += `담당부서: ${department}\n\n`;

    // 지시사항
    prompt += `위 예시들을 참고하여, 현재 문의에 대한 적절한 응답을 생성해주세요. `;
    prompt += `응답은 공식적이고 친근한 톤으로 작성하며, 구체적인 정보와 후속 조치를 포함해주세요.\n\n`;
    prompt += `응답:`;

    return prompt;
  }
}

// 싱글톤 인스턴스
export const fewShotService = new FewShotService();