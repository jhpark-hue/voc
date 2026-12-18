import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, hashFile } from './local-model.mjs';
import { cohort, queryHash, referenceHash, readLines } from './prepare-index.mjs';

const names = ['before', 'after'];
const seals = {};
const predictions = {};
for (const name of names) {
  const file = join(root, name + '-predictions.private.jsonl');
  const seal = JSON.parse(readFileSync(join(root, name + '-seal.json'), 'utf8'));
  if (seal.mode !== name || seal.rows !== 24 || seal.queryHash !== queryHash ||
      seal.referenceHash !== referenceHash || seal.predictionHash !== await hashFile(file)) {
    throw Error('Predictions must be complete and sealed before scoring');
  }
  seals[name] = seal;
  const entries = readLines(file);
  predictions[name] = new Map(entries.map(row => [row.id, row]));
  if (entries.length !== 24 || predictions[name].size !== 24) throw Error('Incomplete prediction IDs');
}
if (['qwenHash', 'minonHash', 'departmentContextHash'].some(key => seals.before[key] !== seals.after[key])) {
  throw Error('Arms use different fixed inputs');
}
const goldPath = join(cohort, 'gold-private.jsonl');
const goldHash = await hashFile(goldPath);
if (goldHash !== '0427a01725e82106b860d05c835359ee1859e4e5e39e93a040709d63f51c080a') {
  throw Error('Gold checksum mismatch');
}
const gold = new Map(readLines(goldPath).map(row => [row.id, row]));
const queries = readLines(join(cohort, 'queries-private.jsonl'));
if (gold.size !== 24 || queries.some(q => !gold.has(q.id) || names.some(name => !predictions[name].has(q.id)))) {
  throw Error('Gold and prediction IDs do not match');
}
const report = [];
const review = [];
function quantile(values, p) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  return sorted[Math.floor(at)] + (sorted[Math.ceil(at)] - sorted[Math.floor(at)]) * (at % 1);
}
const stats = (rows, field) => {
  const values = rows.map(row => row[field]);
  return { sum: values.reduce((a, b) => a + b, 0), p50: quantile(values, .5), p95: quantile(values, .95) };
};

for (const [i, { id, content }] of queries.entries()) {
  const actual = gold.get(id);
  const answer = actual.response ?? actual.gold ?? actual.answer ?? actual.reply;
  if (typeof answer !== 'string') throw Error('Unrecognized gold response field: ' + Object.keys(actual).join(', '));
  const cases = Object.fromEntries(names.map(name => [name, predictions[name].get(id)]));
  review.push({ case: 'C' + String(i + 1).padStart(2, '0'), question: content, gold: answer,
    ...Object.fromEntries(names.map(name => [name, { answer: cases[name].answer, held: cases[name].held }])) });
}

for (const name of names) {
  const rows = [...predictions[name].values()];
  const log = readFileSync(join(root, 'qwen-' + name + '.log'), 'utf8');
  const modelCalls = stats(rows, 'modelCalls').sum;
  const decode = matches => [...matches].map(match => ({ ms: Number(match[1]), tokens: Number(match[2]) }));
  const prefill = decode(log.matchAll(/prompt eval time\s+=\s+([\d.]+) ms\s*\/\s*(\d+) tokens/g)).slice(1);
  const generation = decode(log.matchAll(/\|\s+eval time\s+=\s+([\d.]+) ms\s*\/\s*(\d+) tokens/g)).slice(1);
  const totalTokens = phases => phases.reduce((sum, timing) => sum + timing.tokens, 0);
  report.push({ name, total: rows.length, holds: rows.filter(row => row.held).length,
    modelCalls, embeddingInputs: stats(rows, 'embeddingInputs').sum,
    issues: rows.reduce((sum, row) => sum + row.issues, 0),
    issuesWithExcerpts: rows.reduce((sum, row) => sum + row.supportedIssues, 0),
    invalidChecks: rows.reduce((sum, row) => sum + (row.invalid ?? 0), 0),
    splitFallbacks: rows.filter(row => row.fallback).length,
    qwenPromptTokens: prefill.length === modelCalls ? totalTokens(prefill) : null,
    qwenGeneratedTokens: generation.length === modelCalls ? totalTokens(generation) : null,
    elapsedMs: stats(rows, 'elapsedMs'), qwenMs: stats(rows, 'qwenMs'), embeddingMs: stats(rows, 'embeddingMs'),
    qwenResources: seals[name].qwenResources, minonResources: seals[name].minonResources,
    predictionHash: seals[name].predictionHash });
}

writeFileSync(join(root, 'review.private.json'), JSON.stringify(review, null, 2), { flag: 'wx' });
writeFileSync(join(root, 'measured.json'), JSON.stringify({
  methodology: 'paired local CPU experiment, no gold access before both prediction seals',
  goldHash, queryHash, referenceHash, qwenHash: seals.before.qwenHash, minonHash: seals.before.minonHash, report,
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ numberOfCasesForReview: review.filter(row => !row.before.held || !row.after.held).length, report }));
