import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerIssues, check, fuse, readIssues } from './issue-rag.ts';

const quote = '예시 시설은 이용시간이 60분 이상이면 안내 대상이며, 긴급 휴관 시에는 예외로 처리합니다.';
const scope = { agency: '가상 기관', department: '시설팀', facility: '가상 시설' };
const policy = {
  id: 'p1', family: 'usage', scope, approved: true, effectiveFrom: '2026-01-01',
  documentId: 'fixture-1', version: '1', quote,
  sha256: createHash('sha256').update(quote).digest('hex'),
  condition: { fact: 'minutes', op: 'gte', value: 60 },
  exceptions: [{ fact: 'closure', op: 'eq', value: true }],
  answer: '이용시간 기준에 따라 안내 대상입니다.',
};
const request = {
  question: '이용시간 기준을 알려 주세요.',
  scope, asOf: '2026-12-14', verifiedFacts: { minutes: 60, closure: false },
  policies: [policy], sources: new Map([['fixture-1', { version: '1', text: quote }]]),
  adapters: { dense: async () => ['p1'], sparse: async () => ['p1'] },
  matchesIssue: (text, candidate) => text.includes('이용시간') && candidate.family === 'usage',
};
const run = (changes = {}) => answerIssues({ ...request, ...changes });

test('inclusive boundary and source citation', async () => {
  const result = await run();
  assert.equal(result.status, 'answered');
  assert.match(result.text, /fixture-1, 1/);
  assert.equal((await run({ verifiedFacts: { minutes: 59, closure: false } })).status, 'held');
});
test('exception takes precedence and missing facts do not imply false', async () => {
  assert.equal((await run({ verifiedFacts: { minutes: 60, closure: true } })).status, 'held');
  const result = await run({ verifiedFacts: { minutes: 60 } });
  assert.equal(result.status, 'partial');
  assert.equal(result.issues[0].status, 'conditional');
  assert.ok(!result.text.includes(policy.answer));
});
test('three-valued operators preserve uncertainty', () => {
  assert.equal(check({ not: policy.condition }, {}), 'unknown');
  assert.equal(check({ all: [policy.condition, policy.exceptions[0]] }, { closure: false }), false);
  assert.equal(check({ any: [policy.condition, policy.exceptions[0]] }, { closure: true }), true);
});
test('malformed partition cannot erase negation or cut a surrogate pair', () => {
  const question = '사용하지 않음. 😊';
  assert.deepEqual(readIssues(question, JSON.stringify([question.length]), false), [question]);
  for (const raw of ['[2]', '[5,4,11]', JSON.stringify([question.length - 1, question.length]), '{}']) {
    assert.throws(() => readIssues(question, raw, false));
  }
  assert.throws(() => readIssues(question, JSON.stringify([question.length]), true));
});
test('one split call, isolated retrieval error and partial response', async () => {
  const first = request.question;
  const question = first + ' 내 접수가 완료됐나요?';
  let calls = 0;
  const result = await run({ question, adapters: {
    split: async (text, limit) => {
      calls++;
      assert.equal(limit, 512);
      assert.equal(text, question);
      return { raw: JSON.stringify([first.length, question.length]), truncated: false };
    },
    dense: async text => {
      if (text.includes('접수')) throw Error('fixture outage');
      return ['p1'];
    },
    sparse: async () => ['p1'],
  } });
  assert.equal(calls, 1);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.issues.map(i => i.status), ['answered', 'held']);
});
test('a case assertion in the complaint is not a verified fact', async () => {
  const result = await run({ question: '이용시간 60분이라고 주장합니다. 이름은 가상인입니다.', verifiedFacts: {} });
  assert.equal(result.issues[0].status, 'conditional');
  assert.ok(!result.text.includes('가상인'));
});
test('rejects expired, unapproved and differently scoped policies', async () => {
  for (const patch of [
    { effectiveUntil: request.asOf }, { approved: false },
    { scope: { ...scope, agency: '다른 기관' } },
    { scope: { ...scope, facility: '다른 시설' } },
    { scope: { ...scope, department: '다른 부서' } },
  ]) assert.equal((await run({ policies: [{ ...policy, ...patch }] })).status, 'held');
});
test('hash and version verification detect changed sources', async () => {
  for (const source of [{ version: '1', text: quote + ' 추가' }, { version: '2', text: quote }]) {
    assert.equal((await run({ sources: new Map([['fixture-1', source]]) })).status, 'held');
  }
});
test('competing policy outside retrieval results blocks answer', async () => {
  const result = await run({ policies: [policy, { ...policy, id: 'outside-top-k' }] });
  assert.equal(result.status, 'held');
});
test('rank fusion deduplicates each channel and rejects unrelated hits in composition', async () => {
  assert.deepEqual(fuse(['a', 'a', 'b'], ['b']), ['b', 'a']);
  const result = await run({ adapters: { dense: async () => ['unknown'], sparse: async () => [] } });
  assert.equal(result.status, 'held');
});
