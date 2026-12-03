// T-RAG (Tree + RAG) Context Generation Service
// 조직 구조 트리와 벡터 검색을 결합한 컨텍스트 생성

export interface TragContext {
  tree_context: OrganizationalContext;
  vector_context: VectorSearchContext;
  combined_confidence: number;
  recommended_departments: string[];
}

export interface OrganizationalContext {
  primary_department: string;
  related_departments: string[];
  hierarchy_path: string[];
  policy_domain: string;
  authority_level: 'high' | 'medium' | 'low';
}

export interface VectorSearchContext {
  similar_cases: Array<{
    content: string;
    department: string;
    resolution: string;
    similarity: number;
  }>;
  average_similarity: number;
  case_diversity: number;
}

// AI-PMP (AI-PMP) 조직 구조 트리 (2025년 업무분장 기준)
const ORGANIZATION_TREE = {
  'AI-PMP': {
    // ===== 본사 직속 =====
    '감사실': {
      domains: ['감사', '청렴', '부패', '갑질', '채용비리', '신고', '제보', '징계', '조사', '면책'],
      authority: 'high',
      related: [],
      policies: ['감사규정', '청렴계획', '적극행정면책제도']
    },
    '고객홍보처': {
      domains: ['홍보', '언론', '보도자료', '광고', 'VOC', '민원', '고객센터', '상담', '챗봇',
                '지연배상', '배상', '보상', '사과', '안내방송', '공연', 'PCSI', '서비스평가'],
      authority: 'high',
      related: ['영업운영처', '승무처'],
      policies: ['지연배상규정', '고객민원처리지침', '고객서비스헌장', 'VOC관리지침']
    },
    
    // ===== 전략기획본부 =====
    '전략기획처': {
      domains: ['경영전략', '비전', '중장기', '사업계획', '조직', '이사회', '주주총회', '법률', '소송',
                '연구개발', 'R&D', '특허', '신설노선', 'GTX'],
      authority: 'high',
      related: ['혁신상생처', '재무계약처'],
      policies: ['경영전략지침', '연구개발운영규정', '사규관리규정']
    },
    '혁신상생처': {
      domains: ['ESG', '혁신', '친환경', '사회공헌', '동반성장', '윤리경영', '인권경영', '경영평가', '내부통제'],
      authority: 'high',
      related: ['전략기획처'],
      policies: ['ESG경영지침', '동반성장지침', '윤리경영규정', '인권경영지침']
    },
    '재무계약처': {
      domains: ['재무', '예산', '결산', '회계', '세금', '계약', '입찰', '투자', '자금', '원가'],
      authority: 'high',
      related: ['전략기획처'],
      policies: ['예산운영규정', '계약관리규정', '회계처리지침']
    },
    
    // ===== 경영인재실 =====
    '인재경영처': {
      domains: ['채용', '인사', '근무', '휴가', '승진', '징계', '포상', '급여', '노사', '복지', '총무'],
      authority: 'high',
      related: ['디지털혁신처'],
      policies: ['인사규정', '취업규칙', '복무규정', '복리후생규정']
    },
    '디지털혁신처': {
      domains: ['앱', '어플', '홈페이지', '로그인', '회원가입', '비밀번호', '휴면', '오류', '시스템',
                '정보화', 'IT', 'ERP', '전자결재', '클라우드', 'MaaS', '데이터', '예발매시스템',
                '회수권', '차감', '열차모양', '쿠폰등록', '할인권등록', '통합정보시스템'],
      authority: 'high',
      related: ['영업기획처', '분당IDC', '정보보안센터'],
      policies: ['디지털서비스운영지침', '개인정보처리방침', '정보화사업관리지침', '데이터관리지침']
    },
    '정보보안센터': {
      domains: ['보안', '개인정보', '해킹', '유출', '정보보호', '사이버', '취약점', '암호', '인증'],
      authority: 'high',
      related: ['디지털혁신처', '분당IDC'],
      policies: ['정보보안정책', '개인정보보호지침', '정보보호관리체계']
    },
    
    // ===== 영업본부 =====
    '영업기획처': {
      domains: ['환불', '취소', '변경', '할인', '청소년', '경로', '장애인', '요금', '운임',
                '정기권', '회수권', '마일리지', '쿠폰', '이벤트', '프로모션', '영업약관',
                '상품개발', '수익관리', '좌석운영', 'GTX-A', '수송계획', '휴먼복귀', '할인재승인'],
      authority: 'high',
      related: ['영업운영처', '디지털혁신처', '고객홍보처'],
      policies: ['여객운송약관', '할인정책', '환불규정', '수익관리지침']
    },
    '영업운영처': {
      domains: ['특실', '서비스', '물', '간식', '담요', '좌석안내', '승무원', '칭찬', '응대', '객실장',
                '역무', '청소', '방역', '특실물품', '수어', '임대매장', '광고', '주차장', 'WiFi', 'AED'],
      authority: 'high',
      related: ['영업기획처', '승무처', '수서관리역'],
      policies: ['고객서비스지침', '특실서비스규정', '역무운영규정', '부대사업운영지침']
    },
    '승무처': {
      domains: ['승무원', '지연', '운행', '안내', '배차', '시간표', '증편', '막차', '첫차',
                '기장', '운전', '선로배분', '차량운행', '정시율', '운전면허', 'LCP', '로컬관제'],
      authority: 'high',
      related: ['수서승무센터', '부산승무센터', '광주승무센터', '운영상황센터'],
      policies: ['운행관리규정', '승무원서비스지침', '열차운행계획지침']
    },
    
    // ===== 안전본부 =====
    '안전경영처': {
      domains: ['안전', '철도안전', '사고', '준사고', '위험', '점검', '휴먼에러', '온실가스', '에너지', '환경'],
      authority: 'high',
      related: ['산업재난안전처', '차량기술처'],
      policies: ['철도안전관리체계', '안전관리규정', '환경관리지침']
    },
    '산업재난안전처': {
      domains: ['중대재해', '산업안전', '재난', '비상대응', '소방', '감염병', '건강검진', '위기관리', '대테러'],
      authority: 'high',
      related: ['안전경영처', '운영상황센터'],
      policies: ['중대재해예방지침', '비상대응계획', '재난관리규정', '산업안전보건규정']
    },
    
    // ===== 기술혁신실 =====
    '차량기술처': {
      domains: ['차량', '객차', '의자', '좌석', '고장', '소음', '진동', '바퀴', '에어컨', '냉방', '난방',
                '정비', '유지보수', '차륜', '삭정', '신조차량', '차량기지', '등받이', '리클라이닝', '전동기'],
      authority: 'high',
      related: ['시설기술처', '안전경영처'],
      policies: ['차량정비지침', '객실관리규정', '차량유지보수계획', '신조차량도입지침']
    },
    '시설기술처': {
      domains: ['역사', '시설', '냉방', '난방', '에어컨', '청소', '청결', '와이파이', '편의시설',
                '엘리베이터', '에스컬레이터', '승강기', '소방시설', '궤도', '전차선', '신호', '조경', '지진감시'],
      authority: 'high',
      related: ['차량기술처', '수서관리역', '동탄역', '평택지제역'],
      policies: ['시설관리규정', '역사운영지침', '시설물안전점검지침']
    },
    
    // ===== 부속기관 =====
    '운영상황센터': {
      domains: ['운행상황', '실시간', '모니터링', '관제', '사고대응', '이례상황', '비상대응', '대체수송'],
      authority: 'high',
      related: ['승무처', '산업재난안전처'],
      policies: ['운영상황관리규정', '비상대응지침']
    },
    '인재개발원': {
      domains: ['교육', '훈련', '연수', '강사', '역량개발', '위탁교육'],
      authority: 'medium',
      related: ['인재경영처', '운전교육센터'],
      policies: ['교육훈련규정', '인적자원개발지침']
    },
    '운전교육센터': {
      domains: ['운전면허', '갱신교육', '안전교육', '기장교육', '양성교육'],
      authority: 'medium',
      related: ['승무처', '인재개발원'],
      policies: ['운전면허관리규정', '철도안전교육지침']
    },
    
    // ===== 현업기관 - 승무센터 =====
    '수서승무센터': {
      domains: ['수서역', '승무원', '탑승', '안내', '발권', '부가운임', '검표'],
      authority: 'medium',
      related: ['승무처', '수서관리역'],
      policies: ['승무서비스지침']
    },
    '부산승무센터': {
      domains: ['부산역', '승무원', '탑승', '안내'],
      authority: 'medium',
      related: ['승무처'],
      policies: ['승무서비스지침']
    },
    '광주승무센터': {
      domains: ['광주송정역', '승무원', '탑승', '안내'],
      authority: 'medium',
      related: ['승무처'],
      policies: ['승무서비스지침']
    },
    
    // ===== 현업기관 - 관리역/역 =====
    '수서관리역': {
      domains: ['수서역', '역사', '시설', '대합실', '화장실', '엘리베이터', '노숙자', '택시', '버스',
                '주차', '키오스크', '매표창구', '라운지', '유실물'],
      authority: 'medium',
      related: ['시설기술처', '수서승무센터', '영업운영처'],
      policies: ['역사관리규정', '시설운영지침', '역무운영지침']
    },
    '동탄역': {
      domains: ['동탄역', '역사', '시설', '안내', '직원', '유실물', '키오스크'],
      authority: 'low',
      related: ['시설기술처', '수서관리역'],
      policies: ['역사운영지침', '역무운영지침']
    },
    '평택지제역': {
      domains: ['평택지제역', '지제역', '역사', '시설', '안내', '유실물', '키오스크'],
      authority: 'low',
      related: ['시설기술처', '수서관리역'],
      policies: ['역사운영지침', '역무운영지침']
    },
    
    // ===== 기타 =====
    '분당IDC': {
      domains: ['서버', '시스템', 'IDC', '네트워크', '장애'],
      authority: 'medium',
      related: ['디지털혁신처', '정보보안센터'],
      policies: ['정보시스템운영지침']
    }
  }
};

