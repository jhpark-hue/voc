import { createHash } from 'node:crypto';

export type Fact = string | number | boolean;
export type Facts = Readonly<Record<string, Fact>>;
type Truth = true | false | 'unknown';
export type Condition =
  | { fact: string; op: 'eq' | 'gte' | 'lte'; value: Fact }
  | { all: readonly Condition[] }
  | { any: readonly Condition[] }
  | { not: Condition };

export interface Scope {
  agency: string;
  department: string;
  facility: string;
}

export interface Policy {
  id: string;
  family: string;
  scope: Scope;
  approved: boolean;
  effectiveFrom: string;
  effectiveUntil?: string;
  documentId: string;
  version: string;
  quote: string;
  sha256: string;
  condition: Condition;
  exceptions: readonly Condition[];
  answer: string;
}

export interface Source {
  version: string;
  text: string;
}

export interface Adapters {
  split?: (question: string, maxTokens: number) => Promise<{ raw: string; truncated: boolean }>;
  dense: (issueText: string, scope: Scope) => Promise<readonly string[]>;
  sparse: (issueText: string, scope: Scope) => Promise<readonly string[]>;
}

interface Result {
  status: 'answered' | 'conditional' | 'held';
  reason: string;
  evidence?: Pick<Policy, 'id' | 'documentId' | 'version' | 'quote' | 'answer'>;
}

const MAX_ISSUES = 6;

export function check(condition: Condition, facts: Facts): Truth {
  if ('not' in condition) {
    const value = check(condition.not, facts);
    return value === 'unknown' ? value : !value;
  }
  if ('all' in condition || 'any' in condition) {
    const all = 'all' in condition;
    const values = (all ? condition.all : condition.any).map(c => check(c, facts));
    if (values.includes(!all)) return !all;
    return values.includes('unknown') ? 'unknown' : all;
  }
  if (!Object.hasOwn(facts, condition.fact)) return 'unknown';
  const fact = facts[condition.fact];
  if (typeof fact !== typeof condition.value) return 'unknown';
  if (condition.op === 'eq') return fact === condition.value;
  if (typeof fact !== 'number' || typeof condition.value !== 'number' ||
      !Number.isFinite(fact) || !Number.isFinite(condition.value)) return 'unknown';
  return condition.op === 'gte' ? fact >= condition.value : fact <= condition.value;
}

// UTF-16 offsets form an ordered, complete partition. The model cannot rewrite input.
export function readIssues(question: string, raw: string, truncated: boolean): string[] {
  if (truncated) throw new Error('Truncated split');
  const ends: unknown = JSON.parse(raw);
  if (!Array.isArray(ends) || ends.length < 1 || ends.length > MAX_ISSUES) {
    throw new Error('Invalid issue count');
  }
  let start = 0;
  const issues = ends.map(end => {
    if (!Number.isSafeInteger(end) || end <= start || end > question.length ||
        /[\uDC00-\uDFFF]/u.test(question.charAt(end))) throw new Error('Invalid issue offset');
    const text = question.slice(start, end).trim();
    start = end;
    if (!text) throw new Error('Empty issue');
    return text;
  });
  if (start !== question.length) throw new Error('Incomplete question');
  return issues;
}

export function fuse(dense: readonly string[], sparse: readonly string[]): string[] {
  const scores = new Map<string, number>();
  for (const hits of [dense, sparse]) {
    [...new Set(hits)].slice(0, 12).forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + rank + 1));
    });
  }
  return [...scores].sort(([idA, a], [idB, b]) =>
    b - a || (idA < idB ? -1 : Number(idA > idB))).map(([id]) => id);
}

function inScope(policy: Policy, scope: Scope, asOf: string): boolean {
  return policy.approved &&
    policy.scope.agency === scope.agency &&
    policy.scope.department === scope.department &&
    policy.scope.facility === scope.facility &&
    policy.effectiveFrom <= asOf &&
    (!policy.effectiveUntil || asOf < policy.effectiveUntil);
}

