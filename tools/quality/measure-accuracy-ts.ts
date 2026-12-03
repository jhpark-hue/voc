import { readFileSync } from 'fs';
import { writeFileSync } from 'fs';
import { parse } from 'csv-parse/sync';
import iconv from 'iconv-lite';
import { classifyDepartment } from '../../server/gemini';

// 부서명 정규화
function normalizeDepartment(dept: string): string {
  dept = dept.trim();
  
  const standard_depts = [
    '기획조정실', '건설안전관리실', '시설성능관리실', '내진성능관리실',
    '건설품질관리실', '건축시설안전실', '건축시설관리실', '시설안전평가실',
    '건설안전평가실', '홍보실', '인사노무실', '건설안전실',
    '사고정보분석실', '건설안전2실', '특수교관리실', 
    '하자심사·분쟁조정위원회사무국', '운영지원실', '건축시설성능실'
  ];
  
  if (standard_depts.includes(dept)) {
    return dept;
  }
  
  const mapping: {[key: string]: string} = {
    '안전진단부': '건설안전관리실',
    '안전관리부': '건설안전관리실',
    '시설안전부': '시설성능관리실',
    '내진평가부': '내진성능관리실',
    '진단평가부': '시설성능관리실',
    '성능평가부': '시설성능관리실',
    '토목안전부': '건설안전관리실',
    '건축안전부': '건축시설안전실',
    '일반민원과': '기획조정실',
    '민원처리과': '기획조정실',
    '기획부': '기획조정실',
    '조정실': '기획조정실',
  };
  
  return mapping[dept] || dept;
}

interface TestData {
  title: string;
  content: string;
  correctDept: string;
}

interface DepartmentStats {
  total: number;
  correct: number;
  wrong: number;
}

interface Misclassification {
  number: number;
  title: string;
  correct: string;
  predicted: string;
  contentPreview: string;
}

