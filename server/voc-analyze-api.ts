// VOC Processing Process 통합 API - /api/analyze 엔드포인트
// Entity Detection + Vector Search + RAG + Response Generation

import { entityDetectionService, type EntityDetectionResult } from "./entity-detection";
import { fewShotService, type FewShotContext } from "./few-shot-service";
import { tragContextService, type TragContext } from "./trag-context";
import { confidenceScoring, type ConfidenceScore, type ResponseQuality } from "./confidence-scoring";
import { milvusVectorStore } from "./milvus-vector-store";
import { LocalLLM } from "./local-llm";
import { generatePetitionResponse } from "./gemini";

export interface VocAnalysisRequest {
  query: string;
  department?: string;
  userId?: string;
  requestId?: string;
}

export interface VocAnalysisResponse {
  // 입력 정보
  original_query: string;
  detected_department: string;
  collaborative_departments: string[];
  
  // 분석 결과
  entity_detection: EntityDetectionResult;
  vector_search_results: any[];
  few_shot_context: FewShotContext;
  trag_context: TragContext;
  
  // 신뢰도 점수
  confidence_score: ConfidenceScore;
  
  // 생성된 응답
  generated_response: string;
  response_quality: ResponseQuality;
  
  // 메타데이터
  processing_time_ms: number;
  model_used: string;
  review_status: 'auto_approved' | 'review_recommended' | 'review_required';
}

export class VocAnalyzeService {
  private localLLM: LocalLLM;
  private initialized = false;