export class TragContextService {
  private initialized = false;

  async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      console.log('[trag-context] Initializing T-RAG Context Service...');
      this.initialized = true;
      console.log('[trag-context] ✓ T-RAG Context Service initialized');
    } catch (error) {
      console.error('[trag-context] Failed to initialize:', error);
      this.initialized = false;
    }
  }

  async generateTragContext(
    queryText: string,
    detectedEntities: any[] = [],
    vectorResults: any[] = []
  ): Promise<TragContext> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      // 1. 조직 구조 기반 컨텍스트 생성
      const treeContext = this.generateTreeContext(queryText, detectedEntities);
      
      // 2. 벡터 검색 기반 컨텍스트 생성
      const vectorContext = this.generateVectorContext(vectorResults);
      
      // 3. 컨텍스트 결합 및 신뢰도 계산
      const combinedConfidence = this.calculateCombinedConfidence(treeContext, vectorContext);
      
      // 4. 부서 추천
      const recommendedDepartments = this.generateDepartmentRecommendations(treeContext, vectorContext);

      return {
        tree_context: treeContext,
        vector_context: vectorContext,
        combined_confidence: combinedConfidence,
        recommended_departments: recommendedDepartments
      };
    } catch (error) {
      console.error('[trag-context] Error generating T-RAG context:', error);
      
      // 폴백 컨텍스트
      return {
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
      };
    }
  }

  private generateTreeContext(queryText: string, entities: any[]): OrganizationalContext {
    const lowerQuery = queryText.toLowerCase();
    let bestMatch: {
      department: string;
      score: number;
      domains: string[];
      authority: 'high' | 'medium' | 'low';
      related: string[];
      policies: string[];
    } = {
      department: '영업기획처',
      score: 0,
      domains: [],
      authority: 'low',
      related: [],
      policies: []
    };

    // 조직 트리에서 도메인 매칭
    Object.entries(ORGANIZATION_TREE['AI-PMP']).forEach(([dept, info]) => {
      let score = 0;
      
      // 도메인 키워드 매칭
      info.domains.forEach(domain => {
        if (lowerQuery.includes(domain)) {
          score += domain.length > 3 ? 5 : 3; // 긴 키워드에 더 높은 점수
        }
      });

      // 엔티티 매칭
      entities.forEach(entity => {
        info.domains.forEach(domain => {
          if (entity.text && entity.text.includes(domain)) {
            score += 3;
          }
        });
      });

      if (score > bestMatch.score) {
        bestMatch = {
          department: dept,
          score,
          domains: info.domains,
          authority: info.authority as 'high' | 'medium' | 'low',
          related: info.related,
          policies: info.policies
        };
      }
    });

    // 계층 경로 생성
    const hierarchyPath = ['AI-PMP', bestMatch.department];
    
    // 정책 도메인 결정
    const policyDomain = this.determinePolicyDomain(bestMatch.domains, queryText);

    return {
      primary_department: bestMatch.department,
      related_departments: bestMatch.related,
      hierarchy_path: hierarchyPath,
      policy_domain: policyDomain,
      authority_level: bestMatch.authority
    };
  }

  private generateVectorContext(vectorResults: any[]): VectorSearchContext {
    if (!vectorResults || vectorResults.length === 0) {
      return {
        similar_cases: [],
        average_similarity: 0,
        case_diversity: 0
      };
    }

    // 유사 사례 추출
    const similarCases = vectorResults
      .slice(0, 5) // 상위 5개만
      .map(result => ({
        content: result.content || '',
        department: result.department || '',
        resolution: result.responses?.[0]?.content || '',
        similarity: result.similarity || 0
      }));

    // 평균 유사도 계산
    const averageSimilarity = similarCases.length > 0
      ? similarCases.reduce((sum, case_) => sum + case_.similarity, 0) / similarCases.length
      : 0;

    // 사례 다양성 계산 (서로 다른 부서 수)
    const uniqueDepartments = new Set(similarCases.map(case_ => case_.department));
    const caseDiversity = uniqueDepartments.size / Math.max(similarCases.length, 1);

    return {
      similar_cases: similarCases,
      average_similarity: averageSimilarity,
      case_diversity: caseDiversity
    };
  }

  private calculateCombinedConfidence(
    treeContext: OrganizationalContext,
    vectorContext: VectorSearchContext
  ): number {
    // 트리 기반 신뢰도
    const treeConfidence = this.calculateTreeConfidence(treeContext);
    
    // 벡터 기반 신뢰도
    const vectorConfidence = vectorContext.average_similarity;
    
    // 가중 평균 (트리 60%, 벡터 40%)
    const combinedConfidence = treeConfidence * 0.6 + vectorConfidence * 0.4;
    
    // 다양성 보너스
    const diversityBonus = vectorContext.case_diversity * 0.1;
    
    return Math.min(combinedConfidence + diversityBonus, 1.0);
  }

  private calculateTreeConfidence(treeContext: OrganizationalContext): number {
    let confidence = 0.5; // 기본 신뢰도

    // 권한 레벨에 따른 가중치
    const authorityWeight = {
      'high': 0.3,
      'medium': 0.2,
      'low': 0.1
    }[treeContext.authority_level];

    confidence += authorityWeight;

    // 관련 부서 수에 따른 가중치 (협업 가능성)
    const collaborationWeight = Math.min(treeContext.related_departments.length * 0.05, 0.2);
    confidence += collaborationWeight;

    return Math.min(confidence, 1.0);
  }

  private generateDepartmentRecommendations(
    treeContext: OrganizationalContext,
    vectorContext: VectorSearchContext
  ): string[] {
    const recommendations = new Set<string>();

    // 트리 기반 추천
    recommendations.add(treeContext.primary_department);
    treeContext.related_departments.forEach(dept => recommendations.add(dept));

    // 벡터 기반 추천 (빈발 부서)
    const departmentCounts = new Map<string, number>();
    vectorContext.similar_cases.forEach(case_ => {
      if (case_.department) {
        departmentCounts.set(
          case_.department,
          (departmentCounts.get(case_.department) || 0) + 1
        );
      }
    });

    // 가장 빈발한 부서들 추가 (상위 2개)
    const sortedDepts = Array.from(departmentCounts.entries())
      .sort(([,a], [,b]) => b - a)
      .slice(0, 2)
      .map(([dept]) => dept);
    
    sortedDepts.forEach(dept => recommendations.add(dept));

    return Array.from(recommendations);
  }

  private determinePolicyDomain(domains: string[], queryText: string): string {
    const policyKeywords = {
      'ticket': ['환불', '취소', '변경', '예매', '발권', '승차권'],
      'discount': ['할인', '청소년', '경로', '장애인', '요금'],
      'train': ['열차', '운행', '지연', '연착', '시간표'],
      'facility': ['역사', '시설', '냉방', '난방', '화장실'],
      'digital': ['앱', '홈페이지', '로그인', '회원', '오류'],
      'service': ['승무원', '서비스', '안내', '응대']
    };

    for (const [domain, keywords] of Object.entries(policyKeywords)) {
      if (keywords.some(keyword => queryText.includes(keyword) || domains.includes(keyword))) {
        return domain;
      }
    }

    return 'general';
  }

  // T-RAG 컨텍스트를 프롬프트용 텍스트로 변환
  formatContextForPrompt(context: TragContext): string {
    let prompt = "=== 조직 및 정책 컨텍스트 ===\n";
    prompt += `담당부서: ${context.tree_context.primary_department}\n`;
    
    if (context.tree_context.related_departments.length > 0) {
      prompt += `협의부서: ${context.tree_context.related_departments.join(', ')}\n`;
    }
    
    prompt += `권한수준: ${context.tree_context.authority_level}\n`;
    prompt += `정책영역: ${context.tree_context.policy_domain}\n\n`;

    if (context.vector_context.similar_cases.length > 0) {
      prompt += "=== 유사 사례 ===\n";
      context.vector_context.similar_cases.slice(0, 3).forEach((case_, index) => {
        prompt += `${index + 1}. [${case_.department}] ${case_.content.substring(0, 100)}...\n`;
        if (case_.resolution) {
          prompt += `   → ${case_.resolution.substring(0, 150)}...\n`;
        }
      });
      prompt += "\n";
    }

    prompt += `전체 신뢰도: ${(context.combined_confidence * 100).toFixed(1)}%\n\n`;

    return prompt;
  }
}

// 싱글톤 인스턴스
export const tragContextService = new TragContextService();