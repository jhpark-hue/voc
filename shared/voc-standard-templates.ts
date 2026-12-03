/**
 * VOC 표준화 답변 템플릿 시드 데이터
 * 2025년 4월 영업기획처 고객의소리(VOC) 표준화 답변양식 기준
 * 
 * @file shared/voc-standard-templates.ts
 * @description 관리자 답변 템플릿에 등록할 VOC 표준 템플릿 데이터
 */

import { 
  SALES_PLANNING_PROMPT,
  SALES_OPERATION_PROMPT,
  CUSTOMER_PR_PROMPT,
  DIGITAL_INNOVATION_PROMPT,
  VEHICLE_TECH_PROMPT,
  CREW_PROMPT,
  FACILITY_TECH_PROMPT,
  type DepartmentPromptConfig,
  type CategoryPrompt
} from './department-prompts';

export interface VocTemplateData {
  inquiryContent: string;
  department: string;
  responseContent: string;
  category: string;
  keywords: string[];
}

function generateResponseContent(
  config: DepartmentPromptConfig, 
  category: CategoryPrompt
): string {
  const guidelines = category.responseGuidelines.map((g, i) => `${i + 1}. ${g}`).join('\n');
  
  return `${config.greeting}

문의주신 내용은 [${category.category} 관련 문의]로 이해하였으며, 다음과 같이 답변 드립니다.

${guidelines}

${config.closing}

${config.signature}`;
}

function generateTemplatesFromConfig(config: DepartmentPromptConfig): VocTemplateData[] {
  return config.categories.map(category => ({
    inquiryContent: `${category.category} 관련 문의 (키워드: ${category.keywords.slice(0, 5).join(', ')})`,
    department: config.department,
    responseContent: generateResponseContent(config, category),
    category: category.category,
    keywords: category.keywords
  }));
}

export const VOC_STANDARD_TEMPLATES: VocTemplateData[] = [
  ...generateTemplatesFromConfig(SALES_PLANNING_PROMPT),
  ...generateTemplatesFromConfig(SALES_OPERATION_PROMPT),
  ...generateTemplatesFromConfig(CUSTOMER_PR_PROMPT),
  ...generateTemplatesFromConfig(DIGITAL_INNOVATION_PROMPT),
  ...generateTemplatesFromConfig(VEHICLE_TECH_PROMPT),
  ...generateTemplatesFromConfig(CREW_PROMPT),
  ...generateTemplatesFromConfig(FACILITY_TECH_PROMPT),
];

