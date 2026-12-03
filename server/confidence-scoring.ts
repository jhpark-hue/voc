// Confidence Scoring System - VOC Processing Process 구현
// Vector + Entity 하이브리드 신뢰도 계산

import { type EntityDetectionResult } from "./entity-detection";
import { type FewShotContext } from "./few-shot-service";
import { type TragContext } from "./trag-context";

export interface ConfidenceScore {
  vector_confidence: number;
  entity_confidence: number;
  hybrid_confidence: number;
  confidence_level: 'high' | 'medium' | 'low';
  review_required: boolean;
  explanation: string;
}

export interface ResponseQuality {
  accuracy_score: number;
  completeness_score: number;
  relevance_score: number;
  overall_quality: number;
}

export class ConfidenceScoring {
  private initialized = false;
  
  // VOC Process 기준 임계값
  private readonly HIGH_THRESHOLD = 0.8;   // 80% 이상: 최소 검토 필요
  private readonly MEDIUM_THRESHOLD = 0.6; // 60-79%: 에이전트 검토 권장
  // 60% 미만: 에이전트 검토 필수

  async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      console.log('[confidence-scoring] Initializing Confidence Scoring System...');
      this.initialized = true;
      console.log('[confidence-scoring] ✓ Confidence Scoring System initialized');
    } catch (error) {
      console.error('[confidence-scoring] Failed to initialize:', error);
      this.initialized = false;
    }
  }

  async calculateHybridConfidence(
    vectorSimilarity: number,
    entityResult: EntityDetectionResult,
    fewShotContext: FewShotContext,
    tragContext: TragContext
  ): Promise<ConfidenceScore> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      // 1. 벡터 신뢰도 계산
      const vectorConfidence = this.calculateVectorConfidence(vectorSimilarity, fewShotContext);
      
      // 2. 엔티티 신뢰도 계산
      const entityConfidence = this.calculateEntityConfidence(entityResult);
      
      // 3. 하이브리드 신뢰도 계산 (VOC Process 알고리즘)
      const hybridConfidence = this.calculateHybridScore(
        vectorConfidence,
        entityConfidence,
        tragContext
      );
      
      // 4. 신뢰도 레벨 및 검토 필요성 결정
      const confidenceLevel = this.determineConfidenceLevel(hybridConfidence);
      const reviewRequired = this.isReviewRequired(hybridConfidence, confidenceLevel);
      
      // 5. 설명 생성
      const explanation = this.generateExplanation(
        vectorConfidence,
        entityConfidence,
        hybridConfidence,
        confidenceLevel
      );

      return {
        vector_confidence: vectorConfidence,
        entity_confidence: entityConfidence,
        hybrid_confidence: hybridConfidence,
        confidence_level: confidenceLevel,
        review_required: reviewRequired,
        explanation
      };
    } catch (error) {
      console.error('[confidence-scoring] Error calculating confidence:', error);
      
      // 폴백: 낮은 신뢰도
      return {
        vector_confidence: 0.3,
        entity_confidence: 0.3,
        hybrid_confidence: 0.3,
        confidence_level: 'low',
        review_required: true,
        explanation: 'Error occurred during confidence calculation - manual review required'
      };
    }
  }

  private calculateVectorConfidence(
    vectorSimilarity: number,
    fewShotContext: FewShotContext
  ): number {
    // 기본 벡터 유사도
    let confidence = vectorSimilarity;
    
    // Few-Shot 컨텍스트 품질 보정
    const fewShotBonus = this.calculateFewShotBonus(fewShotContext);
    confidence += fewShotBonus;
    
    // 정규화
    return Math.min(Math.max(confidence, 0), 1);
  }

  private calculateFewShotBonus(fewShotContext: FewShotContext): number {
    let bonus = 0;
    
    // 전략별 보너스
    const strategyBonus = {
      'single_case': 0.15,    // 고품질 단일 사례
      'multiple_cases': 0.10, // 다중 사례
      'policy_context': 0.05, // 정책 컨텍스트
      'no_answer': -0.05      // 답변 불가
    }[fewShotContext.strategy] || 0;
    
    bonus += strategyBonus;
    
    // 예시 수 보너스
    const exampleCount = fewShotContext.examples.length;
    if (exampleCount >= 3) {
      bonus += 0.05;
    } else if (exampleCount >= 1) {
      bonus += 0.02;
    }
    
    return bonus;
  }

  private calculateEntityConfidence(entityResult: EntityDetectionResult): number {
    // 기본 엔티티 탐지 신뢰도
    let confidence = entityResult.confidence;
    
    // 부서 힌트 품질 보정
    const departmentBonus = this.calculateDepartmentBonus(entityResult.department_hints);
    confidence += departmentBonus;
    
    // 정책 컨텍스트 보정
    const policyBonus = this.calculatePolicyBonus(entityResult.policy_context);
    confidence += policyBonus;
    
    // 엔티티 수 및 다양성 보정
    const entityBonus = this.calculateEntityBonus(entityResult.entities);
    confidence += entityBonus;
    
    // 정규화
    return Math.min(Math.max(confidence, 0), 1);
  }

  private calculateDepartmentBonus(departmentHints: string[]): number {
    if (departmentHints.length === 0) return -0.1;
    if (departmentHints.length === 1) return 0.05;
    if (departmentHints.length <= 3) return 0.1;
    return 0.05; // 너무 많으면 오히려 불확실
  }

  private calculatePolicyBonus(policyContext: string[]): number {
    return Math.min(policyContext.length * 0.02, 0.1);
  }

  private calculateEntityBonus(entities: any[]): number {
    if (entities.length === 0) return -0.1;
    
    // 엔티티 수 보너스
    const countBonus = Math.min(entities.length * 0.01, 0.05);
    
    // 엔티티 다양성 보너스 (서로 다른 라벨 수)
    const uniqueLabels = new Set(entities.map(e => e.label)).size;
    const diversityBonus = Math.min(uniqueLabels * 0.02, 0.1);
    
    return countBonus + diversityBonus;
  }

  private calculateHybridScore(
    vectorConfidence: number,
    entityConfidence: number,
    tragContext: TragContext
  ): number {
    // VOC Process 하이브리드 알고리즘
    let hybridScore: number;
    
    if (entityConfidence >= 0.8) {
      // Entity confidence >= 80%: Use entity confidence
      hybridScore = entityConfidence;
    } else {
      // Otherwise: use max(vector_confidence, entity_confidence)
      hybridScore = Math.max(vectorConfidence, entityConfidence);
    }
    
    // T-RAG 컨텍스트 보정
    const tragBonus = this.calculateTragBonus(tragContext);
    hybridScore += tragBonus;
    
    // 최종 정규화
    return Math.min(Math.max(hybridScore, 0), 1);
  }

  private calculateTragBonus(tragContext: TragContext): number {
    // T-RAG 결합 신뢰도 기반 보너스
    const tragBonus = (tragContext.combined_confidence - 0.5) * 0.1;
    
    // 부서 추천 품질 보너스
    const deptBonus = Math.min(tragContext.recommended_departments.length * 0.01, 0.05);
    
    return tragBonus + deptBonus;
  }

  private determineConfidenceLevel(hybridConfidence: number): 'high' | 'medium' | 'low' {
    if (hybridConfidence >= this.HIGH_THRESHOLD) {
      return 'high';
    } else if (hybridConfidence >= this.MEDIUM_THRESHOLD) {
      return 'medium';
    } else {
      return 'low';
    }
  }

  private isReviewRequired(hybridConfidence: number, level: string): boolean {
    // VOC Process 기준
    switch (level) {
      case 'high':
        return false; // 최소 검토 필요 (자동 승인 가능)
      case 'medium':
        return true;  // 에이전트 검토 권장
      case 'low':
        return true;  // 에이전트 검토 필수
      default:
        return true;
    }
  }

  private generateExplanation(
    vectorConf: number,
    entityConf: number,
    hybridConf: number,
    level: string
  ): string {
    const vectorPercent = (vectorConf * 100).toFixed(1);
    const entityPercent = (entityConf * 100).toFixed(1);
    const hybridPercent = (hybridConf * 100).toFixed(1);
    
    let explanation = `벡터 유사도: ${vectorPercent}%, 엔티티 신뢰도: ${entityPercent}%, `;
    explanation += `최종 하이브리드 신뢰도: ${hybridPercent}% (${level.toUpperCase()})`;
    
    // 레벨별 안내사항 추가
    switch (level) {
      case 'high':
        explanation += ' - 높은 신뢰도로 자동 응답 가능';
        break;
      case 'medium':
        explanation += ' - 중간 신뢰도로 검토 후 승인 권장';
        break;
      case 'low':
        explanation += ' - 낮은 신뢰도로 반드시 수동 검토 필요';
        break;
    }
    
    return explanation;
  }

  // 응답 품질 평가
  async evaluateResponseQuality(
    originalQuery: string,
    generatedResponse: string,
    confidenceScore: ConfidenceScore,
    fewShotContext: FewShotContext
  ): Promise<ResponseQuality> {
    try {
      // 1. 정확성 점수 (키워드 매칭 기반)
      const accuracyScore = this.calculateAccuracyScore(originalQuery, generatedResponse);
      
      // 2. 완성도 점수 (응답 길이 및 구조)
      const completenessScore = this.calculateCompletenessScore(generatedResponse);
      
      // 3. 관련성 점수 (Few-Shot 예시와의 일관성)
      const relevanceScore = this.calculateRelevanceScore(generatedResponse, fewShotContext);
      
      // 4. 전체 품질 점수
      const overallQuality = (accuracyScore * 0.4 + completenessScore * 0.3 + relevanceScore * 0.3);

      return {
        accuracy_score: accuracyScore,
        completeness_score: completenessScore,
        relevance_score: relevanceScore,
        overall_quality: overallQuality
      };
    } catch (error) {
      console.error('[confidence-scoring] Error evaluating response quality:', error);
      return {
        accuracy_score: 0.5,
        completeness_score: 0.5,
        relevance_score: 0.5,
        overall_quality: 0.5
      };
    }
  }

  private calculateAccuracyScore(query: string, response: string): number {
    // 간단한 키워드 매칭 기반 정확성 계산
    const queryKeywords = this.extractKeywords(query);
    const responseKeywords = this.extractKeywords(response);
    
    const matchCount = queryKeywords.filter(keyword => 
      responseKeywords.includes(keyword)
    ).length;
    
    return queryKeywords.length > 0 ? matchCount / queryKeywords.length : 0.5;
  }

  private calculateCompletenessScore(response: string): number {
    let score = 0.5; // 기본 점수
    
    // 응답 길이 체크
    if (response.length < 50) score -= 0.3;
    else if (response.length > 100) score += 0.2;
    
    // 구조적 요소 체크
    if (response.includes('안녕하') || response.includes('감사')) score += 0.1; // 인사
    if (response.includes('문의') || response.includes('요청')) score += 0.1; // 문의 인지
    if (response.includes('연락') || response.includes('문의')) score += 0.1; // 후속 조치
    
    return Math.min(score, 1.0);
  }

  private calculateRelevanceScore(response: string, fewShotContext: FewShotContext): number {
    if (fewShotContext.examples.length === 0) return 0.5;
    
    // Few-Shot 예시들과의 유사성 계산
    const responseKeywords = this.extractKeywords(response);
    let totalSimilarity = 0;
    
    fewShotContext.examples.forEach(example => {
      const exampleKeywords = this.extractKeywords(example.response);
      const similarity = this.calculateKeywordSimilarity(responseKeywords, exampleKeywords);
      totalSimilarity += similarity;
    });
    
    return totalSimilarity / fewShotContext.examples.length;
  }

  private extractKeywords(text: string): string[] {
    return text
      .toLowerCase()
      .split(/\s+/)
      .filter(word => word.length > 2)
      .filter(word => /[가-힣]/.test(word))
      .slice(0, 20); // 상위 20개만
  }

  private calculateKeywordSimilarity(keywords1: string[], keywords2: string[]): number {
    const set1 = new Set(keywords1);
    const set2 = new Set(keywords2);
    const intersection = new Set([...set1].filter(x => set2.has(x)));
    const union = new Set([...set1, ...set2]);
    
    return union.size > 0 ? intersection.size / union.size : 0;
  }
}

// 싱글톤 인스턴스
export const confidenceScoring = new ConfidenceScoring();