async function main() {
  console.log("=".repeat(80));
  console.log("AI-RAR 민원 분류 정확도 측정 - 실시간 분류 테스트 (TypeScript)");
  console.log("=".repeat(80));
  console.log();
  
  // 1. CSV에서 테스트 데이터 로드
  console.log("📊 테스트 데이터 로딩...");
  const csvBuffer = readFileSync(
    'attached_assets/국토안전관리원_민원데이터_Test_data(정답지)_1759207337998.csv'
  );
  const csvContent = iconv.decode(csvBuffer, 'euc-kr');
  
  const records = parse(csvContent, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true
  }) as any[];
  
  const testData: TestData[] = [];
  for (const row of records) {
    const title = (row['제목'] || '').trim();
    const content = (row['문의내용'] || row['민원내용'] || '').trim();
    const correctDept = normalizeDepartment(row['답변부서'] || '');
    
    if (title && correctDept) {
      testData.push({
        title,
        content: content || title,
        correctDept
      });
    }
  }
  
  console.log(`✅ 테스트 데이터 ${testData.length}건 로드 완료\n`);
  
  // 2. 실시간 분류 및 정확도 측정
  console.log(`🤖 실시간 분류 시작 (총 ${testData.length}건)...`);
  console.log("-".repeat(80));
  
  let correct = 0;
  let total = 0;
  const departmentStats: {[key: string]: DepartmentStats} = {};
  const misclassifications: Misclassification[] = [];
  
  for (let i = 0; i < testData.length; i++) {
    const item = testData[i];
    
    // 진행률 표시
    if ((i + 1) % 10 === 0 || i === 0) {
      process.stdout.write(`진행: ${i + 1}/${testData.length} (${((i + 1) / testData.length * 100).toFixed(1)}%)\r`);
    }
    
    // 실시간 분류
    try {
      const predictedDept = await classifyDepartment(
        `${item.title}\n\n${item.content}`,
        ''
      );
      const normalizedPredicted = normalizeDepartment(predictedDept);
      const correctDept = item.correctDept;
      
      // 통계 업데이트
      total++;
      if (!departmentStats[correctDept]) {
        departmentStats[correctDept] = { total: 0, correct: 0, wrong: 0 };
      }
      departmentStats[correctDept].total++;
      
      if (normalizedPredicted === correctDept) {
        correct++;
        departmentStats[correctDept].correct++;
      } else {
        departmentStats[correctDept].wrong++;
        misclassifications.push({
          number: i + 1,
          title: item.title.substring(0, 60) + (item.title.length > 60 ? '...' : ''),
          correct: correctDept,
          predicted: normalizedPredicted,
          contentPreview: item.content.substring(0, 80) + (item.content.length > 80 ? '...' : '')
        });
      }
    } catch (error) {
      console.error(`\n⚠️ 분류 실패 (${i + 1}/${testData.length}):`, error);
      departmentStats[item.correctDept] = departmentStats[item.correctDept] || { total: 0, correct: 0, wrong: 0 };
      departmentStats[item.correctDept].total++;
      departmentStats[item.correctDept].wrong++;
      total++;
    }
  }
  
  console.log("\n" + "=".repeat(80));
  console.log("📈 정확도 측정 결과 (실시간 분류)");
  console.log("=".repeat(80));
  console.log();
  
  // 전체 정확도
  const accuracy = (correct / total * 100);
  console.log(`전체 정확도: ${correct}/${total} = ${accuracy.toFixed(2)}%`);
  console.log();
  
  // 부서별 정확도
  console.log("부서별 정확도:");
  console.log("-".repeat(80));
  console.log(`${'부서명'.padEnd(30)} ${'전체'.padStart(8)} ${'정답'.padStart(8)} ${'오답'.padStart(8)} ${'정확도'.padStart(10)}`);
  console.log("-".repeat(80));
  
  const sortedDepts = Object.entries(departmentStats)
    .sort(([, a], [, b]) => b.total - a.total);
  
  for (const [dept, stats] of sortedDepts) {
    const deptAccuracy = (stats.correct / stats.total * 100);
    console.log(
      `${dept.padEnd(30)} ${stats.total.toString().padStart(8)} ` +
      `${stats.correct.toString().padStart(8)} ${stats.wrong.toString().padStart(8)} ` +
      `${deptAccuracy.toFixed(2).padStart(9)}%`
    );
  }
  
  console.log("-".repeat(80));
  console.log();
  
  // 오분류 샘플 출력
  if (misclassifications.length > 0) {
    console.log(`🔍 오분류 샘플 (총 ${misclassifications.length}건 중 15건):`);
    console.log("-".repeat(80));
    for (let i = 0; i < Math.min(15, misclassifications.length); i++) {
      const error = misclassifications[i];
      console.log(`\n${i + 1}. 제목: ${error.title}`);
      console.log(`   정답: ${error.correct}`);
      console.log(`   예측: ${error.predicted}`);
    }
  }
  
  console.log("\n" + "=".repeat(80));
  
  // 결과 저장
  const report = {
    timestamp: new Date().toISOString(),
    testType: 'Realtime Classification Test (TypeScript)',
    systemVersion: '18-Department Enhanced System with 468 Training Samples + Priority Keywords',
    totalPetitions: total,
    correctClassifications: correct,
    overallAccuracy: accuracy,
    departmentStatistics: Object.fromEntries(
      Object.entries(departmentStats).map(([dept, stats]) => [
        dept,
        {
          total: stats.total,
          correct: stats.correct,
          wrong: stats.wrong,
          accuracy: (stats.correct / stats.total * 100)
        }
      ])
    ),
    misclassificationsCount: misclassifications.length,
    sampleErrors: misclassifications.slice(0, 30)
  };
  
  writeFileSync(
    'accuracy-report-realtime-ts.json',
    JSON.stringify(report, null, 2),
    'utf-8'
  );
  
  console.log("✅ 상세 결과가 accuracy-report-realtime-ts.json에 저장되었습니다.");
  console.log("=".repeat(80));
}

main().then(() => {
  console.log('\n✅ 정확도 측정 완료!');
  process.exit(0);
}).catch((error) => {
  console.error('\n❌ 오류 발생:', error);
  process.exit(1);
});
