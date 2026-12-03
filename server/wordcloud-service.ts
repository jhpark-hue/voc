import { spawn } from 'child_process';
import path from 'path';
import type { WordCloudItem, WordCloudResponse } from '@shared/schema';

interface PythonWordCloudOutput {
  terms: Array<{
    term: string;
    score: number;
    frequency: number;
  }>;
  totalDocuments: number;
  error: string | null;
}

/**
 * Python 스크립트를 사용하여 TF-IDF 기반 워드 클라우드 데이터 생성
 */
export async function generateWordCloudWithPython(
  documents: string[],
  maxFeatures: number = 50
): Promise<WordCloudResponse> {
  const startTime = Date.now();

  return new Promise((resolve, reject) => {
    const pythonScript = path.join(process.cwd(), 'ml', 'scripts', 'text_mining_wordcloud.py');
    
    // Python 프로세스 생성
    const pythonProcess = spawn('python3', [pythonScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30000, // 30초 타임아웃
    });

    let stdoutData = '';
    let stderrData = '';

    // stdout 데이터 수집
    pythonProcess.stdout.on('data', (data) => {
      stdoutData += data.toString();
    });

    // stderr 데이터 수집
    pythonProcess.stderr.on('data', (data) => {
      stderrData += data.toString();
    });

    // 프로세스 종료 처리
    pythonProcess.on('close', (code) => {
      if (code !== 0) {
        console.error(`[wordcloud] Python script failed with code ${code}`);
        console.error(`[wordcloud] stderr: ${stderrData}`);
        reject(new Error(`Python script failed: ${stderrData || 'Unknown error'}`));
        return;
      }

      try {
        const output: PythonWordCloudOutput = JSON.parse(stdoutData);
        
        if (output.error) {
          reject(new Error(`Python script error: ${output.error}`));
          return;
        }

        const processingTime = Date.now() - startTime;
        
        resolve({
          terms: output.terms.map(term => ({
            ...term,
            category: undefined,
            color: undefined,
          })),
          totalDocuments: output.totalDocuments,
          processingTime,
        });
      } catch (error) {
        console.error(`[wordcloud] Failed to parse Python output:`, stdoutData);
        reject(new Error(`Failed to parse Python output: ${error}`));
      }
    });

    // 타임아웃 처리
    pythonProcess.on('error', (error) => {
      console.error(`[wordcloud] Python process error:`, error);
      reject(error);
    });

    // stdin으로 입력 데이터 전송
    try {
      const input = JSON.stringify({ documents, max_features: maxFeatures });
      pythonProcess.stdin.write(input);
      pythonProcess.stdin.end();
    } catch (error) {
      console.error(`[wordcloud] Failed to write to Python stdin:`, error);
      reject(error);
    }
  });
}

/**
 * TypeScript 기반 폴백: 단순 빈도 기반 워드 클라우드
 */
export function generateWordCloudFallback(
  documents: string[],
  maxFeatures: number = 50
): WordCloudResponse {
  const startTime = Date.now();
  
  // 간단한 토큰화 (한글, 영문, 숫자만)
  const tokenize = (text: string): string[] => {
    const tokens = text.match(/[가-힣a-zA-Z0-9]+/g) || [];
    return tokens.filter(token => token.length >= 2 && !(/^\d+$/.test(token)));
  };

  // 한국어 불용어 및 인사말 제거
  const stopwords = new Set([
    '이', '그', '저', '것', '수', '등', '및', '에', '의', '를', '을', '가', '이', '은', '는',
    '에서', '으로', '로', '와', '과', '도', '더', '만', '하다', '되다', '있다', '없다',
    '위해', '때문', '대한', '통해', '따른', '위한', '관련', '대해', '경우', '때', '중',
    '입니다', '합니다', '습니다', '있습니다', '주세요', '부탁', '감사',
    // 인사말 및 관용어구 제거
    '안녕하세요', '안녕하십니까', '감사합니다', '감사드립니다', '고맙습니다',
    '부탁드립니다', '부탁합니다', '수고하세요', '수고하십니다', '죄송합니다',
    '미안합니다', '실례합니다', '반갑습니다', '안녕히', '계세요', '가세요',
    '드립니다', '바랍니다', '올립니다', '인사', '문의', '요청', '건의',
  ]);

  // 모든 토큰 수집
  const allTokens: string[] = [];
  for (const doc of documents) {
    const tokens = tokenize(doc.toLowerCase());
    allTokens.push(...tokens.filter(t => !stopwords.has(t)));
  }

  // 빈도 계산
  const frequencyMap = new Map<string, number>();
  for (const token of allTokens) {
    frequencyMap.set(token, (frequencyMap.get(token) || 0) + 1);
  }

  // 정렬 및 상위 N개 선택
  const sortedTerms = Array.from(frequencyMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxFeatures);

  const maxFreq = sortedTerms[0]?.[1] || 1;

  const terms: WordCloudItem[] = sortedTerms.map(([term, frequency]) => ({
    term,
    score: frequency / maxFreq,
    frequency,
  }));

  const processingTime = Date.now() - startTime;

  return {
    terms,
    totalDocuments: documents.length,
    processingTime,
  };
}

