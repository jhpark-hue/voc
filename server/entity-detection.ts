// Entity Detection Service - VOC Processing Process 구현
// SpaCy + Keywords 기반 엔티티 탐지

import { spawn } from 'child_process';
import * as path from 'path';

export interface EntityDetectionResult {
  entities: DetectedEntity[];
  confidence: number;
  department_hints: string[];
  policy_context: string[];
}

export interface DetectedEntity {
  text: string;
  label: string;
  start: number;
  end: number;
  confidence: number;
}

// AI-PMP VOC 도메인 특화 키워드 (2025년 부서별 업무분장 기준)
const DOMAIN_KEYWORDS = {
  // 승차권/예매 관련
  ticket: [
    '승차권', '예매', '예약', '결제', '환불', '취소', '변경', '발권',
    '좌석', '입석', '특실', '일반실', '자유석', '지정석', '왕복', '편도',
    '회수권', '정기권', '할인권', 'PNR', '원권번호', '결제취소', 'GTX', 'GTX-A'
  ],
  
  // 할인/요금 관련
  discount: [
    '할인', '청소년', '어린이', '경로', '장애인', '국가유공자', '다자녀',
    '요금', '운임', '부가운임', '수수료', '위약금', '마일리지', '포인트',
    '쿠폰', '프로모션', '이벤트', '무료', '할인율', '수익', '정산'
  ],
  
  // 열차/운행 관련
  train: [
    '열차', 'AI-PMP', '고속열차', '운행', '지연', '연착', '도착', '출발',
    '시간표', '배차', '증편', '막차', '첫차', '환승', '노선', '운전면허',
    '수서역', '부산역', '동대구역', '대전역', '오송역', '광주송정역', '울산역', '익산역',
    '동탄역', '평택지제역', '지제역', '천안아산역'
  ],
  
  // 시설/서비스 관련
  facility: [
    '역사', '대합실', '플랫폼', '승강장', '화장실', '엘리베이터',
    '에스컬레이터', '와이파이', '충전', '편의시설', '물품보관함',
    '냉난방', '냉방', '난방', '에어컨', '소음', '청결', '조경', '지진감시',
    '소방', '승강기', '무빙워크', '유치선', '터널'
  ],
  
  // 앱/디지털 관련
  digital: [
    '앱', '어플', '홈페이지', '모바일', '로그인', '회원가입', '비밀번호',
    '휴면', '회원정보', '개인정보', '알림', '푸시', '오류', '버그',
    '결제오류', '시스템', '서버', 'ERP', 'MaaS', '클라우드', '데이터'
  ],
  
  // 부서별 키워드 (AI-PMP VOC 체계 - 2025년 업무분장 기준)
  departments: {
    // 감사실 - 감사 및 청렴 업무
    '감사실': [
      '감사', '청렴', '부패', '갑질', '채용비리', '신고', '제보', '비위',
      '징계', '조사', '면책', '컨설팅', '점검', '감사원'
    ],
    
    // 고객홍보처 - 홍보 및 고객서비스 총괄
    '고객홍보처': [
      '홍보', '언론', '보도자료', '광고', '뉴미디어', 'SNS', '인스타', '유튜브',
      'VOC', '민원', '고객센터', '상담', '챗봇', '서비스헌장', '고객서비스',
      '지연배상', '배상', '보상', '사과', '안내방송', '공연', '서포터즈',
      '굿즈', '서비스평가', 'PCSI', '시민평가단', '방송스튜디오'
    ],
    
    // 전략기획처 - 경영전략 및 기획
    '전략기획처': [
      '경영전략', '비전', '중장기', '사업계획', '조직', '이사회', '주주총회',
      '국회', '해외사업', '산학협력', '법률', '소송', '사규', '연구개발',
      'R&D', '특허', '신설노선', '사내벤처', '테스트베드'
    ],
    
    // 혁신상생처 - ESG 및 혁신
    '혁신상생처': [
      'ESG', '혁신', '친환경', '업사이클링', '공정거래', '적극행정',
      '사회공헌', '동반성장', '중소기업', '사회적기업', '윤리경영',
      '갑질근절', '인권경영', '지속가능', '내부통제', '경영평가'
    ],
    
    // 재무계약처 - 재무 및 계약
    '재무계약처': [
      '재무', '자금', '예산', '결산', '회계', '세금', '법인세', '부가세',
      '신용등급', '채권', '채무', '원가', '투자', '계약', '입찰', '조달'
    ],
    
    // 인재경영처 - 인사 및 총무
    '인재경영처': [
      '채용', '인사', '근무', '휴가', '승진', '전보', '징계', '포상',
      '급여', '연말정산', '퇴직금', '4대보험', '노사', '단협', '임금협상',
      '총무', '의전', '사옥', '차량', '복지', '피복', '식당', '숙소'
    ],
    
    // 디지털혁신처 - IT 및 정보화 (업무분장 반영)
    '디지털혁신처': [
      '앱', '어플', '홈페이지', '로그인', '회원가입', '비밀번호', '휴면',
      '오류', '결제오류', '시스템', '모바일', '알림', '푸시',
      '정보화', 'IT', '디지털전환', 'DX', 'ERP', '전자결재', '클라우드',
      'MaaS', '데이터', '공공데이터', '예발매시스템', '통합정보시스템',
      '회수권', '차감', '열차모양', '쿠폰등록', '할인권등록'
    ],
    
    // 정보보안센터 - 정보보호
    '정보보안센터': [
      '보안', '개인정보', '해킹', '유출', '정보보호', '사이버', '비밀',
      '취약점', '보안검토', '암호', '인증', '사이버보안진단의날'
    ],
    
    // 영업기획처 - 영업제도 및 상품 (업무분장 반영)
    '영업기획처': [
      '환불', '취소', '변경', '할인', '청소년', '경로', '장애인', '요금',
      '운임', '정기권', '회수권', '마일리지', '쿠폰', '이벤트', '프로모션',
      '영업약관', '배상', '상품개발', '가맹점', '수익관리', '좌석운영',
      '단체', '학생단체', 'GTX-A', '수송계획', '휴먼복귀', '할인재승인'
    ],
    
    // 영업운영처 - 역무 및 객실 서비스 (업무분장 반영)
    '영업운영처': [
      '특실', '서비스', '물', '간식', '담요', '좌석안내', '승무원', '칭찬',
      '불만', '응대', '친절', '불친절', '안내', '객실장', '역무',
      '청소', '해충', '방역', '특실물품', '수어', '영상안내',
      '임대매장', '광고매체', '주차장', '무선인터넷', 'WiFi', 'AED'
    ],
    
    // 승무처 - 운전 및 승무 (업무분장 반영)
    '승무처': [
      '승무원', '지연', '운행', '안내', '배차', '시간표', '증편',
      '막차', '첫차', '대기', '연결', '기장', '운전', '선로배분',
      '차량운행', '정시율', '운전면허', '입환', 'LCP', '로컬관제'
    ],
    
    // 안전경영처 - 철도안전 관리
    '안전경영처': [
      '안전', '철도안전', '사고', '준사고', '위험', '점검', '휴먼에러',
      '안전투자', '온실가스', '에너지', '실내공기질', '환경관리',
      '안전신문고', '안전문화', '안전감찰'
    ],
    
    // 산업재난안전처 - 중대재해 및 재난안전
    '산업재난안전처': [
      '중대재해', '산업안전', '재난', '비상대응', '소방', '감염병',
      '건강검진', '무재해', '위기관리', '대테러', '계절안전'
    ],
    
    // 차량기술처 - 차량 유지보수 (업무분장 반영)
    '차량기술처': [
      '차량', '객차', '의자', '좌석', '고장', '소음', '진동', '바퀴',
      '에어컨', '냉방', '난방', '화장실', '콘센트', '충전',
      '정비', '유지보수', '차륜', '삭정', '신조차량', '차량기지',
      '등받이', '리클라이닝', '전동기', '차량점검'
    ],
    
    // 시설기술처 - 시설 유지보수 (업무분장 반영)
    '시설기술처': [
      '역사', '시설', '냉방', '난방', '에어컨', '청소', '청결',
      '와이파이', '편의시설', '고장', '엘리베이터', '에스컬레이터',
      '승강기', '소방시설', '궤도', '전차선', '신호', '지진감시',
      '조경', '안내표지', '수도광열비', '시설물안전', '차량기지건설'
    ],
    
    // 승무센터
    '수서승무센터': [
      '수서역', '승무원', '탑승', '안내', '발권', '부가운임', '검표'
    ],
    '부산승무센터': [
      '부산역', '승무원', '탑승', '안내'
    ],
    '광주승무센터': [
      '광주송정역', '승무원', '탑승', '안내'
    ],
    
    // 관리역
    '수서관리역': [
      '수서역', '역사', '시설', '대합실', '화장실', '엘리베이터',
      '노숙자', '택시', '버스', '주차', '키오스크', '매표창구', '라운지'
    ],
    '동탄역': [
      '동탄역', '역사', '시설', '안내', '직원'
    ],
    '평택지제역': [
      '평택지제역', '지제역', '역사', '시설', '안내'
    ],
    
    // 기타
    '분당IDC': [
      '서버', '시스템', 'IDC', '네트워크', '장애'
    ],
    
    // 운영상황센터
    '운영상황센터': [
      '운행상황', '실시간', '모니터링', '관제', '사고대응', '이례상황',
      '비상대응', '대체수송', '연계수송'
    ],
    
    // 인재개발원
    '인재개발원': [
      '교육', '훈련', '연수', '강사', '역량개발', '위탁교육'
    ],
    
    // 운전교육센터
    '운전교육센터': [
      '운전면허', '갱신교육', '안전교육', '기장교육', '양성교육'
    ]
  },
  
  // 서비스 유형별 세분화
  service_types: {
    '예매서비스': ['예매', '예약', '발권', '결제', '취소', '변경', '환불', '회수권', '정기권'],
    '열차서비스': ['열차', '운행', '지연', '연착', '좌석', '객차', '냉방', '소음'],
    '역사서비스': ['역사', '대합실', '편의시설', '화장실', '주차', '엘리베이터', '에스컬레이터'],
    '고객서비스': ['승무원', '안내', '응대', '친절', '불만', '칭찬', '서비스', '배상'],
    '디지털서비스': ['앱', '홈페이지', '회원', '로그인', '오류', '휴면', '쿠폰'],
    '안전서비스': ['안전', '사고', '재난', '비상', '점검']
  }
};

