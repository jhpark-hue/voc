/**
 * 부서별 VOC 표준화 답변 프롬프트 설정
 * 2025년 4월 영업기획처 고객의소리(VOC) 표준화 답변양식 기준
 * 
 * @file shared/department-prompts.ts
 * @description AI-PMP VOC 응답 생성을 위한 부서별 프롬프트 설정
 * 
 * ## 주요 기능
 * - 부서별 인사말/마무리/서명 템플릿
 * - 카테고리별 키워드 매칭
 * - 응답 가이드라인 제공
 * 
 * ## 사용법
 * ```typescript
 * import { getDepartmentPrompt, matchCategory } from '@shared/department-prompts';
 * const prompt = getDepartmentPrompt('영업기획처');
 * const category = matchCategory('영업기획처', '환불 문의입니다');
 * ```
 * 
 * @see docs/AI_답변_프롬프트_수정_가이드.md
 */

export interface DepartmentPromptConfig {
  department: string;
  greeting: string;
  closing: string;
  signature: string;
  categories: CategoryPrompt[];
  keywords: string[];
  phoneExtension?: string;
}

export interface CategoryPrompt {
  category: string;
  keywords: string[];
  responseGuidelines: string[];
  sampleResponses?: string[];
}

// ============================================================
// 공통 템플릿 상수 (Base Templates)
// ============================================================

const BASE_CLOSING = "더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.";

function createGreeting(department: string): string {
  return `안녕하십니까, 고객님. AI-PMP ${department} 담당자입니다.`;
}

function createSignature(department: string): string {
  return `AI-PMP ${department} [담당자명] 드림`;
}

function createDepartmentPrompt(
  department: string,
  categories: CategoryPrompt[],
  keywords: string[],
  phoneExtension?: string
): DepartmentPromptConfig {
  return {
    department,
    greeting: createGreeting(department),
    closing: BASE_CLOSING,
    signature: createSignature(department),
    categories,
    keywords,
    phoneExtension
  };
}