export const VOC_SALES_PLANNING_SAMPLE_TEMPLATES: VocTemplateData[] = [
  {
    inquiryContent: "공공할인 등록 및 신청 방법 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [공공할인 등록 신청]으로 이해하였으며, 다음과 같이 답변 드립니다.

공공할인 등록은 다음 경로로 신청하실 수 있습니다:
AI-PMP 홈페이지 → 로그인 → 회원서비스 → 공공할인 이용신청 → 공공할인 등록

※ 주의사항
- 휴면회원 상태인 경우 정상 전환 후 이용 가능합니다.
- 중복신청은 불가합니다.
- 공공할인 승차권 구매: AI-PMP홈페이지 → 이용안내 → 승차권 이용안내 → 공공할인상품이용안내

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "공공할인상품",
    keywords: ["공공할인", "다자녀", "청소년", "임산부", "한부모", "등록", "신청"]
  },
  {
    inquiryContent: "열차 지연 관련 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [열차 지연 관련 문의]로 이해하였으며, 다음과 같이 답변 드립니다.

금번 열차 지연으로 고객님께 불편을 드려 대단히 죄송합니다.

열차 지연 사유: [해당 사유 안내]
지연 시간: [해당 시간 안내]

AI-PMP는 항상 정시운행을 위해 최선을 다하고 있으며, 향후 유사한 상황이 발생하지 않도록 더욱 노력하겠습니다.

열차 운행정보는 AI-PMP 앱 또는 홈페이지에서 실시간으로 확인하실 수 있습니다.

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "지연관련문의",
    keywords: ["지연", "연착", "도착지연", "출발지연", "운행장애"]
  },
  {
    inquiryContent: "환불 신청 방법 및 수수료 안내 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [환불 신청 및 수수료]로 이해하였으며, 다음과 같이 답변 드립니다.

■ 환불 수수료 안내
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

※ 열차 지연으로 인한 환불 시에는 수수료가 면제됩니다.

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "환불관련문의",
    keywords: ["환불", "취소", "반환", "결제취소", "수수료"]
  },
  {
    inquiryContent: "정기권/회수권 구매 및 이용 방법 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [정기권/회수권 이용]으로 이해하였으며, 다음과 같이 답변 드립니다.

■ 정기권/회수권 종류
- 10회권: 일반운임 대비 10% 할인
- 30회권: 일반운임 대비 15% 할인

■ 구매 방법
- AI-PMP 앱 → 승차권 예약 → 정기권/회수권 선택
- AI-PMP 홈페이지 → 승차권 예약 → 정기권/회수권

■ 유효기간
- 정기권: 구매일로부터 30일
- 회수권: 구매일로부터 60일

■ 잔여 횟수 확인
- AI-PMP 앱 → 마이페이지 → 정기권/회수권 관리

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "정기/회수승차권",
    keywords: ["정기권", "회수권", "10회권", "30회권", "유효기간"]
  },
  {
    inquiryContent: "회원가입/비밀번호 재설정/휴면 해제 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [회원 관련 문의]로 이해하였으며, 다음과 같이 답변 드립니다.

■ 회원가입
- AI-PMP 앱/홈페이지 → 회원가입 → 본인인증 → 정보입력 → 완료

■ 비밀번호 재설정
- AI-PMP 앱/홈페이지 → 로그인 → 비밀번호 찾기 → 본인인증 → 새 비밀번호 설정

■ 휴면 해제
- AI-PMP 앱/홈페이지 → 로그인 시도 → 휴면 해제 안내 → 본인인증 → 해제 완료
- 1년 이상 미이용 시 휴면 상태로 전환됩니다.

■ 마일리지 확인
- AI-PMP 앱 → 마이페이지 → 마일리지 조회/사용

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "회원제도관련문의",
    keywords: ["회원가입", "비밀번호", "휴면", "마일리지", "본인인증"]
  },
  {
    inquiryContent: "지연교통비 신청 방법 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [지연교통비 신청]으로 이해하였으며, 다음과 같이 답변 드립니다.

■ 지연교통비 지급 기준
- 열차 도착이 20분 이상 지연된 경우 지급 대상입니다.

■ 신청 방법
- AI-PMP 홈페이지 → 고객센터 → 지연교통비 신청
- 고객의 소리 게시판을 통한 신청

■ 필요 서류
- 승차권 사본 (또는 예약번호)
- 대체 교통수단 이용 영수증 (택시비 등)

■ 처리 기간
- 신청 후 7~14일 이내 처리

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "지연교통비문의",
    keywords: ["지연교통비", "배상", "보상", "택시비", "지연보상"]
  },
  {
    inquiryContent: "할인 종류 및 적용 조건 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [할인 적용]으로 이해하였으며, 다음과 같이 답변 드립니다.

■ AI-PMP 할인 종류
- 청소년 할인: 만 13세~18세, 일반석 20% 할인
- 경로 할인: 만 65세 이상, 일반석 30% 할인
- 장애인 할인: 장애인증 소지자, 동반 1인 포함 50% 할인
- 조기예매 할인: 출발 14일 전 예매 시 5~10% 할인
- 단체할인: 10인 이상 단체, 15% 할인

■ 할인 적용 방법
- 예매 시 할인 유형 선택
- 탑승 시 해당 증빙서류 지참 필수

■ 중복 할인
- 일부 할인은 중복 적용이 불가합니다.

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "할인관련문의",
    keywords: ["할인", "청소년할인", "경로할인", "장애인할인", "단체할인"]
  },
  {
    inquiryContent: "결제 오류/결제 수단 변경 문의",
    department: "영업기획처",
    responseContent: `안녕하십니까, 고객님. AI-PMP 영업기획처 담당자입니다.

문의주신 내용은 [결제 관련 문의]로 이해하였으며, 다음과 같이 답변 드립니다.

■ 이용 가능한 결제 수단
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
- AI-PMP 홈페이지 → 마이페이지 → 현금영수증 신청

■ 결제 취소 처리 기간
- 카드 결제: 3~5 영업일
- 계좌이체: 2~3 영업일

더 궁금한 점은 AI-PMP고객센터(1800-1472) 혹은 고객의 소리로 남겨주시면 친절히 답변 도와드리겠습니다. 감사합니다.

AI-PMP 영업기획처 담당자 드림`,
    category: "결제관련문의",
    keywords: ["결제", "카드결제", "간편결제", "결제오류", "현금영수증"]
  }
];

export function getAllVocTemplates(): VocTemplateData[] {
  return [
    ...VOC_STANDARD_TEMPLATES,
    ...VOC_SALES_PLANNING_SAMPLE_TEMPLATES
  ];
}

export function getVocTemplatesByDepartment(department: string): VocTemplateData[] {
  return getAllVocTemplates().filter(t => t.department === department);
}
