/**
 * V3 Question Type Pre-Classifier
 * 민원을 처리 전에 유형으로 분류하여 답변 전략과 Dynamic Top-K를 결정합니다.
 */

export type QuestionType =
  | 'refund'
  | 'delay'
  | 'complaint'
  | 'suggestion'
  | 'compliment'
  | 'reservation'
  | 'discount'
  | 'membership'
  | 'safety'
  | 'inquiry';

export interface QuestionTypeResult {
  type: QuestionType;
  label: string;
  confidence: number;
  strategy: 'template_first' | 'rag_first' | 'llm_first';
  dynamicTopK: number;
  requiresApology: boolean;
  requiresPolicy: boolean;
}

// 유형별 키워드 정의 (우선순위 순)
const TYPE_RULES: Array<{
  type: QuestionType;
  label: string;
  primary: string[];
  secondary: string[];
  weight: number;
  strategy: QuestionTypeResult['strategy'];
  topK: number;
  requiresApology: boolean;
  requiresPolicy: boolean;
}> = [
  {
    type: 'suggestion',
    label: '서비스 개선 제안',
    primary: ['제안', '건의', '아이디어', '개선안', '개선해', '개선되', 'UI', 'UX', '재구성', '재설계'],
    secondary: ['디자인', '폰트', '글씨', '색깔', '접근성', '시니어', '고령층', '불편을 해소', '인터페이스'],
    weight: 10,
    strategy: 'template_first',
    topK: 5,
    requiresApology: false,
    requiresPolicy: false,
  },
  {
    type: 'compliment',
    label: '칭찬/감사',
    primary: ['칭찬', '감사', '훌륭', '고맙', '최고', '만족'],
    secondary: ['친절', '잘 해주셨', '덕분에', '감동'],
    weight: 10,
    strategy: 'template_first',
    topK: 3,
    requiresApology: false,
    requiresPolicy: false,
  },
  {
    type: 'refund',
    label: '환불/취소 문의',
    primary: ['환불', '취소', '반환', '취소수수료', '환불신청'],
    secondary: ['취소하고', '환불받', '수수료', '반환요청'],
    weight: 9,
    strategy: 'rag_first',
    topK: 5,
    requiresApology: false,
    requiresPolicy: true,
  },
  {
    type: 'delay',
    label: '열차 지연 불편',
    primary: ['지연', '연착', '지연보상', '지연교통비', '늦게'],
    secondary: ['지각', '지연증명', '연착증명', '도착 지연'],
    weight: 9,
    strategy: 'rag_first',
    topK: 6,
    requiresApology: true,
    requiresPolicy: true,
  },
  {
    type: 'complaint',
    label: '서비스 불만',
    primary: ['불만', '항의', '화가', '분노', '불쾌', '최악'],
    secondary: ['불편', '문제가 있', '엉망', '실망', '짜증', '기가 막혀'],
    weight: 8,
    strategy: 'rag_first',
    topK: 8,
    requiresApology: true,
    requiresPolicy: false,
  },
  {
    type: 'safety',
    label: '안전/비상 신고',
    primary: ['위험', '사고', '비상', '긴급', '안전'],
    secondary: ['부상', '화재', '쓰러', '신고'],
    weight: 10,
    strategy: 'template_first',
    topK: 3,
    requiresApology: true,
    requiresPolicy: true,
  },
  {
    type: 'discount',
    label: '할인/요금 문의',
    primary: ['할인', '요금', '혜택', '청소년할인', '경로할인', '장애인'],
    secondary: ['다자녀', '임산부', '공공할인', '운임', '가격'],
    weight: 7,
    strategy: 'rag_first',
    topK: 5,
    requiresApology: false,
    requiresPolicy: true,
  },
  {
    type: 'membership',
    label: '회원/앱 문의',
    primary: ['회원가입', '비밀번호', '로그인', '앱오류', '휴면'],
    secondary: ['마일리지', '포인트', '회원정보', '아이디', '앱'],
    weight: 7,
    strategy: 'rag_first',
    topK: 4,
    requiresApology: false,
    requiresPolicy: true,
  },
  {
    type: 'reservation',
    label: '예약/예매 문의',
    primary: ['예약', '예매', '좌석', '승차권'],
    secondary: ['기차표', '역창구', '매진', '자리'],
    weight: 6,
    strategy: 'rag_first',
    topK: 5,
    requiresApology: false,
    requiresPolicy: true,
  },
];

const DEFAULT_RESULT: QuestionTypeResult = {
  type: 'inquiry',
  label: '일반 문의',
  confidence: 0.4,
  strategy: 'rag_first',
  dynamicTopK: 5,
  requiresApology: false,
  requiresPolicy: false,
};

/**
 * 민원 텍스트를 분석하여 질문 유형, 전략, Dynamic Top-K를 반환합니다.
 */
export function classifyQuestionType(content: string): QuestionTypeResult {
  if (!content || content.trim().length === 0) return DEFAULT_RESULT;

  const scores: Map<QuestionType, number> = new Map();

  for (const rule of TYPE_RULES) {
    let score = 0;

    for (const kw of rule.primary) {
      if (content.includes(kw)) score += rule.weight;
    }
    for (const kw of rule.secondary) {
      if (content.includes(kw)) score += rule.weight * 0.5;
    }

    if (score > 0) scores.set(rule.type, score);
  }

  if (scores.size === 0) return DEFAULT_RESULT;

  // 최고 점수 유형 선택
  let bestType: QuestionType = 'inquiry';
  let bestScore = 0;
  for (const [type, score] of scores) {
    if (score > bestScore) {
      bestScore = score;
      bestType = type;
    }
  }

  const rule = TYPE_RULES.find(r => r.type === bestType)!;
  const maxPossible = rule.weight * rule.primary.length + rule.weight * 0.5 * rule.secondary.length;
  const confidence = Math.min(0.99, bestScore / maxPossible);

  // 복합 민원이면 Top-K를 늘림
  const isComplex = content.length > 200 || scores.size >= 3;
  const dynamicTopK = isComplex ? Math.min(rule.topK + 3, 10) : rule.topK;

  return {
    type: bestType,
    label: rule.label,
    confidence,
    strategy: rule.strategy,
    dynamicTopK,
    requiresApology: rule.requiresApology,
    requiresPolicy: rule.requiresPolicy,
  };
}