// 영업기획처 VOC 표준화 카테고리 (15개)
export const SALES_PLANNING_CATEGORIES: CategoryPrompt[] = [
  {
    category: "공공할인상품",
    keywords: ["공공할인", "다자녀", "청소년", "임산부", "휴면회원", "중복신청", "변경", "삭제", "등록", "승인", "한부모", "최저운임", "특실할인"],
    responseGuidelines: [
      "공공할인 등록 방법: 홈페이지 → 로그인 → 회원서비스 → 공공할인 이용신청 → 공공할인 등록",
      "휴면상태 확인 시 정상 전환 후 이용 안내",
      "중복신청 불가 원칙 안내",
      "공공할인 승차권 구매: AI-PMP홈페이지 → 이용안내 → 승차권 이용안내 → 공공할인상품이용안내"
    ]
  },
  {
    category: "지연관련문의",
    keywords: ["지연", "연착", "도착지연", "출발지연", "운행장애", "지연사유", "지연안내"],
    responseGuidelines: [
      "지연 시간 및 사유 명확히 안내",
      "지연 시 고객 불편에 대한 사과 표현",
      "향후 정시운행 노력 약속",
      "열차 운행정보 확인 방법 안내"
    ]
  },
  {
    category: "배차간격/증차/구간할당",
    keywords: ["배차", "증차", "구간", "할당", "시간대", "배차간격", "열차편수", "증편"],
    responseGuidelines: [
      "현재 배차 현황 설명",
      "증차 관련 계획 또는 검토 상황 안내",
      "구간별 열차 운영 현황 설명",
      "수요 증가 시 검토 계획 안내"
    ]
  },
  {
    category: "열차운행계획/예약발매조정",
    keywords: ["운행계획", "예약", "발매", "시간표", "운행시간", "막차", "첫차", "신규노선"],
    responseGuidelines: [
      "열차 운행 시간표 안내",
      "예약 발매 일정 및 방법 안내",
      "운행 계획 변경 시 사전 안내",
      "홈페이지/앱에서 시간표 확인 방법 안내"
    ]
  },
  {
    category: "환불관련문의",
    keywords: ["환불", "취소", "반환", "환급", "결제취소", "승차권취소", "환불수수료"],
    responseGuidelines: [
      "환불 규정 및 수수료 안내: 출발 전 3시간 전까지 400원, 3시간 이내 5%, 출발 후 15%",
      "환불 처리 소요 기간 안내 (카드: 3-5영업일)",
      "환불 신청 방법: 앱/홈페이지 또는 역창구",
      "특수 상황(열차 지연 등) 시 수수료 면제 안내"
    ]
  },
  {
    category: "수수료관련문의",
    keywords: ["수수료", "취소수수료", "변경수수료", "위약금", "수수료면제"],
    responseGuidelines: [
      "수수료 산정 기준 명확히 안내",
      "수수료율: 출발 전 3시간 전 400원, 3시간 이내 5%, 출발 후 15%",
      "수수료 면제 조건 안내",
      "수수료 발생 이유 설명"
    ]
  },
  {
    category: "정기/회수승차권",
    keywords: ["정기권", "회수권", "정기승차권", "회수승차권", "10회권", "30회권", "유효기간"],
    responseGuidelines: [
      "정기권/회수권 구매 방법 안내",
      "유효기간 및 사용 조건 설명",
      "잔여 횟수 확인 방법 안내",
      "정기권 종류별 할인율 안내"
    ]
  },
  {
    category: "다량환불/매크로",
    keywords: ["다량", "매크로", "대량예약", "대량취소", "자동예약", "프로그램"],
    responseGuidelines: [
      "부정예약 방지 정책 설명",
      "정상적인 예약 방법 안내",
      "다량 환불 시 처리 절차 설명",
      "매크로 프로그램 사용 금지 안내"
    ]
  },
  {
    category: "회원제도관련문의",
    keywords: ["회원", "회원가입", "회원탈퇴", "비밀번호", "아이디", "휴면", "본인인증", "마일리지"],
    responseGuidelines: [
      "회원가입/탈퇴 방법 안내",
      "비밀번호 재설정 방법 안내",
      "휴면 해제 절차 안내",
      "마일리지 적립/사용 방법 안내"
    ]
  },
  {
    category: "선물하기관련문의",
    keywords: ["선물", "선물하기", "승차권선물", "선물받기", "선물취소"],
    responseGuidelines: [
      "선물하기 서비스 이용 방법 안내",
      "선물 승차권 수령 방법 안내",
      "선물 취소/환불 절차 안내",
      "선물하기 제한 사항 안내"
    ]
  },
  {
    category: "예약대기문의",
    keywords: ["예약대기", "대기", "대기번호", "대기취소", "대기순번", "좌석대기"],
    responseGuidelines: [
      "예약대기 서비스 설명",
      "대기 순번 확인 방법 안내",
      "좌석 배정 시 알림 방법 안내",
      "대기 취소 방법 안내"
    ]
  },
  {
    category: "지연교통비문의",
    keywords: ["지연교통비", "교통비", "배상", "보상", "지연보상", "택시비"],
    responseGuidelines: [
      "지연교통비 지급 기준 안내 (20분 이상 지연 시)",
      "지연교통비 신청 방법 안내",
      "필요 서류 안내",
      "처리 기간 안내"
    ]
  },
  {
    category: "할인관련문의",
    keywords: ["할인", "할인율", "청소년할인", "경로할인", "장애인할인", "단체할인", "조기예매할인"],
    responseGuidelines: [
      "할인 종류 및 할인율 안내",
      "할인 적용 조건 설명",
      "할인 증빙 서류 안내",
      "중복 할인 가능 여부 안내"
    ]
  },
  {
    category: "결제관련문의",
    keywords: ["결제", "카드결제", "간편결제", "결제오류", "결제실패", "결제수단", "현금영수증"],
    responseGuidelines: [
      "결제 방법 종류 안내",
      "결제 오류 시 해결 방법 안내",
      "결제 취소 처리 기간 안내",
      "현금영수증 발급 방법 안내"
    ]
  },
  {
    category: "무임승차/부가운임",
    keywords: ["무임", "부가운임", "추가운임", "부정승차", "무임승차", "벌금"],
    responseGuidelines: [
      "무임승차 관련 규정 안내",
      "부가운임 산정 기준 설명",
      "부정승차 시 처리 절차 안내",
      "정당한 승차권 소지 중요성 안내"
    ]
  }
];

