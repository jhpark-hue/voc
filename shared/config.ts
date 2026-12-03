/**
 * 중앙 설정 파일 - 하드코딩된 값 관리 (KWCAG 2.2 준수)
 * AI-PMP 민원 관리 시스템 v2.0
 */

// 시스템 하드웨어 최적화 설정 (8 Core CPU, 16GB vRAM)
export const SYSTEM_CONFIG = {
  // 동시 처리 설정
  MAX_CONCURRENT_REQUESTS: 8,
  BATCH_SIZE: 100,
  WORKER_POOL_SIZE: 4,
  
  // 메모리 캐시 설정
  CACHE_MAX_SIZE: 1000,
  CACHE_TTL_MS: 5 * 60 * 1000, // 5분
  
  // API 타임아웃
  API_TIMEOUT_MS: 30000,
  STREAM_TIMEOUT_MS: 120000,
} as const;

// AI 응답 생성 설정
export const AI_RESPONSE_CONFIG = {
  // 답변 길이별 토큰 제한 (한글 기준: 1토큰 ≈ 2자)
  TOKEN_LIMITS: {
    short: 250,   // 300~500자
    medium: 600,  // 800~1,200자
    long: 1250,   // 1,500~2,500자
  },
  
  // 답변 길이 옵션
  LENGTH_OPTIONS: [
    { value: 'short', label: '간단함 (300~500자)', chars: '300~500' },
    { value: 'medium', label: '보통 (800~1,200자)', chars: '800~1,200' },
    { value: 'long', label: '상세함 (1,500~2,500자)', chars: '1,500~2,500' },
  ],
  
  // 답변 톤 옵션
  TONE_OPTIONS: [
    { value: 'formal', label: '정중함' },
    { value: 'friendly', label: '친근함' },
    { value: 'professional', label: '전문적' },
  ],
  
  // 유사 사례 검색 설정
  SIMILAR_CASE_LIMIT: 5,
  MIN_SIMILARITY_THRESHOLD: 0.6,
} as const;

// 폴링 및 새로고침 간격 (밀리초)
export const POLLING_CONFIG = {
  PETITION_LIST_REFRESH: 30000,    // 30초
  STATISTICS_REFRESH: 5 * 60 * 1000, // 5분
  NOTIFICATION_CHECK: 30000,       // 30초
  ANALYTICS_STALE_TIME: 10 * 60 * 1000, // 10분
} as const;

// Milvus 벡터 DB 설정
export const MILVUS_CONFIG = {
  COLLECTION_NAME: 'petition_vectors',
  DIMENSION: 384, // multilingual-e5-small
  METRIC_TYPE: 'COSINE',
  INDEX_TYPE: 'IVF_FLAT',
  NLIST: 128,
  NPROBE: 16,
  TOP_K_DEFAULT: 10,
} as const;

// 페이지네이션 설정
export const PAGINATION_CONFIG = {
  DEFAULT_PAGE_SIZE: 20,
  MAX_PAGE_SIZE: 100,
  PAGE_SIZE_OPTIONS: [10, 20, 50, 100],
} as const;

// 파일 업로드 설정
export const UPLOAD_CONFIG = {
  MAX_FILE_SIZE_MB: 10,
  ALLOWED_EXTENSIONS: ['.csv', '.xlsx', '.pdf', '.txt'],
  BATCH_CHUNK_SIZE: 500,
} as const;

// 접근성 설정 (KWCAG 2.2)
export const ACCESSIBILITY_CONFIG = {
  FOCUS_VISIBLE_OUTLINE: '2px solid #0078D4',
  MIN_TOUCH_TARGET_SIZE: 44, // px
  COLOR_CONTRAST_RATIO: 4.5,
  ANIMATION_REDUCED_MOTION: true,
} as const;

// AI-PMP 부서 목록 (25개 부서)
export const AI_PMP_DEPARTMENTS = [
  // 본사 직속
  '감사실', '고객홍보처',
  // 전략기획본부
  '전략기획처', '혁신상생처', '재무계약처',
  // 경영인재실
  '인재경영처', '디지털혁신처', '정보보안센터',
  // 영업본부
  '영업기획처', '영업운영처', '승무처',
  // 안전본부
  '안전경영처', '산업재난안전처',
  // 기술혁신실
  '차량기술처', '시설기술처',
  // 부속기관
  '운영상황센터', '인재개발원', '운전교육센터',
  // 현업기관 - 승무센터
  '수서승무센터', '부산승무센터', '광주승무센터',
  // 현업기관 - 관리역/역
  '수서관리역', '동탄역', '평택지제역',
  // 기타
  '분당IDC',
] as const;

export type AI_PMPDepartment = typeof AI_PMP_DEPARTMENTS[number];

// 민원 상태
export const PETITION_STATUS = {
  RECEIVED: '접수',
  IN_PROGRESS: '처리중',
  PENDING_APPROVAL: '결재중',
  COMPLETED: '완료',
  REJECTED: '반려',
} as const;

export type PetitionStatus = typeof PETITION_STATUS[keyof typeof PETITION_STATUS];
