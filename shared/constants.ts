// AI-RAR 민원 관리 시스템 공통 상수
// 이 파일의 값들을 수정하여 시스템 전반의 설정을 변경할 수 있습니다.

// ==================== 부서 및 카테고리 설정 ====================

// 민원 시스템 부서 (AI-PMP VOC 체계 - 2025년 업무분장 기준)
export const PETITION_DEPARTMENTS = [
  // 본사 직속
  { value: "감사실", label: "감사실" },
  { value: "고객홍보처", label: "고객홍보처" },
  // 전략기획본부
  { value: "전략기획처", label: "전략기획처" },
  { value: "혁신상생처", label: "혁신상생처" },
  { value: "재무계약처", label: "재무계약처" },
  // 경영인재실
  { value: "인재경영처", label: "인재경영처" },
  { value: "디지털혁신처", label: "디지털혁신처" },
  { value: "정보보안센터", label: "정보보안센터" },
  // 영업본부
  { value: "영업기획처", label: "영업기획처" },
  { value: "영업운영처", label: "영업운영처" },
  { value: "승무처", label: "승무처" },
  // 안전본부
  { value: "안전경영처", label: "안전경영처" },
  { value: "산업재난안전처", label: "산업재난안전처" },
  // 기술혁신실
  { value: "차량기술처", label: "차량기술처" },
  { value: "시설기술처", label: "시설기술처" },
  // 부속기관
  { value: "운영상황센터", label: "운영상황센터" },
  { value: "인재개발원", label: "인재개발원" },
  { value: "운전교육센터", label: "운전교육센터" },
  // 현업기관 - 승무센터
  { value: "수서승무센터", label: "수서승무센터" },
  { value: "부산승무센터", label: "부산승무센터" },
  { value: "광주승무센터", label: "광주승무센터" },
  // 현업기관 - 관리역/역
  { value: "수서관리역", label: "수서관리역" },
  { value: "동탄역", label: "동탄역" },
  { value: "평택지제역", label: "평택지제역" },
  // 기타
  { value: "분당IDC", label: "분당IDC" },
] as const;

export const PETITION_CATEGORIES = [
  { value: "ticket-refund", label: "승차권 환불/취소" },
  { value: "ticket-change", label: "승차권 변경" },
  { value: "discount-inquiry", label: "할인 문의" },
  { value: "train-delay", label: "열차 지연" },
  { value: "facility-complaint", label: "시설 불편" },
  { value: "service-complaint", label: "서비스 불만" },
  { value: "compliment", label: "칭찬" },
  { value: "app-inquiry", label: "앱/홈페이지 문의" },
  { value: "membership", label: "회원 정보" },
  { value: "lost-found", label: "분실물" },
  { value: "other", label: "기타" },
] as const;

// RAG 및 사용자 관리용 부서 (AI-PMP 체계 - 2025년 업무분장 기준)
export const DEPARTMENTS = [
  // 본사 직속
  "감사실",
  "고객홍보처",
  // 전략기획본부
  "전략기획처",
  "혁신상생처",
  "재무계약처",
  // 경영인재실
  "인재경영처",
  "디지털혁신처",
  "정보보안센터",
  // 영업본부
  "영업기획처",
  "영업운영처",
  "승무처",
  // 안전본부
  "안전경영처",
  "산업재난안전처",
  // 기술혁신실
  "차량기술처",
  "시설기술처",
  // 부속기관
  "운영상황센터",
  "인재개발원",
  "운전교육센터",
  // 현업기관 - 승무센터
  "수서승무센터",
  "부산승무센터",
  "광주승무센터",
  // 현업기관 - 관리역/역
  "수서관리역",
  "동탄역",
  "평택지제역",
  // 기타
  "분당IDC",
] as const;

export const CATEGORIES = [
  "법령",
  "지침",
  "규정",
  "매뉴얼",
  "기타",
] as const;

export type Department = typeof DEPARTMENTS[number];
export type Category = typeof CATEGORIES[number];

// ==================== 민원 상태 설정 ====================

