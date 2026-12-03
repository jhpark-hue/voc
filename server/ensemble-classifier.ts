/**
 * V3 Ensemble Department Classifier
 * keyword(0.3) + embedding(0.4) + ml(0.3) 가중치 앙상블로 부서를 결정합니다.
 * 기존 3단계 체인(threshold 기반) → 가중치 기반 병렬 앙상블로 교체.
 */

export interface EnsembleResult {
  department: string;
  score: number;
  confidence: number;
  breakdown: {
    keyword: number;
    embedding: number;
    ml: number;
  };
  topCandidates: Array<{ department: string; score: number }>;
  method: 'ensemble' | 'keyword_dominant' | 'embedding_dominant' | 'fallback';
}

// 앙상블 가중치 (합계 = 1.0)
const WEIGHTS = { keyword: 0.30, embedding: 0.40, ml: 0.30 };

// 부서별 핵심 키워드 맵 (점수: primary=1.0, secondary=0.6, tertiary=0.3)
const DEPT_KEYWORDS: Record<string, { p: string[]; s: string[]; t?: string[] }> = {
  '영업기획처': {
    p: ['할인', '요금', '운임', '정기권', '회수권', '청소년할인', '경로할인', '장애인할인'],
    s: ['혜택', '할인율', '우대', '임산부', '다자녀', '공공할인'],
    t: ['결제', '가격', '비용'],
  },
  '영업운영처': {
    p: ['예약', '예매', '좌석', '승차권', '매진', '대기', '예약대기'],
    s: ['기차표', '표구매', '역창구', '발권', '자리', '좌석변경'],
    t: ['예약확인', '시간표'],
  },
  '고객홍보처': {
    p: ['민원', '불만', '건의', '칭찬', '제안', '홍보', '이벤트', '보상', '배상'],
    s: ['지연배상', '지연교통비', '안내방송', '공지', '광고', '캠페인'],
    t: ['고객의소리', 'VOC', '피드백', '의견', '일반문의'],
  },
  '디지털혁신처': {
    p: ['앱', '앱오류', '홈페이지', '로그인', '회원가입', '비밀번호', '아이디'],
    s: ['마일리지', '포인트', '휴면', '앱결제', '시스템'],
    t: ['QR', '모바일', '디지털'],
  },
  '수송운영처': {
    p: ['열차운행', '운행취소', '증차', '배차', '운행시간'],
    s: ['시간표', '운행구간', '운행조정', '임시열차'],
    t: ['배차간격', '운행정보'],
  },
  '안전경영처': {
    p: ['안전', '위험', '사고', '비상', '긴급'],
    s: ['안전관리', '안전점검', '비상상황', '위험신고'],
    t: ['화재', '부상', '안전사고'],
  },
  '승무처': {
    p: ['승무원', '직원', '기관사', '서비스', '친절', '불친절'],
    s: ['안내방송', '객실', '탑승', '차내서비스'],
    t: ['승객응대', '서비스태도'],
  },
  '시설기술처': {
    p: ['화장실', '시설', '역사', '엘리베이터', '에스컬레이터', '냉방', '난방'],
    s: ['역구내', '편의시설', '주차장', '수유실'],
    t: ['청결', '고장', '시설물'],
  },
  '차량기술처': {
    p: ['열차고장', '차량결함', '소음', '진동', '좌석고장'],
    s: ['차량점검', '객차', '좌석불량'],
    t: ['차량상태', '내부시설'],
  },
  '수서역': {
    p: ['수서역', '수서'],
    s: ['수서역시설', '수서역승무원', '수서역직원'],
    t: [],
  },
  '동탄역': {
    p: ['동탄역', '동탄'],
    s: ['동탄역시설', '동탄역안내'],
    t: [],
  },
  '평택지제역': {
    p: ['평택지제역', '평택지제', '지제역'],
    s: ['평택지제역시설'],
    t: [],
  },
  '산업재난안전처': {
    p: ['재난', '산업재해', '재해', '직업병'],
    s: ['자연재해', '재난대응', '산업안전'],
    t: ['위기관리'],
  },
  '재무계약처': {
    p: ['계약', '재무', '회계', '예산'],
    s: ['구매계약', '용역계약', '입찰'],
    t: ['낙찰', '계약서'],
  },
  '인재경영처': {
    p: ['채용', '인사', '직원채용', '입사지원'],
    s: ['임직원', '채용절차', '근무'],
    t: ['인력', 'HR'],
  },
};

/**
 * 키워드 기반 부서별 점수 계산 (0~1)
 */
