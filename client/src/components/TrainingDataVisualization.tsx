import { useQuery } from "@tanstack/react-query";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell, LineChart, Line, RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis } from "recharts";
import { RefreshCw, Database, TrendingUp, FileText, CheckCircle, AlertCircle, BarChart3, PieChartIcon, Activity, Layers, Hash, Brain, Target, Zap } from "lucide-react";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

interface TrainingDataStats {
  summary: {
    totalPetitions: number;
    totalFeedbacks: number;
    approvedFeedbacks: number;
    rejectedFeedbacks: number;
    totalDatasets: number;
    uniqueDepartments: number;
    uniqueCategories: number;
  };
  departmentDistribution: Array<{ name: string; value: number }>;
  categoryDistribution: Array<{ name: string; value: number }>;
  mainCategoryDistribution: Array<{ name: string; value: number }>;
  subCategoryDistribution: Array<{ name: string; value: number }>;
  detailCategoryDistribution: Array<{ name: string; value: number }>;
  monthlyTrend: Array<{ month: string; count: number }>;
  textLengthDistribution: Array<{ range: string; count: number }>;
  topKeywords: Array<{ word: string; count: number }>;
  departmentTopKeywords: Array<{ department: string; keywords: Array<{ word: string; count: number }> }>;
  completenessStats: {
    withDepartment: number;
    withCategory: number;
    withMainCategory: number;
    withResponse: number;
    withFeedback: number;
    total: number;
  };
  trainableData: { total: number; byDepartment: Record<string, number> };
}

interface VocEmbeddingStats {
  success: boolean;
  available: boolean;
  fileSizeMB?: string;
  totalRecords?: number;
  vectorsInStore?: number;
  lastModified?: string;
}

const COLORS = [
  "#2563EB", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6",
  "#ec4899", "#06b6d4", "#84cc16", "#f97316", "#6366f1",
  "#14b8a6", "#a855f7", "#22c55e", "#eab308", "#0ea5e9",
];

const RADIAN = Math.PI / 180;
const renderCustomizedLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) => {
  if (percent < 0.03) return null;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return (
    <text x={x} y={y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={11} fontFamily={FF}>
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
};

/* ── 공통 카드 컨테이너 ── */
function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24, fontFamily: FF }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>{title}</div>
        {subtitle && <div style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}

function EmptyState({ message = "데이터가 없습니다." }: { message?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 200, color: "#9CA3AF", fontSize: 14 }}>
      {message}
    </div>
  );
}