export const PETITION_STATUSES = [
  "접수",
  "처리중",
  "완료",
  "반려",
] as const;

export type PetitionStatus = typeof PETITION_STATUSES[number];

// ==================== AI 답변 설정 ====================

export const RESPONSE_TONES = [
  { value: "formal", label: "공식적" },
  { value: "friendly", label: "친근한" },
  { value: "professional", label: "전문적" },
  { value: "empathetic", label: "공감적" },
] as const;

export const RESPONSE_LENGTHS = [
  { value: "short", label: "간단함", tokens: 500, chars: 1000 },
  { value: "medium", label: "보통", tokens: 1000, chars: 2000 },
  { value: "long", label: "상세함", tokens: 2500, chars: 5000 },
] as const;

export type ResponseTone = typeof RESPONSE_TONES[number]["value"];
export type ResponseLength = typeof RESPONSE_LENGTHS[number]["value"];

// ==================== UI 텍스트 설정 ====================

export const UI_TEXT = {
  // 메인 네비게이션
  nav: {
    petitionSystem: "민원 관리",
    completedPetitions: "완료된 민원",
    statistics: "통계 대시보드",
    settings: "설정",
    admin: "관리자",
    logout: "로그아웃",
  },

  // 민원 관리 페이지
  petition: {
    title: "AI 기반 민원관리 시스템",
    subtitle: "RAG·VOC 데이터 기반으로 민원을 분류하고 전문 답변을 생성합니다",
    newPetition: "새 민원",
    petitionNumber: "민원번호",
    category: "카테고리",
    department: "담당 부서",
    collaborativeDepartments: "협조 부서",
    status: "상태",
    registeredDate: "접수일",
    content: "민원 내용",
    response: "답변",
    aiClassification: "AI 부서 분류",
    generateResponse: "답변 생성",
    saveResponse: "저장",
    completeResponse: "답변 완료",
  },

  // 설정 페이지
  settings: {
    title: "설정",
    userManagement: "사용자 관리",
    ragDataManagement: "RAG 데이터 관리",
  },

  // 버튼 텍스트
  buttons: {
    save: "저장",
    cancel: "취소",
    delete: "삭제",
    edit: "수정",
    search: "검색",
    upload: "업로드",
    download: "다운로드",
    close: "닫기",
    confirm: "확인",
    reset: "초기화",
  },

  // 메시지
  messages: {
    saveSuccess: "저장되었습니다.",
    saveFailed: "저장에 실패했습니다.",
    deleteSuccess: "삭제되었습니다.",
    deleteFailed: "삭제에 실패했습니다.",
    uploadSuccess: "업로드되었습니다.",
    uploadFailed: "업로드에 실패했습니다.",
    loadFailed: "데이터를 불러오는데 실패했습니다.",
    networkError: "네트워크 오류가 발생했습니다.",
  },
} as const;

// ==================== 시스템 설정 ====================

export const SYSTEM_CONFIG = {
  // 페이지네이션
  itemsPerPage: 10,
  
  // 파일 업로드
  maxFileSize: 10 * 1024 * 1024, // 10MB
  allowedFileTypes: [".csv", ".txt", ".pdf", ".doc", ".docx"],
  
  // 세션
  sessionMaxAge: 24 * 60 * 60 * 1000, // 24시간
  
  // API
  requestTimeout: 30000, // 30초
  
  // 민원번호 형식
  petitionNumberPrefix: "AI-RAR",
  petitionNumberLength: 10,
} as const;

// ==================== 사용자 역할 ====================

export const USER_ROLES = [
  { value: "admin", label: "관리자" },
  { value: "department", label: "부서 담당자" },
] as const;

export type UserRole = typeof USER_ROLES[number]["value"];

// ==================== 외부 시스템 연계 설정 ====================

export const DB_TYPES = [
  { value: "postgresql", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "mongodb", label: "MongoDB" },
  { value: "oracle", label: "ORACLE" },
  { value: "tibero", label: "TIBERO" },
] as const;