// ============================================================
// 영업기획처 프롬프트 설정 (15개 VOC 카테고리)
// ============================================================
export const SALES_PLANNING_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "영업기획처",
  SALES_PLANNING_CATEGORIES,
  [
    "환불", "취소", "변경", "할인", "청소년", "경로", "장애인", "요금", "운임",
    "정기권", "회수권", "마일리지", "쿠폰", "공공할인", "다자녀", "임산부",
    "예약대기", "선물하기", "수수료", "결제", "카드", "현금영수증"
  ],
  "02-6484-XXXX"
);

// ============================================================
// 영업운영처 프롬프트 설정
// ============================================================
const SALES_OPERATION_CATEGORIES: CategoryPrompt[] = [
  {
    category: "특실서비스",
    keywords: ["특실", "VIP", "음료", "간식", "담요", "서비스"],
    responseGuidelines: [
      "특실 서비스 내용 안내",
      "서비스 개선 노력 약속",
      "고객 의견 적극 반영 안내"
    ]
  },
  {
    category: "승무원응대",
    keywords: ["승무원", "직원", "친절", "불친절", "응대", "태도"],
    responseGuidelines: [
      "친절 서비스 강화 약속",
      "불친절 시 사과 및 교육 강화 안내",
      "칭찬 시 감사 인사 및 격려 전달"
    ]
  }
];

export const SALES_OPERATION_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "영업운영처",
  SALES_OPERATION_CATEGORIES,
  ["특실", "서비스", "물", "간식", "담요", "좌석안내", "승무원", "칭찬", "응대"]
);

// ============================================================
// 고객홍보처 프롬프트 설정
// ============================================================
const CUSTOMER_PR_CATEGORIES: CategoryPrompt[] = [
  {
    category: "지연배상",
    keywords: ["지연", "배상", "보상", "지연보상"],
    responseGuidelines: [
      "지연 배상 기준 안내 (20분 이상 지연 시)",
      "배상 신청 방법 안내",
      "처리 기간 안내"
    ]
  },
  {
    category: "홍보/이벤트",
    keywords: ["이벤트", "홍보", "프로모션", "경품"],
    responseGuidelines: [
      "진행 중인 이벤트 안내",
      "이벤트 참여 방법 안내",
      "당첨자 발표 일정 안내"
    ]
  }
];

export const CUSTOMER_PR_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "고객홍보처",
  CUSTOMER_PR_CATEGORIES,
  ["지연", "배상", "보상", "안내방송", "홍보", "이벤트", "일반민원", "문의"]
);

// ============================================================
// 디지털혁신처 프롬프트 설정
// ============================================================
const DIGITAL_INNOVATION_CATEGORIES: CategoryPrompt[] = [
  {
    category: "앱/홈페이지",
    keywords: ["앱", "어플", "홈페이지", "모바일", "웹사이트"],
    responseGuidelines: [
      "앱 버전 확인 및 업데이트 안내",
      "홈페이지 이용 방법 안내",
      "오류 발생 시 해결 방법 안내"
    ]
  },
  {
    category: "로그인/회원",
    keywords: ["로그인", "회원가입", "비밀번호", "휴면", "본인인증"],
    responseGuidelines: [
      "로그인 오류 해결 방법 안내",
      "비밀번호 재설정 방법 안내",
      "휴면 해제 절차 안내"
    ]
  }
];

export const DIGITAL_INNOVATION_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "디지털혁신처",
  DIGITAL_INNOVATION_CATEGORIES,
  ["앱", "어플", "홈페이지", "로그인", "회원가입", "비밀번호", "휴면", "결제오류", "시스템"]
);

// ============================================================
// 차량기술처 프롬프트 설정
// ============================================================
const VEHICLE_TECH_CATEGORIES: CategoryPrompt[] = [
  {
    category: "차량시설",
    keywords: ["좌석", "의자", "고장", "소음", "진동", "에어컨", "냉방", "난방", "콘센트"],
    responseGuidelines: [
      "시설 점검 및 수리 조치 안내",
      "고객 불편에 대한 사과 표현",
      "신속한 조치 약속"
    ]
  }
];