export function computeKeywordScores(content: string): Record<string, number> {
  const scores: Record<string, number> = {};

  for (const [dept, kws] of Object.entries(DEPT_KEYWORDS)) {
    let score = 0;
    let maxScore = 0;

    for (const kw of kws.p) {
      maxScore += 1.0;
      if (content.includes(kw)) score += 1.0;
    }
    for (const kw of kws.s) {
      maxScore += 0.6;
      if (content.includes(kw)) score += 0.6;
    }
    for (const kw of (kws.t ?? [])) {
      maxScore += 0.3;
      if (content.includes(kw)) score += 0.3;
    }

    scores[dept] = maxScore > 0 ? score / maxScore : 0;
  }

  return scores;
}

/**
 * Milvus/폴백 벡터 검색 결과를 부서별 점수로 변환
 */
export function convertVectorResultsToScores(
  vectorResults: Array<{ department: string; score?: number; similarity?: number }>
): Record<string, number> {
  const scores: Record<string, number> = {};
  const counted: Record<string, number> = {};

  for (const result of vectorResults) {
    const dept = result.department;
    if (!dept) continue;
    const sim = result.score ?? result.similarity ?? 0.5;
    scores[dept] = (scores[dept] ?? 0) + sim;
    counted[dept] = (counted[dept] ?? 0) + 1;
  }

  // 평균화 후 정규화
  const maxScore = Math.max(1, ...Object.values(scores));
  for (const dept of Object.keys(scores)) {
    scores[dept] = scores[dept] / counted[dept] / maxScore;
  }

  return scores;
}

/**
 * ML 분류기 결과(확률 맵)를 점수로 변환
 */
export function convertMLResultsToScores(
  mlResult: { department: string; confidence: number } | null
): Record<string, number> {
  if (!mlResult) return {};
  return { [mlResult.department]: mlResult.confidence };
}

/**
 * 앙상블 결합: keyword(0.3) + embedding(0.4) + ml(0.3)
 */
export function ensembleCombine(
  keywordScores: Record<string, number>,
  embeddingScores: Record<string, number>,
  mlScores: Record<string, number>
): EnsembleResult {
  const allDepts = new Set([
    ...Object.keys(keywordScores),
    ...Object.keys(embeddingScores),
    ...Object.keys(mlScores),
  ]);

  const combined: Record<string, number> = {};

  for (const dept of allDepts) {
    combined[dept] =
      WEIGHTS.keyword * (keywordScores[dept] ?? 0) +
      WEIGHTS.embedding * (embeddingScores[dept] ?? 0) +
      WEIGHTS.ml * (mlScores[dept] ?? 0);
  }

  if (Object.keys(combined).length === 0) {
    return {
      department: '영업기획처',
      score: 0,
      confidence: 0.1,
      breakdown: { keyword: 0, embedding: 0, ml: 0 },
      topCandidates: [],
      method: 'fallback',
    };
  }

  const sorted = Object.entries(combined).sort((a, b) => b[1] - a[1]);
  const [bestDept, bestScore] = sorted[0];

  // 신뢰도: 1위와 2위의 점수 차이로 판단
  const secondScore = sorted[1]?.[1] ?? 0;
  const gap = bestScore - secondScore;
  const confidence = Math.min(0.99, bestScore * 0.6 + gap * 2);

  // 지배적인 방법 감지
  const kScore = keywordScores[bestDept] ?? 0;
  const eScore = embeddingScores[bestDept] ?? 0;
  const mScore = mlScores[bestDept] ?? 0;

  let method: EnsembleResult['method'] = 'ensemble';
  if (kScore > 0.8 && kScore > eScore * 1.5) method = 'keyword_dominant';
  else if (eScore > 0.8 && eScore > kScore * 1.5) method = 'embedding_dominant';

  return {
    department: bestDept,
    score: bestScore,
    confidence,
    breakdown: {
      keyword: kScore,
      embedding: eScore,
      ml: mScore,
    },
    topCandidates: sorted.slice(0, 5).map(([d, s]) => ({ department: d, score: s })),
    method,
  };
}

/**
 * 전체 앙상블 분류 실행 (외부에서 각 점수를 받아 결합)
 */
export function classifyDepartmentEnsemble(
  content: string,
  vectorResults: Array<{ department: string; score?: number; similarity?: number }> = [],
  mlResult: { department: string; confidence: number } | null = null
): EnsembleResult {
  const keywordScores = computeKeywordScores(content);
  const embeddingScores = convertVectorResultsToScores(vectorResults);
  const mlScores = convertMLResultsToScores(mlResult);

  return ensembleCombine(keywordScores, embeddingScores, mlScores);
}