export type DBType = typeof DB_TYPES[number]["value"];

// ==================== 기본 계정 정보 ====================
// 주의: 이 값들은 서버에서만 사용됩니다
// 프로덕션 환경에서는 server/auth.ts에서 환경변수로 덮어씁니다

export const DEFAULT_ADMIN = {
  username: "admin",  // 서버에서 환경변수로 덮어쓸 수 있음
  password: "1234",    // 개발 환경 전용
} as const;

export const DEFAULT_DEPARTMENT_PASSWORD = "1234"; // 개발 환경 전용

// ==================== AICC (AI Contact Center) 설정 ====================

export const AICC_FEATURES = [
  { value: "realtime_chat", label: "실시간 채팅" },
  { value: "stt", label: "음성인식 (STT)" },
  { value: "tts", label: "음성합성 (TTS)" },
] as const;

export type AiccFeature = typeof AICC_FEATURES[number]["value"];

export const CHAT_SESSION_STATUSES = [
  { value: "active", label: "진행중" },
  { value: "closed", label: "종료" },
  { value: "transferred", label: "전달됨" },
] as const;

export type ChatSessionStatus = typeof CHAT_SESSION_STATUSES[number]["value"];

export const MESSAGE_SENDER_TYPES = [
  { value: "user", label: "사용자" },
  { value: "agent", label: "상담원" },
  { value: "ai", label: "AI" },
] as const;

export type MessageSenderType = typeof MESSAGE_SENDER_TYPES[number]["value"];

export const MESSAGE_TYPES = [
  { value: "text", label: "텍스트" },
  { value: "voice", label: "음성" },
  { value: "file", label: "파일" },
] as const;

export type MessageType = typeof MESSAGE_TYPES[number]["value"];

// AICC 모델 설정
export const AICC_MODELS = {
  stt: {
    vosk: {
      small: {
        name: "vosk-model-small-ko-0.22",
        size: "50MB",
        description: "경량 한국어 음성인식 모델",
      },
      large: {
        name: "vosk-model-ko-0.22",
        size: "1.5GB",
        description: "고정확도 한국어 음성인식 모델",
      },
    },
  },
  tts: {
    coqui: {
      xtts_v2: {
        name: "tts_models/multilingual/multi-dataset/xtts_v2",
        description: "다국어 음성합성 모델 (한국어 지원)",
      },
    },
  },
} as const;

// ==================== Milvus 컬렉션 설정 ====================

export const MILVUS_COLLECTIONS = {
  PETITION: "petition_embeddings",
  RAG: "rag_knowledge_base",
} as const;

export const RAG_COLLECTION = MILVUS_COLLECTIONS.RAG;

// AICC UI 텍스트
export const AICC_UI_TEXT = {
  nav: {
    aiccSettings: "AICC 설정",
    chatManagement: "채팅 관리",
    aiccStatistics: "AICC 통계",
  },
  settings: {
    title: "AICC 설정",
    featureManagement: "기능 관리",
    modelConfiguration: "모델 설정",
    enableFeature: "기능 활성화",
    disableFeature: "기능 비활성화",
    sttSettings: "음성인식 (STT) 설정",
    ttsSettings: "음성합성 (TTS) 설정",
    chatSettings: "실시간 채팅 설정",
  },
  chat: {
    title: "실시간 채팅",
    startSession: "채팅 시작",
    endSession: "채팅 종료",
    sendMessage: "메시지 전송",
    recordVoice: "음성 녹음",
    playVoice: "음성 재생",
    typing: "입력중...",
    connecting: "연결중...",
    connected: "연결됨",
    disconnected: "연결 끊김",
  },
  statistics: {
    totalSessions: "총 세션 수",
    activeSessions: "활성 세션",
    avgResponseTime: "평균 응답시간",
    avgSessionDuration: "평균 세션 시간",
    aiResolvedRate: "AI 자동해결률",
    satisfactionScore: "만족도 점수",
    sttUsage: "STT 사용량",
    ttsUsage: "TTS 사용량",
  },
} as const;
