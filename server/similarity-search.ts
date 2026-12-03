// 유사도 검색 엔진
import { type ResponseTemplate } from "@shared/schema";

// 간단한 텍스트 임베딩 생성 (한국어 최적화)
export function generateTextEmbedding(text: string, dimension: number = 384): number[] {
  const cleanText = text.toLowerCase()
    .replace(/[^\w\s가-힣]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  
  const words = cleanText.split(' ').filter(word => word.length > 1);
  const embedding = new Array(dimension).fill(0);
  
  // AI-PMP VOC 키워드 가중치
  const koreanKeywords: Record<string, number> = {
    // 승차권/예약 관련
    '승차권': 8, '예약': 7, '좌석': 6, '열차': 5, '정기권': 8, '회수권': 8,
    // 환불/취소 관련
    '환불': 9, '취소': 8, '반환': 7, '수수료': 8, '결제': 7,
    // 지연/운행 관련
    '지연': 9, '연착': 8, '도착지연': 9, '운행': 6, '배차': 7, '증차': 7,
    // 할인 관련
    '할인': 8, '청소년': 7, '경로': 7, '장애인': 7, '다자녀': 7, '임산부': 7, '공공할인': 9,
    // 회원/서비스 관련
    '회원': 6, '마일리지': 7, '비밀번호': 6, '휴면': 6, '가입': 5,
    // 기타
    '문의': 5, '안내': 4, '고객': 4, 'ai-pmp': 8,
    '지연교통비': 9, '보상': 7, '배상': 7, '카드': 5, '간편결제': 6
  };
  
  words.forEach((word, index) => {
    const weight = koreanKeywords[word] || 1;
    const hash = simpleHash(word);
    const positions = [
      Math.abs(hash) % dimension,
      Math.abs(hash * 7) % dimension,
      Math.abs(hash * 13) % dimension
    ];
    
    positions.forEach(pos => {
      embedding[pos] += weight / (index + 1); // 단어 위치 가중치
    });
  });
  
  // 정규화
  const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
  if (magnitude > 0) {
    for (let i = 0; i < embedding.length; i++) {
      embedding[i] /= magnitude;
    }
  }
  
  return embedding;
}

// 코사인 유사도 계산
export function cosineSimilarity(vec1: number[], vec2: number[]): number {
  if (vec1.length !== vec2.length) return 0;
  
  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;
  
  for (let i = 0; i < vec1.length; i++) {
    dotProduct += vec1[i] * vec2[i];
    norm1 += vec1[i] * vec1[i];
    norm2 += vec2[i] * vec2[i];
  }
  
  const magnitude1 = Math.sqrt(norm1);
  const magnitude2 = Math.sqrt(norm2);
  
  if (magnitude1 === 0 || magnitude2 === 0) return 0;
  
  return dotProduct / (magnitude1 * magnitude2);
}

// 유사 답변 템플릿 검색
export function findSimilarTemplates(
  queryText: string,
  templates: ResponseTemplate[],
  department?: string,
  limit: number = 3
): Array<ResponseTemplate & { similarity: number }> {
  const queryEmbedding = generateTextEmbedding(queryText);
  
  // 부서 필터링
  const filteredTemplates = department 
    ? templates.filter(t => t.department === department)
    : templates;
  
  // 유사도 계산
  const results = filteredTemplates.map(template => {
    const templateEmbedding = template.embedding || generateTextEmbedding(template.inquiryContent);
    const similarity = cosineSimilarity(queryEmbedding, templateEmbedding);
    
    return {
      ...template,
      similarity
    };
  });
  
  // 유사도 순으로 정렬하고 상위 결과 반환
  return results
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit)
    .filter(result => result.similarity > 0.1); // 최소 유사도 임계값
}

// 키워드 기반 추가 필터링
export function enhanceWithKeywordMatching(
  queryText: string,
  results: Array<ResponseTemplate & { similarity: number }>
): Array<ResponseTemplate & { similarity: number; keywordScore: number }> {
  const queryWords = queryText.toLowerCase().split(/\s+/);
  
  return results.map(result => {
    let keywordScore = 0;
    const templateKeywords = result.keywords || [];
    
    queryWords.forEach(word => {
      templateKeywords.forEach(keyword => {
        if (keyword.includes(word) || word.includes(keyword)) {
          keywordScore += 1;
        }
      });
    });
    
    // 키워드 점수를 정규화 (0-1)
    const normalizedKeywordScore = Math.min(keywordScore / Math.max(queryWords.length, 1), 1);
    
    return {
      ...result,
      keywordScore: normalizedKeywordScore,
      // 유사도와 키워드 점수를 결합 (유사도 70%, 키워드 30%)
      similarity: result.similarity * 0.7 + normalizedKeywordScore * 0.3
    };
  }).sort((a, b) => b.similarity - a.similarity);
}

function simpleHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return hash;
}

// 답변 템플릿을 실제 답변으로 변환
export function adaptTemplateToQuery(
  template: ResponseTemplate,
  queryText: string,
  department: string
): string {
  let adaptedResponse = template.responseContent;
  
  // 부서명 교체
  if (department !== template.department) {
    adaptedResponse = adaptedResponse.replace(
      new RegExp(template.department, 'g'),
      department
    );
  }
  
  // 문의 내용 요약 생성
  const querySummary = queryText.length > 100 
    ? `"${queryText.substring(0, 100)}..."` 
    : `"${queryText}"`;
  
  // 원본 문의 내용을 새로운 문의 내용으로 교체
  const originalInquiry = template.inquiryContent.length > 100
    ? `"${template.inquiryContent.substring(0, 100)}..."`
    : `"${template.inquiryContent}"`;
  
  adaptedResponse = adaptedResponse.replace(
    originalInquiry,
    querySummary
  );
  
  return adaptedResponse;
}