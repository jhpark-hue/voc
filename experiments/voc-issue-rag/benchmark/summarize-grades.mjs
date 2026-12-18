import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './local-model.mjs';

const measured = JSON.parse(readFileSync(join(root, 'measured.json'), 'utf8'));
const review = JSON.parse(readFileSync(join(root, 'review.private.json'), 'utf8'));
const grades = JSON.parse(readFileSync(join(root, 'grades.json'), 'utf8'));
const labels = ['C', 'P', 'U', 'A', 'I'];
const cases = new Map(review.map(row => [row.case, row]));
if (cases.size !== 24 || grades.length !== 24 || new Set(grades.map(row => row.case)).size !== 24) {
  throw Error('Expected 24 unique reviewed cases');
}
const evaluated = measured.report.map(measurement => {
  const counts = Object.fromEntries(labels.map(label => [label, 0]));
  for (const row of grades) {
    const grade = row[measurement.name];
    if (!cases.has(row.case) || !labels.includes(grade) ||
        (cases.get(row.case)[measurement.name].held && !['A', 'I'].includes(grade))) {
      throw Error('Invalid grade for ' + row.case);
    }
    counts[grade]++;
  }
  return { ...measurement, grades: counts, fullMatchRate: counts.C / measurement.total,
    usefulMatchRate: (counts.C + counts.P) / measurement.total,
    judgedAbstentionRate: counts.A / measurement.total,
    systemHoldRate: measurement.holds / measurement.total };
});
writeFileSync(join(root, 'evaluation-summary.json'), JSON.stringify({
  ...measured, gradingMethod: 'Rubric-based qualitative review after sealing predictions',
  report: evaluated,
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify(evaluated));
