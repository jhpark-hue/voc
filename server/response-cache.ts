/**
 * V3 Response Cache (LRU + TTL)
 * 동일·유사 민원에 대한 반복 LLM 호출을 방지합니다.
 * - 최대 500 항목
 * - TTL: 1시간
 * - 키: 내용 정규화 해시
 */

import { createHash } from "node:crypto";
import type { AIAnalysis, ExplanationData } from "./gemini";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  hits: number;
}

class LRUCache<T> {
  private cache: Map<string, CacheEntry<T>>;
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(maxSize = 500, ttlMinutes = 60) {
    this.cache = new Map();
    this.maxSize = maxSize;
    this.ttlMs = ttlMinutes * 60 * 1000;
  }

  get(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }

    if (Date.now() >= entry.expiresAt) {
      this.cache.delete(key);
      this.misses++;
      return null;
    }

    // LRU: 최근 접근 항목을 Map 맨 뒤로 이동
    this.cache.delete(key);
    entry.hits++;
    this.cache.set(key, entry);
    this.hits++;
    return entry.value;
  }

  set(key: string, value: T): void {
    // 기존 항목 갱신
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }

    // 최대 크기 초과 시 가장 오래된 항목 제거
    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }

    this.cache.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
      hits: 0,
    });
  }

  has(key: string): boolean {
    return this.get(key) !== null;
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  get size() {
    return this.cache.size;
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      size: this.cache.size,
      maxSize: this.maxSize,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Math.round((this.hits / total) * 100) : 0,
    };
  }

  /** 만료된 항목 일괄 제거 */
  evictExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of this.cache) {
      if (now >= entry.expiresAt) {
        this.cache.delete(key);
        removed++;
      }
    }
    return removed;
  }
}

// ─── 캐시 키 생성 ────────────────────────────────────────────────

/**
 * 민원 내용을 정규화하고 캐시 키를 생성합니다.
 * tone/length/department를 포함하여 세분화된 캐싱을 지원합니다.
 */
export function buildCacheKey(
  content: string,
  department: string,
  tone: string,
  length: string,
  scope = ""
): string {
  // Full input and generation context: truncation or punctuation removal can
  // merge different customers' requests (e.g. 1.5 vs 15).
  return createHash("sha256").update(JSON.stringify([content, department, tone, length, scope])).digest("hex");
}

/** FNV-1a 해시로 키를 짧게 변환 (선택적) */
export function hashKey(key: string): string {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = (hash * 16777619) >>> 0;
  }
  return hash.toString(36);
}

// ─── 응답 캐시 인스턴스 ───────────────────────────────────────────

export interface CachedResponse {
  response: string;
  department: string;
  tone: string;
  length: string;
  questionType: string;
  cachedAt: number;
  analysis?: AIAnalysis;
  explanationData?: ExplanationData;
}

export const responseCache = new LRUCache<CachedResponse>(500, 60);

// 주기적 만료 항목 정리 (10분마다)
const evictionTimer = setInterval(() => {
  const removed = responseCache.evictExpired();
  if (removed > 0) {
    console.log(`[response-cache] Evicted ${removed} expired entries. Cache size: ${responseCache.size}`);
  }
}, 10 * 60 * 1000);
evictionTimer.unref?.();

/**
 * 응답 캐시에서 조회
 */
export function getCachedResponse(
  content: string,
  department: string,
  tone: string,
  length: string,
  scope = ""
): CachedResponse | null {
  const key = buildCacheKey(content, department, tone, length, scope);
  const cached = responseCache.get(key);
  if (cached) {
    console.log(`[response-cache] HIT — dept=${department}, tone=${tone}, len=${length}`);
  }
  return cached;
}

/**
 * 응답 캐시에 저장
 */
export function setCachedResponse(
  content: string,
  department: string,
  tone: string,
  length: string,
  response: string,
  questionType: string,
  result?: { analysis: AIAnalysis; explanationData: ExplanationData },
  scope = ""
): void {
  // 너무 짧은 응답은 캐싱하지 않음
  if (response.trim().length < 50) return;

  const key = buildCacheKey(content, department, tone, length, scope);
  responseCache.set(key, {
    response,
    department,
    tone,
    length,
    questionType,
    cachedAt: Date.now(),
    ...(result ? structuredClone(result) : {}),
  });
  console.log(`[response-cache] SET — dept=${department}, tone=${tone}, len=${length}, cache_size=${responseCache.size}`);
}

/**
 * 캐시 통계 조회
 */
export function getCacheStats() {
  return responseCache.stats();
}