export default function TrainingDataVisualization() {
  const { data, isLoading, refetch, isRefetching } = useQuery<{ success: boolean; data: TrainingDataStats }>({
    queryKey: ["/api/admin/training-data/statistics"],
  });

  const { data: vocStats } = useQuery<VocEmbeddingStats>({
    queryKey: ["/api/admin/voc/embedding-stats"],
  });

  const stats = data?.data;

  if (isLoading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 240 }}>
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-blue-500" />
      </div>
    );
  }

  if (!stats) {
    return (
      <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24, textAlign: "center", color: "#9CA3AF", fontFamily: FF }}>
        <Database style={{ width: 40, height: 40, margin: "0 auto 12px", color: "#D1D5DB" }} />
        <p style={{ marginBottom: 12 }}>데이터를 불러올 수 없습니다.</p>
        <button
          onClick={() => refetch()}
          style={{ height: 36, padding: "0 16px", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", cursor: "pointer", fontFamily: FF }}
        >
          <RefreshCw style={{ width: 14, height: 14, display: "inline", marginRight: 6 }} />
          다시 시도
        </button>
      </div>
    );
  }

  const completenessData = [
    { name: "부서 분류", value: stats.completenessStats.withDepartment, total: stats.completenessStats.total },
    { name: "민원 유형", value: stats.completenessStats.withCategory, total: stats.completenessStats.total },
    { name: "대분류", value: stats.completenessStats.withMainCategory, total: stats.completenessStats.total },
    { name: "답변 완료", value: stats.completenessStats.withResponse, total: stats.completenessStats.total },
    { name: "피드백 제출", value: stats.completenessStats.withFeedback, total: stats.completenessStats.total },
  ];

  const _total = Math.max(stats.completenessStats.total, 1);
  const deptAccuracy = Math.round(stats.completenessStats.withDepartment / _total * 10000) / 100;
  const answerQuality = stats.summary.totalFeedbacks > 0
    ? Math.round(stats.summary.approvedFeedbacks / stats.summary.totalFeedbacks * 10000) / 100
    : Math.round(stats.completenessStats.withResponse / _total * 10000) / 100;
  const vocVectorCount = vocStats?.vectorsInStore ?? vocStats?.totalRecords ?? 0;
  const vocCoverage = Math.min(100, Math.round(vocVectorCount / _total * 10000) / 100);
  const dataCompleteness = Math.round(
    (stats.completenessStats.withDepartment + stats.completenessStats.withCategory +
     stats.completenessStats.withMainCategory + stats.completenessStats.withResponse) / (_total * 4) * 10000
  ) / 100;

  const radarData = completenessData.map(item => ({
    subject: item.name,
    완료율: item.total > 0 ? Math.round((item.value / item.total) * 100) : 0,
    fullMark: 100,
  }));

  const tabTriggerStyle = "text-sm px-4 py-3 rounded-none data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent border-b-2 border-transparent data-[state=active]:border-blue-600 bg-transparent";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, fontFamily: FF }}>

      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>학습 데이터셋 시각화</div>
          <div style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>AI 모델 학습을 위한 데이터 품질 및 분포 분석</div>
        </div>
        <button
          onClick={() => refetch()}
          disabled={isRefetching}
          style={{
            display: "flex", alignItems: "center", gap: 6,
            height: 36, padding: "0 16px",
            background: "#F3F4F6", border: "1px solid #D1D5DB",
            borderRadius: 6, fontSize: 14, fontWeight: 500, color: "#374151",
            cursor: isRefetching ? "not-allowed" : "pointer", fontFamily: FF,
          }}
        >
          <RefreshCw style={{ width: 14, height: 14 }} className={isRefetching ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {/* ── 상단 KPI 4개 카드 ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16 }}>
        {[
          { label: "전체 민원 수", value: stats.summary.totalPetitions.toLocaleString(), unit: "건", color: "#2563EB", Icon: Database },
          { label: "학습 가능 데이터", value: stats.trainableData.total.toLocaleString(), unit: "건", color: "#16A34A", Icon: CheckCircle },
          { label: "부서 수", value: String(stats.summary.uniqueDepartments), unit: "개", color: "#7C3AED", Icon: Layers },
          { label: "분류 카테고리", value: String(stats.summary.uniqueCategories), unit: "개", color: "#D97706", Icon: Hash },
        ].map(({ label, value, unit, color, Icon }) => (
          <div key={label} style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>{label}</span>
            <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
              <span style={{ fontSize: 32, fontWeight: 700, color, lineHeight: 1.1 }}>{value}</span>
              <span style={{ fontSize: 14, fontWeight: 500, color }}>{unit}</span>
            </div>
          </div>
        ))}
      </div>

      {/* ── VOC 임베딩 카드 (available 시에만) ── */}
      {vocStats?.available && (
        <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Brain style={{ width: 18, height: 18, color: "#6366F1" }} />
              <span style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>VOC 임베딩 학습 데이터</span>
            </div>
            <div style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>652,747개의 VOC 레코드에서 생성된 벡터 데이터</div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
            {[
              { label: "전체 VOC 레코드", value: vocStats.totalRecords?.toLocaleString() || "0", color: "#6366F1" },
              { label: "벡터 저장소", value: vocStats.vectorsInStore?.toLocaleString() || "0", color: "#16A34A" },
              { label: "파일 크기", value: `${vocStats.fileSizeMB || 0} MB`, color: "#2563EB" },
              { label: "벡터화율", value: `${vocStats.totalRecords ? ((vocStats.vectorsInStore || 0) / vocStats.totalRecords * 100).toFixed(1) : 0}%`, color: "#7C3AED" },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 12, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                <span style={{ fontSize: 22, fontWeight: 700, color }}>{value}</span>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#9CA3AF" }}>
            <Target style={{ width: 14, height: 14 }} />
            최종 수정: {vocStats.lastModified ? new Date(vocStats.lastModified).toLocaleDateString("ko-KR") : "-"}
            <span style={{ marginLeft: "auto", fontSize: 12, padding: "2px 8px", border: "1px solid #E5E7EB", borderRadius: 4, color: "#6B7280" }}>384차원 임베딩</span>
          </div>
        </div>
      )}

      {/* ── 서브 탭 ── */}
      <Tabs defaultValue="distribution" className="space-y-4">
        <div style={{ borderBottom: "1px solid #E5E7EB" }}>
          <TabsList className="h-auto p-0 bg-transparent rounded-none gap-0">
            <TabsTrigger value="distribution" className={tabTriggerStyle} data-testid="tab-viz-distribution">
              <BarChart3 style={{ width: 14, height: 14, marginRight: 6 }} />분포 분석
            </TabsTrigger>
            <TabsTrigger value="trends" className={tabTriggerStyle} data-testid="tab-viz-trends">
              <Activity style={{ width: 14, height: 14, marginRight: 6 }} />추이 분석
            </TabsTrigger>
            <TabsTrigger value="keywords" className={tabTriggerStyle} data-testid="tab-viz-keywords">
              <FileText style={{ width: 14, height: 14, marginRight: 6 }} />키워드 분석
            </TabsTrigger>
            <TabsTrigger value="quality" className={tabTriggerStyle} data-testid="tab-viz-quality">
              <CheckCircle style={{ width: 14, height: 14, marginRight: 6 }} />데이터 품질
            </TabsTrigger>
            <TabsTrigger value="departments" className={tabTriggerStyle} data-testid="tab-viz-departments">
              <PieChartIcon style={{ width: 14, height: 14, marginRight: 6 }} />부서별 상세
            </TabsTrigger>
            <TabsTrigger value="vectors" className={tabTriggerStyle} data-testid="tab-viz-vectors">
              <Brain style={{ width: 14, height: 14, marginRight: 6 }} />벡터 분석
            </TabsTrigger>
          </TabsList>
        </div>

        {/* 분포 분석 */}
        <TabsContent value="distribution" className="space-y-4">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <ChartCard title="부서별 민원 분포" subtitle="각 부서의 민원 처리 건수">
              {stats.departmentDistribution.length > 0 ? (
                <ResponsiveContainer width="100%" height={400}>
                  <BarChart data={stats.departmentDistribution.slice(0, 15)} layout="vertical" margin={{ top: 5, right: 30, left: 100, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                    <XAxis type="number" tick={{ fontSize: 12, fontFamily: FF }} />
                    <YAxis dataKey="name" type="category" width={90} tick={{ fontSize: 11, fontFamily: FF }} />
                    <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                      {stats.departmentDistribution.slice(0, 15).map((_, i) => (
                        <Cell key={i} fill={COLORS[i % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : <EmptyState />}
            </ChartCard>

            <ChartCard title="민원 유형별 분포" subtitle="민원 유형에 따른 분포">
              {stats.categoryDistribution.length > 0 ? (
                <ResponsiveContainer width="100%" height={400}>
                  <PieChart>
                    <Pie data={stats.categoryDistribution.slice(0, 8)} cx="50%" cy="50%"
                      labelLine={false} label={renderCustomizedLabel}
                      outerRadius={140} innerRadius={60} dataKey="value">
                      {stats.categoryDistribution.slice(0, 8).map((_, i) => (
                        <Cell key={i} fill={COLORS[i % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                    <Legend layout="vertical" align="right" verticalAlign="middle"
                      formatter={(v) => <span style={{ fontSize: 12, fontFamily: FF }}>{v}</span>} />
                  </PieChart>
                </ResponsiveContainer>
              ) : <EmptyState />}
            </ChartCard>
          </div>

          <ChartCard title="대분류별 분포" subtitle="대분류 기준 민원 현황">
            {stats.mainCategoryDistribution.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stats.mainCategoryDistribution.slice(0, 12)} margin={{ top: 20, right: 30, left: 20, bottom: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="name" angle={-45} textAnchor="end" height={80} tick={{ fontSize: 10, fontFamily: FF }} />
                  <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {stats.mainCategoryDistribution.slice(0, 12).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState />}
          </ChartCard>

          <ChartCard title="중분류별 분포" subtitle="중분류 기준 민원 현황">
            {stats.subCategoryDistribution?.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stats.subCategoryDistribution.slice(0, 15)} margin={{ top: 20, right: 30, left: 20, bottom: 80 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="name" angle={-45} textAnchor="end" height={100} tick={{ fontSize: 9, fontFamily: FF }} />
                  <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {stats.subCategoryDistribution.slice(0, 15).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState />}
          </ChartCard>

          <ChartCard title="소분류별 분포" subtitle="소분류 기준 민원 현황 (상위 20개)">
            {stats.detailCategoryDistribution?.length > 0 ? (
              <ResponsiveContainer width="100%" height={400}>
                <BarChart data={stats.detailCategoryDistribution.slice(0, 20)} margin={{ top: 20, right: 30, left: 20, bottom: 100 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="name" angle={-45} textAnchor="end" height={120} tick={{ fontSize: 8, fontFamily: FF }} />
                  <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {stats.detailCategoryDistribution.slice(0, 20).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState />}
          </ChartCard>
        </TabsContent>

        {/* 추이 분석 */}
        <TabsContent value="trends" className="space-y-4">
          <ChartCard title="월별 데이터 추이" subtitle="시간에 따른 민원 데이터 수집 현황">
            {stats.monthlyTrend.length > 0 ? (
              <ResponsiveContainer width="100%" height={400}>
                <LineChart data={stats.monthlyTrend} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fontFamily: FF }} />
                  <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                  <Legend />
                  <Line type="monotone" dataKey="count" name="민원 수" stroke="#2563EB" strokeWidth={2}
                    dot={{ fill: "#2563EB", strokeWidth: 2, r: 4 }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : <EmptyState />}
          </ChartCard>

          <ChartCard title="텍스트 길이 분포" subtitle="민원 본문 길이에 따른 분포 (학습 데이터 품질 지표)">
            {stats.textLengthDistribution.length > 0 ? (
              <>
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={stats.textLengthDistribution} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                    <XAxis dataKey="range" tick={{ fontSize: 12, fontFamily: FF }} />
                    <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                    <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "민원 수"]} />
                    <Legend />
                    <Bar dataKey="count" name="민원 수" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                <div style={{ marginTop: 12, fontSize: 13, color: "#9CA3AF" }}>
                  * 텍스트 길이가 너무 짧거나(0-100자) 너무 긴(1000자+) 경우 학습 품질에 영향을 줄 수 있습니다.
                </div>
              </>
            ) : <EmptyState />}
          </ChartCard>
        </TabsContent>

        {/* 키워드 분석 */}
        <TabsContent value="keywords" className="space-y-4">
          <ChartCard title="상위 키워드 분석" subtitle="전체 민원에서 가장 많이 등장하는 키워드 (상위 20개)">
            {stats.topKeywords.length > 0 ? (
              <ResponsiveContainer width="100%" height={500}>
                <BarChart data={stats.topKeywords.slice(0, 20)} layout="vertical" margin={{ top: 5, right: 30, left: 80, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis type="number" tick={{ fontSize: 12, fontFamily: FF }} />
                  <YAxis dataKey="word" type="category" width={70} tick={{ fontSize: 11, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}회`, "출현 횟수"]} />
                  <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                    {stats.topKeywords.slice(0, 20).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState message="키워드 데이터가 없습니다." />}
          </ChartCard>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
            {stats.departmentTopKeywords.length > 0 ? (
              stats.departmentTopKeywords.slice(0, 6).map((dept, index) => (
                <div key={dept.department} style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 20 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                    <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: COLORS[index % COLORS.length], flexShrink: 0, display: "inline-block" }} />
                    <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>{dept.department}</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {dept.keywords.slice(0, 5).map((kw, kwIndex) => (
                      <div key={kw.word} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 13, color: "#6B7280" }}>{kwIndex + 1}. {kw.word}</span>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>{kw.count.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <div style={{ gridColumn: "span 3", border: "1px solid #E5E7EB", borderRadius: 8, padding: 40, textAlign: "center", color: "#9CA3AF", fontSize: 14 }}>
                부서별 키워드 데이터가 없습니다.
              </div>
            )}
          </div>
        </TabsContent>

        {/* 데이터 품질 */}
        <TabsContent value="quality" className="space-y-4">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <ChartCard title="데이터 완성도" subtitle="학습에 필요한 필드별 입력 현황">
              <ResponsiveContainer width="100%" height={350}>
                <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="70%">
                  <PolarGrid />
                  <PolarAngleAxis dataKey="subject" tick={{ fontSize: 11, fontFamily: FF }} />
                  <PolarRadiusAxis domain={[0, 100]} />
                  <Radar name="완료율" dataKey="완료율" stroke="#10b981" fill="#10b981" fillOpacity={0.5} />
                  <Tooltip formatter={(value: number) => [`${value}%`, "완료율"]} />
                </RadarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="데이터 품질 지표" subtitle="각 항목별 입력 완료율">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {completenessData.map((item) => {
                  const pct = item.total > 0 ? Math.round((item.value / item.total) * 100) : 0;
                  return (
                    <div key={item.name} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                        <span style={{ fontWeight: 600, color: "#374151" }}>{item.name}</span>
                        <span style={{ color: "#6B7280" }}>{item.value.toLocaleString()} / {item.total.toLocaleString()} ({pct}%)</span>
                      </div>
                      <Progress value={pct} className="h-2" />
                    </div>
                  );
                })}
              </div>
            </ChartCard>
          </div>

          <ChartCard title="피드백 현황" subtitle="AI 답변에 대한 사용자 피드백 통계">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
              {[
                { label: "전체 피드백", value: stats.summary.totalFeedbacks.toLocaleString(), color: "#2563EB" },
                { label: "승인된 피드백", value: stats.summary.approvedFeedbacks.toLocaleString(), color: "#16A34A" },
                { label: "반려된 피드백", value: stats.summary.rejectedFeedbacks.toLocaleString(), color: "#DC2626" },
              ].map(({ label, value, color }) => (
                <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                  <span style={{ fontSize: 28, fontWeight: 700, color }}>{value}</span>
                </div>
              ))}
            </div>
          </ChartCard>
        </TabsContent>

        {/* 부서별 상세 */}
        <TabsContent value="departments" className="space-y-4">
          <ChartCard title="부서별 학습 가능 데이터" subtitle="승인된 피드백이 있는 민원의 부서별 분포">
            {Object.keys(stats.trainableData.byDepartment).length > 0 ? (
              <ResponsiveContainer width="100%" height={400}>
                <BarChart
                  data={Object.entries(stats.trainableData.byDepartment).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([name, value]) => ({ name, value }))}
                  layout="vertical" margin={{ top: 5, right: 30, left: 100, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis type="number" tick={{ fontSize: 12, fontFamily: FF }} />
                  <YAxis dataKey="name" type="category" width={90} tick={{ fontSize: 11, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "학습 데이터"]} />
                  <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                    {Object.entries(stats.trainableData.byDepartment).sort((a, b) => b[1] - a[1]).slice(0, 15).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: 200, color: "#9CA3AF", gap: 8 }}>
                <AlertCircle style={{ width: 36, height: 36, color: "#D1D5DB" }} />
                <p style={{ fontSize: 14 }}>아직 학습 가능한 데이터가 없습니다.</p>
                <p style={{ fontSize: 13 }}>민원에 대한 피드백이 승인되면 여기에 표시됩니다.</p>
              </div>
            )}
          </ChartCard>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <ChartCard title="부서별 민원 현황 (상위 10개)">
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {stats.departmentDistribution.slice(0, 10).map((dept, index) => (
                  <div key={dept.name} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 28, height: 28, borderRadius: "50%", backgroundColor: COLORS[index % COLORS.length], display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 12, fontWeight: 600, flexShrink: 0 }}>
                      {index + 1}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>{dept.name}</span>
                        <span style={{ fontSize: 13, color: "#6B7280" }}>{dept.value.toLocaleString()}건</span>
                      </div>
                      <Progress value={(dept.value / stats.departmentDistribution[0].value) * 100} className="h-1.5" />
                    </div>
                  </div>
                ))}
              </div>
            </ChartCard>

            <ChartCard title="데이터셋 요약">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  {[
                    { label: "등록된 데이터셋", value: `${stats.summary.totalDatasets}개`, color: "#2563EB" },
                    {
                      label: "학습률", color: "#16A34A",
                      value: `${stats.summary.totalPetitions > 0 ? ((stats.trainableData.total / stats.summary.totalPetitions) * 100).toFixed(1) : 0}%`
                    },
                  ].map(({ label, value, color }) => (
                    <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
                      <span style={{ fontSize: 12, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                      <span style={{ fontSize: 22, fontWeight: 700, color }}>{value}</span>
                    </div>
                  ))}
                </div>
                <div style={{ backgroundColor: "#F9FAFB", border: "1px solid #F3F4F6", borderRadius: 8, padding: 16 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 8 }}>학습 데이터 권장 사항</div>
                  <ul style={{ fontSize: 13, color: "#6B7280", display: "flex", flexDirection: "column", gap: 4 }}>
                    <li>• 부서당 최소 100건 이상의 학습 데이터 권장</li>
                    <li>• 텍스트 길이는 100-500자 범위가 최적</li>
                    <li>• 정기적인 피드백 승인으로 데이터 품질 유지</li>
                    <li>• 다양한 민원 유형을 골고루 수집</li>
                  </ul>
                </div>
              </div>
            </ChartCard>
          </div>
        </TabsContent>

        {/* 벡터 분석 */}
        <TabsContent value="vectors" className="space-y-4">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <ChartCard title="벡터 임베딩 현황" subtitle="VOC 데이터 기반 임베딩 벡터 저장소 현황">
              {vocStats?.available ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    {[
                      { label: "저장된 벡터", value: vocStats.vectorsInStore?.toLocaleString() || "0", color: "#6366F1", Icon: Zap },
                      { label: "벡터 차원", value: "384", color: "#16A34A", Icon: Target },
                    ].map(({ label, value, color, Icon }) => (
                      <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "20px 16px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                        <Icon style={{ width: 28, height: 28, color }} />
                        <span style={{ fontSize: 28, fontWeight: 700, color }}>{value}</span>
                        <span style={{ fontSize: 12, color: "#6B7280" }}>{label}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ backgroundColor: "#F9FAFB", border: "1px solid #F3F4F6", borderRadius: 8, padding: 16 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 10 }}>임베딩 모델 정보</div>
                    {[
                      ["모델", "multilingual-e5-small"],
                      ["언어", "다국어 (한국어 최적화)"],
                      ["유사도 함수", "Cosine Similarity"],
                      ["인덱스 유형", "HNSW (In-memory)"],
                    ].map(([k, v]) => (
                      <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, paddingBottom: 6, marginBottom: 6, borderBottom: "1px solid #F3F4F6" }}>
                        <span style={{ color: "#6B7280" }}>{k}</span>
                        <span style={{ fontWeight: 600, color: "#374151" }}>{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: 200, color: "#9CA3AF", gap: 8 }}>
                  <AlertCircle style={{ width: 36, height: 36, color: "#D1D5DB" }} />
                  <p style={{ fontSize: 14 }}>VOC 벡터 데이터가 없습니다.</p>
                  <p style={{ fontSize: 13 }}>VOC 임베딩 학습을 먼저 실행해주세요.</p>
                </div>
              )}
            </ChartCard>

            <ChartCard title="학습 데이터 품질 메트릭" subtitle="AI 모델 학습 품질 평가 지표">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {[
                  { label: "부서 분류 정확도", value: deptAccuracy, color: "#16A34A", desc: "부서 분류 완료 민원 / 전체 민원" },
                  { label: "답변 품질 점수", value: answerQuality, color: "#2563EB", desc: stats.summary.totalFeedbacks > 0 ? `피드백 승인률 (${stats.summary.approvedFeedbacks}/${stats.summary.totalFeedbacks}건)` : "답변 완료율 (피드백 데이터 없음)" },
                  { label: "VOC 벡터 커버리지", value: vocCoverage, color: "#7C3AED", desc: `임베딩 벡터 ${vocVectorCount.toLocaleString()}개 / 전체 민원 ${_total.toLocaleString()}건` },
                  { label: "데이터 완전성", value: dataCompleteness, color: "#D97706", desc: "부서·유형·대분류·답변 4개 필드 평균 완전율" },
                ].map(({ label, value, color, desc }) => (
                  <div key={label} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                      <span style={{ fontWeight: 600, color: "#374151" }}>{label}</span>
                      <span style={{ color }}>{value.toFixed(2)}%</span>
                    </div>
                    <Progress value={value} className="h-2" />
                    <span style={{ fontSize: 12, color: "#9CA3AF" }}>{desc}</span>
                  </div>
                ))}

                <div style={{ backgroundColor: "#EFF6FF", border: "1px solid #DBEAFE", borderRadius: 8, padding: 14, marginTop: 4 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "#1D4ED8", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                    {deptAccuracy >= 85 ? <CheckCircle style={{ width: 15, height: 15, color: "#16A34A" }} /> : <AlertCircle style={{ width: 15, height: 15, color: "#D97706" }} />}
                    품질 기준 현황
                  </div>
                  <ul style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
                    <li style={{ color: deptAccuracy >= 85 ? "#16A34A" : "#D97706" }}>
                      {deptAccuracy >= 85 ? "✓" : "✗"} 부서 분류 정확도 {deptAccuracy.toFixed(1)}% ({deptAccuracy >= 85 ? "85% 기준 달성" : "85% 기준 미달"})
                    </li>
                    <li style={{ color: vocVectorCount > 0 ? "#16A34A" : "#D97706" }}>
                      {vocVectorCount > 0 ? "✓" : "✗"} VOC 벡터 {vocVectorCount.toLocaleString()}개 {vocVectorCount > 0 ? "학습 완료" : "(임베딩 학습 필요)"}
                    </li>
                    <li style={{ color: vocVectorCount > 0 ? "#16A34A" : "#D97706" }}>
                      {vocVectorCount > 0 ? "✓" : "✗"} 실시간 RAG 기반 답변 생성 {vocVectorCount > 0 ? "가능" : "불가 (벡터 없음)"}
                    </li>
                  </ul>
                </div>
              </div>
            </ChartCard>
          </div>

          <ChartCard title="부서별 학습 데이터 분포" subtitle="각 부서의 VOC 학습 데이터 비율">
            {stats.departmentDistribution.length > 0 ? (
              <ResponsiveContainer width="100%" height={350}>
                <BarChart data={stats.departmentDistribution.slice(0, 10)} margin={{ top: 20, right: 30, left: 20, bottom: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="name" angle={-45} textAnchor="end" height={80} tick={{ fontSize: 10, fontFamily: FF }} />
                  <YAxis tick={{ fontSize: 12, fontFamily: FF }} />
                  <Tooltip formatter={(value: number) => [`${value.toLocaleString()}건`, "데이터 수"]} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {stats.departmentDistribution.slice(0, 10).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState />}
          </ChartCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}