function sourceMatches(policy: Policy, source?: Source): boolean {
  return Boolean(source && source.version === policy.version && policy.quote.trim() &&
    source.text.includes(policy.quote) &&
    createHash('sha256').update(source.text).digest('hex') === policy.sha256);
}

function resolve(policy: Policy, facts: Facts): Result {
  const applies = check(policy.condition, facts);
  const exception = check({ any: policy.exceptions }, facts);
  if (applies === false || exception === true) {
    return { status: 'held', reason: '적용 조건을 충족하지 않거나 예외가 적용됩니다.' };
  }
  const { id, documentId, version, quote, answer } = policy;
  if (applies === 'unknown' || exception === 'unknown') {
    return { status: 'conditional', reason: '조건 또는 예외에 필요한 사실 확인이 필요합니다.',
      evidence: { id, documentId, version, quote, answer: '' } };
  }
  return { status: 'answered', reason: '',
    evidence: { id, documentId, version, quote, answer } };
}

export async function answerIssues(input: {
  question: string;
  scope: Scope;
  asOf: string;
  verifiedFacts: Facts;
  policies: readonly Policy[];
  sources: ReadonlyMap<string, Source>;
  adapters: Adapters;
  // Trusted adapter or officer binds relevance to exact issue text.
  matchesIssue: (issueText: string, policy: Policy) => boolean;
}) {
  const { question, scope, asOf, verifiedFacts, policies, sources, adapters } = input;
  const hold = (reason: string): Result => ({ status: 'held', reason });
  if (!question.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
      Number.isNaN(Date.parse(asOf)) || new Date(asOf).toISOString().slice(0, 10) !== asOf) {
    return compose([hold('질문 또는 정책 기준일을 확인해 주세요.')]);
  }
  let issues: string[];
  try {
    const split = adapters.split && await adapters.split(question, 512);
    issues = split ? readIssues(question, split.raw, split.truncated) : [question.trim()];
  } catch {
    return compose([hold('복합 질문을 빠짐없이 나눴는지 확인이 필요합니다.')]);
  }
  const scoped = policies.filter(policy => inScope(policy, scope, asOf));
  const results: Result[] = [];
  for (const issue of issues) {
    try {
      const [dense, sparse] = await Promise.all([
        adapters.dense(issue, scope), adapters.sparse(issue, scope),
      ]);
      const hits = new Set(fuse(dense, sparse));
      const matching = scoped.filter(policy => input.matchesIssue(issue, policy));
      if (matching.length !== 1 || !hits.has(matching[0].id)) {
        results.push(hold('적용할 정책을 하나로 확인할 수 없습니다.'));
        continue;
      }
      const policy = matching[0];
      const competing = scoped.some(other => other !== policy && other.family === policy.family);
      if (competing || !sourceMatches(policy, sources.get(policy.documentId))) {
        results.push(hold('경쟁 정책 또는 근거 원문과 버전을 확인해야 합니다.'));
        continue;
      }
      results.push(resolve(policy, verifiedFacts));
    } catch {
      results.push(hold('이 쟁점의 검색 또는 근거 확인이 실패했습니다.'));
    }
  }
  return compose(results);
}

function compose(issues: Result[]) {
  const status = issues.every(issue => issue.status === 'answered') ? 'answered'
    : issues.some(issue => issue.status !== 'held') ? 'partial' : 'held';
  const text = issues.map(({ status, reason, evidence }, index) => {
    const source = evidence ? ` [근거: ${evidence.documentId}, ${evidence.version}]` : '';
    const detail = status === 'answered' ? evidence?.answer
      : status === 'conditional' ? `${reason} 확인된 규정: ${evidence?.quote}` : reason;
    return `쟁점 ${index + 1}. ${detail}${source}`;
  }).join('\n\n');
  return { status, issues, text };
}
