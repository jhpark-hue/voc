/**
 * V3 Hybrid Search: BM25 + Vector + Dynamic Top-K
 * CPU 환경에서 recall을 높이기 위해 BM25 키워드 검색과 벡터 검색을 결합합니다.
 */

import type { QuestionTypeResult } from './question-type-classifier';

// BM25 파라미터
const BM25_K1 = 1.5;
const BM25_B = 0.75;

interface BM25Doc {
  id: string;
  tokens: string[];
  department: string;
  content: string;
  response?: string;
  rawScore?: number;
}

interface SearchResult {
  id: string;
  department: string;
  content: string;
  response?: string;
  bm25Score: number;
  vectorScore: number;
  hybridScore: number;
}

// 인메모리 BM25 인덱스
class BM25Index {
  private docs: BM25Doc[] = [];
  private df: Map<string, number> = new Map();    // document frequency
  private idf: Map<string, number> = new Map();   // inverse document frequency
  private avgdl = 0;

  /**
   * 간단한 한국어 토크나이저 (형태소 단위가 아닌 어절 + n-gram)
   */
  tokenize(text: string): string[] {
    const cleaned = text
      .replace(/[^\uAC00-\uD7A3\u0041-\u007A\u0030-\u0039\s]/g, ' ')
      .toLowerCase();

    const words = cleaned.split(/\s+/).filter(w => w.length >= 2);

    // bigram 추가 (한국어 문맥 향상)
    const bigrams: string[] = [];
    for (let i = 0; i < words.length - 1; i++) {
      bigrams.push(words[i] + words[i + 1]);
    }

    return [...words, ...bigrams];
  }

  /**
   * 문서 색인
   */
  index(documents: Array<{ id: string; content: string; department: string; response?: string }>) {
    this.docs = documents.map(doc => ({
      id: doc.id,
      tokens: this.tokenize(doc.content),
      department: doc.department,
      content: doc.content,
      response: doc.response,
    }));

    // DF 계산
    this.df.clear();
    for (const doc of this.docs) {
      const uniq = new Set(doc.tokens);
      for (const token of uniq) {
        this.df.set(token, (this.df.get(token) ?? 0) + 1);
      }
    }

    // IDF 계산
    const N = this.docs.length;
    for (const [term, df] of this.df) {
      this.idf.set(term, Math.log((N - df + 0.5) / (df + 0.5) + 1));
    }

    // 평균 문서 길이
    this.avgdl = this.docs.reduce((sum, d) => sum + d.tokens.length, 0) / Math.max(1, N);

    console.log(`[hybrid-search] BM25 index built: ${N} documents, avgdl=${this.avgdl.toFixed(1)}`);
  }

  /**
   * BM25 검색
   */
  search(query: string, topK: number): Array<BM25Doc & { bm25Score: number }> {
    if (this.docs.length === 0) return [];

    const qTokens = this.tokenize(query);
    const scores: Map<number, number> = new Map();

    for (const qToken of qTokens) {
      const idf = this.idf.get(qToken) ?? 0;
      if (idf === 0) continue;

      for (let i = 0; i < this.docs.length; i++) {
        const doc = this.docs[i];
        const tf = doc.tokens.filter(t => t === qToken).length;
        if (tf === 0) continue;

        const dl = doc.tokens.length;
        const score = idf * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * dl / this.avgdl));
        scores.set(i, (scores.get(i) ?? 0) + score);
      }
    }

    const sorted = Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, topK);

    return sorted.map(([idx, score]) => ({
      ...this.docs[idx],
      bm25Score: score,
    }));
  }

  get size() {
    return this.docs.length;
  }
}

// 싱글톤 BM25 인덱스
export const bm25Index = new BM25Index();

/**
 * Dynamic Top-K: 질문 유형과 길이에 따라 Top-K 결정
 */
export function computeDynamicTopK(
  query: string,
  questionType?: QuestionTypeResult | null
): number {
  // 질문 유형 기반
  if (questionType) return questionType.dynamicTopK;

  // 텍스트 길이 기반 fallback
  const len = query.trim().length;
  if (len < 30) return 3;
  if (len < 100) return 5;
  return 8;
}

/**
 * BM25 점수 정규화 (0~1)
 */
function normalizeBM25Scores(results: Array<{ bm25Score: number }>): void {
  const max = Math.max(1, ...results.map(r => r.bm25Score));
  for (const r of results) {
    r.bm25Score = r.bm25Score / max;
  }
}

/**
 * 하이브리드 검색: BM25 + Vector 결합
 * - BM25 결과: 40%
 * - Vector 결과: 60%
 */
export function hybridMerge(
  bm25Results: Array<{ id: string; department: string; content: string; response?: string; bm25Score: number }>,
  vectorResults: Array<{ id?: string; department: string; content?: string; response?: string; score?: number; similarity?: number }>,
  topK: number
): SearchResult[] {
  const merged: Map<string, SearchResult> = new Map();

  // BM25 점수 정규화
  normalizeBM25Scores(bm25Results);

  // BM25 결과 삽입
  for (const r of bm25Results) {
    merged.set(r.id, {
      id: r.id,
      department: r.department,
      content: r.content,
      response: r.response,
      bm25Score: r.bm25Score,
      vectorScore: 0,
      hybridScore: 0,
    });
  }

  // Vector 결과 병합
  for (const r of vectorResults) {
    const id = r.id ?? `vec_${r.department}_${r.content?.slice(0, 20) ?? ''}`;
    const vScore = r.score ?? r.similarity ?? 0;

    if (merged.has(id)) {
      merged.get(id)!.vectorScore = vScore;
    } else {
      merged.set(id, {
        id,
        department: r.department,
        content: r.content ?? '',
        response: r.response,
        bm25Score: 0,
        vectorScore: vScore,
        hybridScore: 0,
      });
    }
  }

  // 하이브리드 점수 계산
  for (const result of merged.values()) {
    result.hybridScore = 0.4 * result.bm25Score + 0.6 * result.vectorScore;
  }

  return Array.from(merged.values())
    .sort((a, b) => b.hybridScore - a.hybridScore)
    .slice(0, topK);
}

/**
 * BM25 인덱스를 VOC 학습 데이터로 초기화
 */
export function initBM25FromVocData(
  vocData: Array<{ id: string; content: string; department: string; response?: string }>
) {
  if (vocData.length === 0) {
    console.log('[hybrid-search] No VOC data for BM25 indexing');
    return;
  }

  bm25Index.index(vocData);
  console.log(`[hybrid-search] BM25 index initialized with ${vocData.length} VOC documents`);
}

/**
 * BM25 단독 검색
 */
export function bm25Search(query: string, topK: number) {
  return bm25Index.search(query, topK);
}