/**
 * 워드 클라우드 데이터 생성 (Python 우선, 실패 시 TypeScript 폴백)
 */
export async function generateWordCloud(
  documents: string[],
  maxFeatures: number = 50
): Promise<WordCloudResponse> {
  // 빈 문서 필터링
  const filteredDocs = documents.filter(doc => doc && doc.trim());

  if (filteredDocs.length === 0) {
    return {
      terms: [],
      totalDocuments: 0,
      processingTime: 0,
    };
  }

  try {
    // Python 스크립트 시도
    console.log(`[wordcloud] Generating word cloud with Python (${filteredDocs.length} documents)`);
    const result = await generateWordCloudWithPython(filteredDocs, maxFeatures);
    console.log(`[wordcloud] ✓ Python success: ${result.terms.length} terms in ${result.processingTime}ms`);
    return result;
  } catch (error) {
    // TypeScript 폴백
    console.warn(`[wordcloud] Python failed, using TypeScript fallback:`, error);
    const result = generateWordCloudFallback(filteredDocs, maxFeatures);
    console.log(`[wordcloud] ✓ Fallback success: ${result.terms.length} terms in ${result.processingTime}ms`);
    return result;
  }
}

// 캐시 구현 (LRU + TTL)
interface CacheEntry {
  data: WordCloudResponse;
  timestamp: number;
}

const wordCloudCache = new Map<string, CacheEntry>();
const CACHE_TTL = 10 * 60 * 1000; // 10분
const MAX_CACHE_SIZE = 10;

/**
 * 캐시 키 생성
 */
function getCacheKey(documents: string[], maxFeatures: number): string {
  const docsHash = documents.join('||').substring(0, 200);
  return `${docsHash.length}-${maxFeatures}`;
}

/**
 * 캐시에서 조회
 */
export function getWordCloudFromCache(documents: string[], maxFeatures: number): WordCloudResponse | null {
  const key = getCacheKey(documents, maxFeatures);
  const entry = wordCloudCache.get(key);

  if (!entry) {
    return null;
  }

  // TTL 체크
  if (Date.now() - entry.timestamp > CACHE_TTL) {
    wordCloudCache.delete(key);
    return null;
  }

  console.log(`[wordcloud] ✓ Cache hit`);
  return entry.data;
}

/**
 * 캐시에 저장
 */
export function saveWordCloudToCache(documents: string[], maxFeatures: number, data: WordCloudResponse): void {
  const key = getCacheKey(documents, maxFeatures);

  // LRU: 캐시 크기 초과 시 가장 오래된 항목 제거
  if (wordCloudCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = wordCloudCache.keys().next().value;
    if (oldestKey) {
      wordCloudCache.delete(oldestKey);
    }
  }

  wordCloudCache.set(key, {
    data,
    timestamp: Date.now(),
  });

  console.log(`[wordcloud] ✓ Cached (${wordCloudCache.size}/${MAX_CACHE_SIZE})`);
}