export const VEHICLE_TECH_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "차량기술처",
  VEHICLE_TECH_CATEGORIES,
  ["차량", "객차", "의자", "좌석", "고장", "소음", "진동", "에어컨", "냉방", "난방", "콘센트"]
);

// ============================================================
// 승무처 프롬프트 설정
// ============================================================
const CREW_CATEGORIES: CategoryPrompt[] = [
  {
    category: "운행관련",
    keywords: ["지연", "운행", "안내", "배차", "시간표", "증편", "막차", "첫차"],
    responseGuidelines: [
      "열차 운행 현황 안내",
      "지연 시 사과 및 사유 설명",
      "정시운행 노력 약속"
    ]
  }
];

export const CREW_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "승무처",
  CREW_CATEGORIES,
  ["승무원", "지연", "운행", "안내", "배차", "시간표", "증편", "막차", "첫차"]
);

// ============================================================
// 시설기술처 프롬프트 설정
// ============================================================
const FACILITY_TECH_CATEGORIES: CategoryPrompt[] = [
  {
    category: "역사시설",
    keywords: ["역사", "화장실", "엘리베이터", "에스컬레이터", "청소", "와이파이", "편의시설"],
    responseGuidelines: [
      "시설 점검 및 개선 조치 안내",
      "청결 유지 노력 약속",
      "편의시설 이용 안내"
    ]
  }
];

export const FACILITY_TECH_PROMPT: DepartmentPromptConfig = createDepartmentPrompt(
  "시설기술처",
  FACILITY_TECH_CATEGORIES,
  ["역사", "시설", "냉방", "난방", "청소", "와이파이", "편의시설", "화장실", "엘리베이터"]
);

// 전체 부서 프롬프트 맵
export const DEPARTMENT_PROMPTS: Record<string, DepartmentPromptConfig> = {
  "영업기획처": SALES_PLANNING_PROMPT,
  "영업운영처": SALES_OPERATION_PROMPT,
  "고객홍보처": CUSTOMER_PR_PROMPT,
  "디지털혁신처": DIGITAL_INNOVATION_PROMPT,
  "차량기술처": VEHICLE_TECH_PROMPT,
  "승무처": CREW_PROMPT,
  "시설기술처": FACILITY_TECH_PROMPT
};

// 기본 프롬프트 (부서 미지정 시)
export const DEFAULT_PROMPT: DepartmentPromptConfig = {
  department: "고객센터",
  greeting: "안녕하십니까, 고객님. AI-PMP 고객센터 담당자입니다.",
  closing: "더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.",
  signature: "AI-PMP 고객센터 [담당자명] 드림",
  categories: [],
  keywords: []
};

/**
 * 부서별 프롬프트 조회
 */
export function getDepartmentPrompt(department: string): DepartmentPromptConfig {
  return DEPARTMENT_PROMPTS[department] || DEFAULT_PROMPT;
}

/**
 * 카테고리별 응답 가이드라인 조회
 */
export function getCategoryGuidelines(department: string, category: string): string[] {
  const deptPrompt = getDepartmentPrompt(department);
  const categoryPrompt = deptPrompt.categories.find(c => 
    c.category === category || c.keywords.some(k => category.includes(k))
  );
  return categoryPrompt?.responseGuidelines || [];
}

/**
 * 카테고리 키워드 매칭
 */
export function matchCategory(department: string, content: string): CategoryPrompt | undefined {
  const deptPrompt = getDepartmentPrompt(department);
  
  for (const cat of deptPrompt.categories) {
    for (const keyword of cat.keywords) {
      if (content.includes(keyword)) {
        return cat;
      }
    }
  }
  return undefined;
}

/**
 * 표준화된 응답 형식 생성
 */
export function generateStandardResponseFormat(
  department: string,
  inquirySummary: string,
  responseBody: string
): string {
  const prompt = getDepartmentPrompt(department);
  
  return `${prompt.greeting}
문의주신 내용은 [${inquirySummary}]으로 이해하였으며, 다음과 같이 답변 드립니다.

${responseBody}

${prompt.closing}

${prompt.signature}`;
}
