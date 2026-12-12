export const MINON_CLASSIFIER_VERSION = 'minon-distance-knn-v1';

export interface DepartmentNeighbor {
  department: string;
  title: string;
  content: string;
  similarity?: number;
}

/** Raw cosine distances only. Keyword sums and cosine scores are not comparable.
 * Five distinct questions bound majority-class density bias; inverse-square
 * distance gives close evidence more weight than weak, frequent neighbors.
 * These constants are fixed policy, not fitted on evaluation answers.
 */
export function rankDepartmentNeighbors(neighbors: DepartmentNeighbor[]) {
  const norm = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const groups = new Map<string, DepartmentNeighbor[]>();
  for (const neighbor of neighbors) {
    if (!neighbor.department || !Number.isFinite(neighbor.similarity) ||
        neighbor.similarity! <= 0 || neighbor.similarity! > 1.00001) continue;
    const key = JSON.stringify([norm(neighbor.title), norm(neighbor.content)]);
    if (!norm(neighbor.content)) continue;
    groups.set(key, [...(groups.get(key) || []), neighbor]);
  }
  let conflictingQuestions = 0;
  const unique: DepartmentNeighbor[] = [];
  for (const group of groups.values()) {
    if (new Set(group.map(n => n.department)).size > 1) {
      conflictingQuestions++;
      continue;
    }
    unique.push(group.reduce((a, b) => a.similarity! >= b.similarity! ? a : b));
  }
  const selected = unique.sort((a, b) => b.similarity! - a.similarity! ||
    a.department.localeCompare(b.department)).slice(0, 5);
  const scores = new Map<string, { weight: number; count: number; nearestSimilarity: number }>();
  let totalWeight = 0;
  for (const neighbor of selected) {
    const weight = 1 / Math.max(0.01, 1 - Math.min(1, neighbor.similarity!)) ** 2;
    const score = scores.get(neighbor.department) || { weight: 0, count: 0, nearestSimilarity: 0 };
    score.weight += weight;
    score.count++;
    score.nearestSimilarity = Math.max(score.nearestSimilarity, neighbor.similarity!);
    totalWeight += weight;
    scores.set(neighbor.department, score);
  }
  const candidates = [...scores].map(([department, score]) => ({
    department, ...score, voteShare: score.weight / totalWeight,
  })).sort((a, b) => b.weight - a.weight || b.nearestSimilarity - a.nearestSimilarity ||
    a.department.localeCompare(b.department));
  const best = candidates[0];
  if (!best) return null;
  const margin = best.voteShare - (candidates[1]?.voteShare || 0);
  const needsReview = best.voteShare < 0.6 || margin < 0.15 || best.nearestSimilarity < 0.5;
  return {
    department: best.department,
    // A bounded evidence score, not an empirically calibrated probability.
    confidence: Math.min(0.95, best.nearestSimilarity * best.voteShare),
    reasoning: `MINON 거리 가중 투표 · 중복 제거 사례 ${selected.length}건 · 근거 점수(확률 아님)` +
      (needsReview ? ' · 부서 간 경합/약한 근거: 담당자 확인 필요' : '') +
      (conflictingQuestions ? ` · 상충 사례 ${conflictingQuestions}개 제외` : ''),
    classificationVersion: MINON_CLASSIFIER_VERSION,
    needsReview,
    candidates,
    conflictingQuestions,
  };
}