export class EntityDetectionService {
  private pythonScriptPath: string;
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.pythonScriptPath = path.join(process.cwd(), 'scripts', 'entity_detection.py');
  }

  async initialize(): Promise<void> {
    // 이미 초기화되었으면 즉시 반환
    if (this.initialized) return;
    
    // 초기화가 진행 중이면 기존 Promise 반환 (중복 초기화 방지)
    if (this.initPromise) return this.initPromise;
    
    // 새로운 초기화 시작
    this.initPromise = (async () => {
      try {
        console.log('[entity-detection] Initializing Entity Detection Service...');
        
        // Python 스크립트가 없다면 생성
        await this.ensurePythonScript();
        
        // SpaCy 모델 테스트
        await this.testSpacyModel();
        
        this.initialized = true;
        console.log('[entity-detection] ✓ Entity Detection Service initialized');
      } catch (error) {
        console.error('[entity-detection] Failed to initialize:', error);
        this.initialized = false;
        this.initPromise = null; // 실패 시 재시도 가능하도록
        throw error;
      }
    })();
    
    return this.initPromise;
  }

  async detectEntities(text: string): Promise<EntityDetectionResult> {
    if (!this.initialized) {
      await this.initialize();
    }

    try {
      // 1. SpaCy 기반 엔티티 탐지
      const spacyEntities = await this.extractSpacyEntities(text);
      
      // 2. 키워드 기반 엔티티 탐지
      const keywordEntities = this.extractKeywordEntities(text);
      
      // 3. 엔티티 결합 및 중복 제거
      const combinedEntities = this.combineEntities(spacyEntities, keywordEntities);
      
      // 4. 부서 힌트 생성
      const departmentHints = this.extractDepartmentHints(combinedEntities, text);
      
      // 5. 정책 컨텍스트 추출
      const policyContext = this.extractPolicyContext(combinedEntities, text);
      
      // 6. 신뢰도 계산
      const confidence = this.calculateEntityConfidence(combinedEntities, text);

      return {
        entities: combinedEntities,
        confidence,
        department_hints: departmentHints,
        policy_context: policyContext
      };
    } catch (error) {
      console.error('[entity-detection] Error detecting entities:', error);
      
      // 폴백: 키워드 기반만 사용
      const keywordEntities = this.extractKeywordEntities(text);
      const departmentHints = this.extractDepartmentHints(keywordEntities, text);
      
      return {
        entities: keywordEntities,
        confidence: 0.3, // 낮은 신뢰도
        department_hints: departmentHints,
        policy_context: []
      };
    }
  }

  private spacyFailCount = 0;
  private spacyDisabled = false;

  private async extractSpacyEntities(text: string): Promise<DetectedEntity[]> {
    // SpaCy가 비활성화된 경우 빈 배열 반환 (키워드 기반 fallback 사용)
    if (this.spacyDisabled) {
      return [];
    }

    return new Promise((resolve, reject) => {
      const python = spawn('python3', [this.pythonScriptPath, 'extract_entities'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 10000 // 10초 타임아웃
      });

      let stdout = '';
      let stderr = '';

      python.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      python.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      python.on('error', (err) => {
        this.spacyFailCount++;
        if (this.spacyFailCount >= 3) {
          console.warn('[entity-detection] SpaCy disabled after 3 failures. Using keyword-based fallback only.');
          this.spacyDisabled = true;
        }
        resolve([]); // 오류 시 빈 배열 반환하여 키워드 기반 fallback 사용
      });

      python.on('close', (code) => {
        if (code !== 0) {
          this.spacyFailCount++;
          // Pydantic 호환성 오류 감지
          if (stderr.includes('pydantic') || stderr.includes('not a valid parameter name')) {
            console.warn('[entity-detection] SpaCy/Pydantic compatibility issue detected. Using keyword-based fallback.');
            this.spacyDisabled = true;
          } else if (this.spacyFailCount >= 3) {
            console.warn('[entity-detection] SpaCy disabled after 3 failures. Using keyword-based fallback only.');
            this.spacyDisabled = true;
          }
          resolve([]); // 오류 시 빈 배열 반환
          return;
        }

        try {
          const result = JSON.parse(stdout);
          this.spacyFailCount = 0; // 성공 시 실패 카운트 리셋
          resolve(result.entities || []);
        } catch (error) {
          resolve([]); // 파싱 오류 시 빈 배열 반환
        }
      });

      // stdin 에러 핸들링 (EPIPE 방지)
      python.stdin.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') {
          console.warn('[entity-detection] stdin write failed (pipe closed), using fallback');
          this.spacyFailCount++;
          if (this.spacyFailCount >= 3) {
            this.spacyDisabled = true;
          }
        }
        resolve([]); // 에러 시 빈 배열 반환하여 키워드 기반 fallback 사용
      });

      // 텍스트를 Python 스크립트에 전달
      try {
        if (python.stdin.writable) {
          python.stdin.write(text);
          python.stdin.end();
        } else {
          resolve([]); // stdin이 쓰기 불가능하면 빈 배열 반환
        }
      } catch (err) {
        console.warn('[entity-detection] stdin write error:', err);
        resolve([]); // 쓰기 에러 시 빈 배열 반환
      }
    });
  }

  private extractKeywordEntities(text: string): DetectedEntity[] {
    const entities: DetectedEntity[] = [];
    const lowerText = text.toLowerCase();

    // 각 도메인별 키워드 검색
    Object.entries(DOMAIN_KEYWORDS).forEach(([domain, keywords]) => {
      if (domain === 'departments') return; // 부서 키워드는 별도 처리
      
      if (Array.isArray(keywords)) {
        keywords.forEach((keyword: string) => {
        let index = 0;
        while (true) {
          const found = lowerText.indexOf(keyword, index);
          if (found === -1) break;
          
          entities.push({
            text: keyword,
            label: domain.toUpperCase(),
            start: found,
            end: found + keyword.length,
            confidence: 0.8
          });
          
          index = found + 1;
        }
        });
      }
    });

    return entities;
  }

  private combineEntities(spacyEntities: DetectedEntity[], keywordEntities: DetectedEntity[]): DetectedEntity[] {
    const combined = [...spacyEntities];
    
    // 키워드 엔티티 중 SpaCy에서 찾지 못한 것들 추가
    keywordEntities.forEach(keywordEntity => {
      const overlapping = spacyEntities.some(spacyEntity => 
        this.isOverlapping(spacyEntity, keywordEntity)
      );
      
      if (!overlapping) {
        combined.push(keywordEntity);
      }
    });

    // 신뢰도 순으로 정렬
    return combined.sort((a, b) => b.confidence - a.confidence);
  }

  private isOverlapping(entity1: DetectedEntity, entity2: DetectedEntity): boolean {
    return !(entity1.end < entity2.start || entity2.end < entity1.start);
  }

  private extractDepartmentHints(entities: DetectedEntity[], text: string): string[] {
    const hints: string[] = [];
    const lowerText = text.toLowerCase();

    // 엔티티 기반 부서 추천 (AI-PMP VOC 체계)
    entities.forEach(entity => {
      if (entity.label === 'TICKET' || entity.label === 'DISCOUNT') {
        hints.push('영업기획처');
      } else if (entity.label === 'TRAIN') {
        hints.push('승무처');
      } else if (entity.label === 'FACILITY') {
        hints.push('시설기술처');
      } else if (entity.label === 'DIGITAL') {
        hints.push('디지털혁신처');
      }
    });

    // 부서별 키워드 직접 매칭
    Object.entries(DOMAIN_KEYWORDS.departments).forEach(([department, keywords]: [string, string[]]) => {
      const matchCount = keywords.filter((keyword: string) => 
        lowerText.includes(keyword)
      ).length;
      
      if (matchCount > 0) {
        hints.push(department);
      }
    });

    // 중복 제거 및 반환
    return Array.from(new Set(hints));
  }

  private extractPolicyContext(entities: DetectedEntity[], text: string): string[] {
    const context: string[] = [];
    const policyKeywords = ['법령', '규정', '기준', '정책', '제도', '가이드라인', '지침'];
    
    policyKeywords.forEach(keyword => {
      if (text.includes(keyword)) {
        context.push(`${keyword} 관련 정책`);
      }
    });

    return context;
  }

  private calculateEntityConfidence(entities: DetectedEntity[], text: string): number {
    if (entities.length === 0) return 0.1;
    
    // 엔티티 수와 신뢰도 기반 계산
    const avgConfidence = entities.reduce((sum, entity) => sum + entity.confidence, 0) / entities.length;
    const entityCoverage = entities.length / Math.max(text.split(' ').length / 10, 1);
    
    return Math.min(avgConfidence * 0.7 + Math.min(entityCoverage, 1) * 0.3, 1);
  }

  private async ensurePythonScript(): Promise<void> {
    const fs = await import('fs');
    const scriptsDir = path.join(process.cwd(), 'scripts');
    
    if (!fs.existsSync(scriptsDir)) {
      fs.mkdirSync(scriptsDir, { recursive: true });
    }

    if (!fs.existsSync(this.pythonScriptPath)) {
      const scriptContent = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import sys
import json
import spacy
from spacy import displacy

# 한국어 모델 로드
try:
    nlp = spacy.load("ko_core_news_sm")
except OSError:
    print("한국어 SpaCy 모델이 설치되지 않았습니다.", file=sys.stderr)
    sys.exit(1)

def extract_entities(text):
    doc = nlp(text)
    entities = []
    
    for ent in doc.ents:
        entities.append({
            "text": ent.text,
            "label": ent.label_,
            "start": ent.start_char,
            "end": ent.end_char,
            "confidence": 0.9  # SpaCy 기본 신뢰도
        })
    
    return {"entities": entities}

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 entity_detection.py <command>", file=sys.stderr)
        sys.exit(1)
    
    command = sys.argv[1]
    
    if command == "extract_entities":
        text = sys.stdin.read().strip()
        result = extract_entities(text)
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(f"Unknown command: {command}", file=sys.stderr)
        sys.exit(1)
`;
      
      fs.writeFileSync(this.pythonScriptPath, scriptContent);
    }
  }

  private async testSpacyModel(): Promise<void> {
    try {
      await this.extractSpacyEntities("테스트 텍스트");
      console.log('[entity-detection] ✓ SpaCy model test passed');
    } catch (error) {
      console.warn('[entity-detection] SpaCy model test failed, will use keyword-only mode:', error);
    }
  }
}

// 싱글톤 인스턴스
export const entityDetectionService = new EntityDetectionService();