  constructor() {
    this.localLLM = new LocalLLM();
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      // VOC Analysis Service 초기화
      
      // 모든 서비스 초기화
      await Promise.all([
        this.localLLM.initialize(),
        entityDetectionService.initialize(),
        fewShotService.initialize(),
        tragContextService.initialize(),
        confidenceScoring.initialize()
      ]);
      
      this.initialized = true;
      // VOC Analysis Service 초기화 완료
    } catch (error) {
      console.error('[voc-analyze] Failed to initialize:', error);
      this.initialized = false;
      throw error;
    }
  }

  async analyzeVocQuery(request: VocAnalysisRequest): Promise<VocAnalysisResponse> {
    const startTime = Date.now();
    
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      // VOC 분석 요청 처리 중

      // 1. Entity Detection
      // Step 1: Entity Detection
      const entityResult = await entityDetectionService.detectEntities(request.query);
      
      // 2. Department Classification (T-RAG 기반)
      // Step 2: Department Classification
      const primaryDepartment = request.department || 
        (entityResult.department_hints.length > 0 ? entityResult.department_hints[0] : '영업기획처');
      
      // 3. Vector Search
      // Step 3: Vector Search
      const vectorResults = await this.performVectorSearch(request.query, primaryDepartment);
      
      // 4. T-RAG Context Generation
      // Step 4: T-RAG Context Generation
      const tragContext = await tragContextService.generateTragContext(
        request.query,
        entityResult.entities,
        vectorResults
      );
      
      // 5. Few-Shot Context Generation
      // Step 5: Few-Shot Context Generation
      const fewShotContext = await fewShotService.generateFewShotContext(
        request.query,
        primaryDepartment,
        entityResult.policy_context
      );
      
      // 6. Confidence Scoring
      // Step 6: Confidence Scoring
      const confidenceScore = await confidenceScoring.calculateHybridConfidence(
        this.calculateAverageVectorSimilarity(vectorResults),
        entityResult,
        fewShotContext,
        tragContext
      );
      
      // 7. Response Generation
      // Step 7: Response Generation
      const generatedResponse = await this.generateResponse(
        request.query,
        primaryDepartment,
        fewShotContext,
        tragContext,
        confidenceScore
      );
      
      // 8. Response Quality Evaluation
      // Step 8: Response Quality Evaluation
      const responseQuality = await confidenceScoring.evaluateResponseQuality(
        request.query,
        generatedResponse,
        confidenceScore,
        fewShotContext
      );
      
      // 9. Review Status Determination
      const reviewStatus = this.determineReviewStatus(confidenceScore, responseQuality);
      
      const processingTime = Date.now() - startTime;
      
      console.log(`[voc-analyze] ✓ Analysis completed in ${processingTime}ms`);
      console.log(`[voc-analyze] Confidence: ${(confidenceScore.hybrid_confidence * 100).toFixed(1)}% (${confidenceScore.confidence_level})`);
      console.log(`[voc-analyze] Review Status: ${reviewStatus}`);

      return {
        original_query: request.query,
        detected_department: primaryDepartment,
        collaborative_departments: tragContext.recommended_departments.filter(d => d !== primaryDepartment),
        
        entity_detection: entityResult,
        vector_search_results: vectorResults,
        few_shot_context: fewShotContext,
        trag_context: tragContext,
        
        confidence_score: confidenceScore,
        
        generated_response: generatedResponse,
        response_quality: responseQuality,
        
        processing_time_ms: processingTime,
        model_used: 'hybrid-voc-process',
        review_status: reviewStatus
      };
      
    } catch (error) {
      console.error('[voc-analyze] Error during analysis:', error);
      
      // 폴백 응답
      return this.generateFallbackResponse(request, Date.now() - startTime);
    }
  }

  private async performVectorSearch(query: string, department: string): Promise<any[]> {
    try {
      // Milvus 벡터 검색 수행 - 올바른 함수명 사용
      const results = await milvusVectorStore.searchSimilar(query, 5);
      return results || [];
    } catch (error) {
      console.error('[voc-analyze] Vector search failed:', error);
      return [];
    }
  }

  private calculateAverageVectorSimilarity(vectorResults: any[]): number {
    if (vectorResults.length === 0) return 0;
    
    const totalSimilarity = vectorResults.reduce((sum, result) => {
      return sum + (result.similarity || 0);
    }, 0);
    
    return totalSimilarity / vectorResults.length;
  }

  private async generateResponse(
    query: string,
    department: string,
    fewShotContext: FewShotContext,
    tragContext: TragContext,
    confidenceScore: ConfidenceScore
  ): Promise<string> {
    try {
      // Few-Shot 프롬프트 생성
      const fewShotPrompt = fewShotService.generateFewShotPrompt(
        query,
        fewShotContext,
        department
      );
      
      // T-RAG 컨텍스트 추가
      const tragContextText = tragContextService.formatContextForPrompt(tragContext);
      
      // 완전한 프롬프트 구성
      const fullPrompt = `${tragContextText}\n\n${fewShotPrompt}`;
      
      console.log(`[voc-analyze] Generating response with confidence: ${confidenceScore.confidence_level}`);
      
      // 신뢰도에 따라 생성 방법 선택
      // 모든 경로가 오프라인 LLM(localLLM / V3 파이프라인)을 사용합니다.
      if (confidenceScore.confidence_level === 'high' && fewShotContext.strategy === 'single_case') {
        // 고신뢰도: 로컬 LLM 직접 호출 (단문 응답, 빠른 경로)
        return await this.localLLM.generateText(fullPrompt, 150);
      } else if (confidenceScore.confidence_level === 'medium') {
        // 중간 신뢰도: V3 파이프라인(vLLM → Ollama → GPT-2 폴백) 전체 실행
        const result = await generatePetitionResponse(query, department, 'formal');
        return result.response;
      } else {
        // 낮은 신뢰도: 템플릿 기반 응답
        return this.generateTemplateResponse(query, department, tragContext);
      }
      
    } catch (error) {
      console.error('[voc-analyze] Response generation failed:', error);
      return this.generateTemplateResponse(query, department, tragContext);
    }
  }

  private generateTemplateResponse(query: string, department: string, tragContext: TragContext): string {
    const templates = {
      '영업기획처': '문의를 주셔서 감사합니다. 관련 정책 및 운영 사항을 검토하여 답변드리겠습니다.',
      '영업운영처': '영업 운영 관련 문의를 주셔서 감사합니다. 관련 사안을 검토하여 답변드리겠습니다.',
      '디지털혁신처': 'AI-PMP 앱/홈페이지 관련 문의를 주셔서 감사합니다. 관련 사안을 검토하여 답변드리겠습니다.',
      '차량기술처': '차량 시설 관련 문의를 주셔서 감사합니다. 관련 사안을 검토하여 답변드리겠습니다.'
    };

    const baseTemplate = templates[department as keyof typeof templates] || templates['영업기획처'];
    
    return `${baseTemplate} 구체적인 문의사항이 있으시면 언제든지 연락주시기 바랍니다.`;
  }

  private determineReviewStatus(
    confidenceScore: ConfidenceScore,
    responseQuality: ResponseQuality
  ): 'auto_approved' | 'review_recommended' | 'review_required' {
    // 높은 신뢰도 + 높은 품질 = 자동 승인
    if (confidenceScore.confidence_level === 'high' && responseQuality.overall_quality >= 0.8) {
      return 'auto_approved';
    }
    
    // 중간 신뢰도 = 검토 권장
    if (confidenceScore.confidence_level === 'medium') {
      return 'review_recommended';
    }
    
    // 낮은 신뢰도 또는 낮은 품질 = 검토 필수
    return 'review_required';
  }

  private generateFallbackResponse(request: VocAnalysisRequest, processingTime: number): VocAnalysisResponse {
    return {
      original_query: request.query,
      detected_department: '영업기획처',
      collaborative_departments: [],
      
      entity_detection: {
        entities: [],
        confidence: 0.3,
        department_hints: ['영업기획처'],
        policy_context: []
      },
      vector_search_results: [],
      few_shot_context: {
        examples: [],
        strategy: 'no_answer',
        confidence: 0.3
      },
      trag_context: {
        tree_context: {
          primary_department: '영업기획처',
          related_departments: [],
          hierarchy_path: ['AI-PMP', '영업기획처'],
          policy_domain: 'general',
          authority_level: 'low'
        },
        vector_context: {
          similar_cases: [],
          average_similarity: 0,
          case_diversity: 0
        },
        combined_confidence: 0.3,
        recommended_departments: ['영업기획처']
      },
      
      confidence_score: {
        vector_confidence: 0.3,
        entity_confidence: 0.3,
        hybrid_confidence: 0.3,
        confidence_level: 'low',
        review_required: true,
        explanation: 'Error occurred during analysis - manual review required'
      },
      
      generated_response: '죄송합니다. 시스템 오류로 인해 정확한 답변을 드리기 어렵습니다. 관련 부서에 직접 문의해 주시기 바랍니다.',
      response_quality: {
        accuracy_score: 0.3,
        completeness_score: 0.3,
        relevance_score: 0.3,
        overall_quality: 0.3
      },
      
      processing_time_ms: processingTime,
      model_used: 'fallback',
      review_status: 'review_required'
    };
  }
}

// 싱글톤 인스턴스
export const vocAnalyzeService = new VocAnalyzeService();