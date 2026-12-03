import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, Cell } from 'recharts';

interface DepartmentKeywordData {
  department: string;
  petition_count: number;
  keywords: Array<{
    term: string;
    frequency: number;
    score: number;
    isEntity?: boolean;
    avgConfidence?: number;
  }>;
}

interface DepartmentKeywordsProps {
  data: DepartmentKeywordData[];
  width?: number;
  height?: number;
}

const KEYWORD_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899'];

export default function DepartmentKeywords({ data, width = 800, height = 500 }: DepartmentKeywordsProps) {
  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <div className="text-center">
          <p className="text-lg font-medium">데이터가 없습니다</p>
          <p className="text-sm mt-2">민원이 접수되면 부서별 키워드가 표시됩니다</p>
        </div>
      </div>
    );
  }

  // 차트 데이터 변환
  const chartData = data.flatMap(dept => 
    dept.keywords.map((keyword, index) => ({
      department: dept.department,
      keyword: keyword.term,
      frequency: keyword.frequency,
      score: keyword.score,
      petitionCount: dept.petition_count,
      keywordIndex: index,
      isEntity: keyword.isEntity || false,
      confidence: keyword.avgConfidence ? (keyword.avgConfidence * 100).toFixed(1) : null
    }))
  );

  // 부서별 그룹화
  const departmentGroups: { [key: string]: any[] } = {};
  chartData.forEach(item => {
    if (!departmentGroups[item.department]) {
      departmentGroups[item.department] = [];
    }
    departmentGroups[item.department].push(item);
  });

  // 정렬: 민원 수가 많은 부서 순
  const sortedDepartments = Object.keys(departmentGroups).sort((a, b) => {
    const aPetitions = departmentGroups[a][0].petitionCount;
    const bPetitions = departmentGroups[b][0].petitionCount;
    return bPetitions - aPetitions;
  });

  return (
    <div className="w-full" data-testid="department-keywords-container">
      <div className="space-y-8">
        {sortedDepartments.map((department, deptIndex) => {
          const keywords = departmentGroups[department];
          const petitionCount = keywords[0].petitionCount;

          return (
            <div key={department} className="border rounded-lg p-4 bg-white" data-testid={`dept-keywords-${deptIndex}`}>
              <div className="mb-4">
                <h3 className="text-lg font-bold text-gray-800" data-testid={`dept-name-${deptIndex}`}>
                  {department}
                </h3>
                <p className="text-sm text-gray-600">
                  총 {petitionCount}건의 민원 | 상위 {keywords.length}개 키워드
                </p>
              </div>

              <div className="space-y-3">
                {keywords.map((keyword, index) => {
                  const percentage = (keyword.frequency / petitionCount * 100).toFixed(1);
                  const barWidth = Math.max(10, Math.min(100, Number(percentage)));

                  return (
                    <div key={index} className="relative" data-testid={`keyword-${deptIndex}-${index}`}>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-800">{keyword.keyword}</span>
                          {keyword.isEntity && (
                            <span className="px-2 py-0.5 text-xs bg-blue-100 text-blue-700 rounded-full">
                              엔티티
                            </span>
                          )}
                        </div>
                        <span className="text-sm text-gray-600">
                          {keyword.frequency}회 ({percentage}%)
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-6 overflow-hidden">
                        <div
                          className="h-full rounded-full flex items-center px-2 transition-all duration-500"
                          style={{
                            width: `${barWidth}%`,
                            backgroundColor: KEYWORD_COLORS[index % KEYWORD_COLORS.length]
                          }}
                          data-testid={`keyword-bar-${deptIndex}-${index}`}
                        >
                          {barWidth > 15 && (
                            <span className="text-xs text-white font-medium">
                              {keyword.keyword}
                            </span>
                          )}
                        </div>
                      </div>
                      {keyword.confidence && (
                        <p className="text-xs text-gray-500 mt-1">
                          신뢰도: {keyword.confidence}% | TF-IDF 점수: {keyword.score.toFixed(2)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 p-4 bg-blue-50 rounded-lg border border-blue-200">
        <h4 className="font-semibold text-blue-900 mb-2">💡 분석 방법</h4>
        <p className="text-sm text-blue-800">
          자연어 처리(NLP) 기술을 활용하여 각 부서별 민원에서 핵심 키워드를 추출했습니다. 
          TF-IDF 알고리즘으로 중요도를 계산하고, 엔티티 감지 기술로 핵심 개념을 식별했습니다.
        </p>
      </div>
    </div>
  );
}
