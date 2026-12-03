import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DateRange } from "react-day-picker";
import { Link } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { 
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  Legend,
  ComposedChart,
  LabelList,
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
} from "recharts";
import { Progress } from "@/components/ui/progress";
import { 
  Building2,
  FileText,
  Clock,
  CheckCircle,
  AlertCircle,
  TrendingUp,
  Users,
  Activity,
  Target,
  Calendar as CalendarIcon,
  RefreshCw,
  ArrowLeft,
  Brain,
  Network,
  BarChart3,
  Hash,
  ThumbsUp,
  ThumbsDown,
  Smile,
  Frown,
  Meh,
  ChevronDown,
  Zap,
  Layers,
  Database
} from "lucide-react";
import type { PetitionStats } from "@shared/schema";
import Navigation from "@/components/Navigation";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import SiteFooter from "@/components/SiteFooter";

// D3.js 컴포넌트들 import
import { WordCloud } from "@/components/d3/WordCloud";
import NetworkDiagram from "@/components/d3/NetworkDiagram";
import HeatmapChart from "@/components/d3/HeatmapChart";
import DepartmentKeywords from "@/components/d3/DepartmentKeywords";
import KnowledgeGraph from "@/components/d3/KnowledgeGraph";
import type { WordCloudResponse } from "@shared/schema";
import "@/components/data-screens.css";

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8'];
const PIE_COLORS = ['#2563EB', '#10B981', '#F59E0B', '#8B5CF6', '#9CA3AF'];
const DIST_COLORS = [
  "#2563EB","#10b981","#f59e0b","#ef4444","#8b5cf6",
  "#ec4899","#06b6d4","#84cc16","#f97316","#6366f1",
  "#14b8a6","#a855f7","#22c55e","#eab308","#0ea5e9",
];

const RADIAN = Math.PI / 180;
const renderPieLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) => {
  if (percent < 0.04) return null;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return (
    <text x={x} y={y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={11} fontFamily={FF}>
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
};

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

export default function Dashboard() {
  const { user } = useAuth();
  const [refreshTime, setRefreshTime] = useState(new Date());
  const [activeTab, setActiveTab] = useState("overview");
  const [keywordTab, setKeywordTab] = useState<"positive" | "negative">("positive");
  const [dateRange, setDateRange] = useState<"week" | "month" | "all" | "custom">("all");
  const [customRange, setCustomRange] = useState<DateRange | undefined>(undefined);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const graphCardRef = useRef<HTMLDivElement>(null);
  const [graphWidth, setGraphWidth] = useState(1150);

  const isAdmin = user?.role === "admin";

  const { data: statsData, isLoading, refetch } = useQuery<{
    success: boolean;
    data: PetitionStats;
    timestamp: string;
  }>({
    queryKey: ["/api/statistics", dateRange, customRange?.from?.toISOString(), customRange?.to?.toISOString()],
    queryFn: async () => {
      let url = `/api/statistics?period=${dateRange}`;
      if (dateRange === "custom" && customRange?.from) {
        url += `&from=${customRange.from.toISOString()}`;
        if (customRange.to) url += `&to=${customRange.to.toISOString()}`;
      }
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("통계 데이터 요청 실패");
      return res.json();
    },
    enabled: !!user && isAdmin,
    refetchInterval: 5 * 60 * 1000,
  });

  // AI 분석 데이터 가져오기 (Lazy Loading - AI 분석 탭 활성화 시에만)
  const { data: analyticsData, isLoading: analyticsLoading, refetch: refetchAnalytics } = useQuery<{
    success: boolean;
    data: {
      text_mining_analysis: any[];
      department_keyword_analysis: any[];
      cluster_analysis: any[]; // Deprecated
      sentiment_trends: any[];
      response_predictions: any[];
      urgency_patterns: any[];
      department_efficiency: any[];
    };
    timestamp: string;
  }>({
    queryKey: ["/api/analytics"],
    enabled: !!user && isAdmin && activeTab === "ai-analysis", // AI 분석 탭 활성화 시에만 로드
    staleTime: 10 * 60 * 1000, // 10분간 캐시 유지
    gcTime: 15 * 60 * 1000, // 15분간 메모리에 유지
    refetchOnWindowFocus: false, // 포커스 시 재요청 방지
  });

  // 워드 클라우드 데이터 가져오기 (Lazy Loading - AI 분석 탭 활성화 시에만)
  const { data: wordCloudData, isLoading: wordCloudLoading, refetch: refetchWordCloud } = useQuery<WordCloudResponse>({
    queryKey: ["/api/wordcloud"],
    enabled: !!user && isAdmin && activeTab === "ai-analysis", // AI 분석 탭 활성화 시에만 로드
    staleTime: 10 * 60 * 1000, // 10분간 캐시 유지
    gcTime: 15 * 60 * 1000, // 15분간 메모리에 유지
    refetchOnWindowFocus: false, // 포커스 시 재요청 방지
  });

  // 지식 그래프 데이터 가져오기 (Lazy Loading - 지식 그래프 탭 활성화 시에만)
  const { data: knowledgeGraphData, isLoading: knowledgeGraphLoading, refetch: refetchKnowledgeGraph } = useQuery<{
    success: boolean;
    data: {
      nodes: any[];
      links: any[];
      metadata: any;
    };
    timestamp: string;
  }>({
    queryKey: ["/api/knowledge-graph"],
    enabled: !!user && isAdmin && activeTab === "knowledge-graph", // 지식 그래프 탭 활성화 시에만 로드
    staleTime: 10 * 60 * 1000, // 10분간 캐시 유지
    gcTime: 15 * 60 * 1000, // 15분간 메모리에 유지
    refetchOnWindowFocus: false, // 포커스 시 재요청 방지
  });

  // 감성 분석 데이터 가져오기 (Lazy Loading - AI 분석 탭 활성화 시에만)
  const { data: sentimentData, isLoading: sentimentLoading } = useQuery<{
    success: boolean;
    data: {
      summary: { positive: number; neutral: number; negative: number; total: number };
      byDepartment: Array<{ department: string; positive: number; neutral: number; negative: number; total: number; positiveRate: number; negativeRate: number }>;
      byCategory: Array<{ category: string; positive: number; neutral: number; negative: number; total: number }>;
      recentTrend: Array<{ date: string; positive: number; neutral: number; negative: number }>;
      topNegativeKeywords: Array<{ keyword: string; count: number }>;
      topPositiveKeywords: Array<{ keyword: string; count: number }>;
      samples: {
        positive: Array<{ id: string; title: string; content: string; department: string; sentiment: string; score: number }>;
        negative: Array<{ id: string; title: string; content: string; department: string; sentiment: string; score: number }>;
      };
    };
    timestamp: string;
  }>({
    queryKey: ["/api/sentiment-analysis"],
    enabled: !!user && isAdmin && activeTab === "ai-analysis",
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  // 분포 차트 데이터 (전체 운영 현황 탭)
  const { data: trainingStatsRaw } = useQuery<any>({
    queryKey: ["/api/admin/training-data/statistics"],
    enabled: !!user && isAdmin && (activeTab === "overview" || activeTab === "ai-analysis" || activeTab === "data-quality" || activeTab === "ai-data"),
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  const tStats = trainingStatsRaw?.data;

  // VOC 임베딩 통계 (AI 데이터 현황 탭)
  const { data: vocStatsRaw } = useQuery<any>({
    queryKey: ["/api/admin/voc/embedding-stats"],
    enabled: !!user && isAdmin && activeTab === "ai-data",
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  // 지식 그래프 nodes/links를 useMemo로 안정화 (불필요한 D3 재생성 방지)
  const knowledgeGraphNodes = useMemo(() => 
    knowledgeGraphData?.data?.nodes || [], 
    [knowledgeGraphData?.data?.nodes]
  );
  
  const knowledgeGraphLinks = useMemo(() => 
    knowledgeGraphData?.data?.links || [], 
    [knowledgeGraphData?.data?.links]
  );

  const stats = statsData?.data;

  const handleRefresh = () => {
    refetch();
    if (activeTab === "ai-analysis") {
      refetchAnalytics();
      refetchWordCloud();
    } else if (activeTab === "knowledge-graph") {
      refetchKnowledgeGraph();
    }
    setRefreshTime(new Date());
  };

  useEffect(() => {
    if (activeTab !== "knowledge-graph") return;
    const measure = () => {
      if (graphCardRef.current) {
        const inner = graphCardRef.current.clientWidth - 50;
        setGraphWidth(Math.max(1, inner));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (graphCardRef.current) ro.observe(graphCardRef.current);
    return () => ro.disconnect();
  }, [activeTab]);

  // 히트맵용 데이터 생성 - API 데이터 기반
  const generateHeatmapData = () => {
    if (!analyticsData?.data?.urgency_patterns || analyticsData.data.urgency_patterns.length === 0) {
      return [];
    }

    const days = ['월', '화', '수', '목', '금', '토', '일'];
    const data = [];
    
    // urgency_patterns 데이터를 기반으로 히트맵 생성
    for (const day of days) {
      for (let hour = 0; hour < 24; hour++) {
        // API 데이터에서 해당 시간대의 데이터 찾기
        const timeSlotData = analyticsData.data.urgency_patterns.find(
          (pattern: any) => {
            const [start] = pattern.time_slot.split('-');
            const startHour = parseInt(start.split(':')[0]);
            return hour >= startHour && hour < startHour + 3;
          }
        );

        if (timeSlotData) {
          const total = timeSlotData.urgency_distribution.high + 
                       timeSlotData.urgency_distribution.medium + 
                       timeSlotData.urgency_distribution.low;
          const urgency = timeSlotData.urgency_distribution.high > timeSlotData.urgency_distribution.medium ? 'high' : 
                         timeSlotData.urgency_distribution.medium > timeSlotData.urgency_distribution.low ? 'medium' : 'low';
          
          data.push({
            hour,
            day,
            value: total > 0 ? Math.ceil(total / 3) : 0,
            urgency: urgency as 'low' | 'medium' | 'high'
          });
        } else {
          data.push({
            hour,
            day,
            value: 0,
            urgency: 'low' as 'low' | 'medium' | 'high'
          });
        }
      }
    }
    return data;
  };

  // 네트워크 다이어그램용 데이터 생성 - API 데이터 기반
  const generateNetworkData = () => {
    if (!analyticsData?.data) {
      return { nodes: [], links: [] };
    }

    const nodes: any[] = [];
    const links: any[] = [];

    // 부서 노드 생성
    if (analyticsData.data.department_efficiency) {
      analyticsData.data.department_efficiency.forEach((dept: any, index: number) => {
        nodes.push({
          id: `dept${index + 1}`,
          type: 'department' as const,
          label: dept.department,
          value: Math.round(dept.completion_rate * 20)
        });
      });
    }

    // 키워드 노드 생성 (부서별 상위 키워드)
    if (analyticsData.data.department_keyword_analysis) {
      analyticsData.data.department_keyword_analysis.forEach((deptKeywords: any, deptIdx: number) => {
        // 각 부서의 첫 번째 키워드만 노드로 추가
        if (deptKeywords.keywords && deptKeywords.keywords.length > 0) {
          const topKeyword = deptKeywords.keywords[0];
          nodes.push({
            id: `keyword${deptIdx + 1}`,
            type: 'cluster' as const,
            label: topKeyword.term,
            value: topKeyword.frequency
          });

          // 부서-키워드 링크 생성
          const deptIndex = analyticsData.data.department_efficiency.findIndex(
            (d: any) => d.department === deptKeywords.department
          );
          if (deptIndex >= 0) {
            links.push({
              source: `dept${deptIndex + 1}`,
              target: `keyword${deptIdx + 1}`,
              value: Math.min(topKeyword.frequency, 10),
              type: 'cluster_relation' as const
            });
          }
        }
      });
    }

    // 부서 간 협업 링크 (첫 2개 부서만)
    if (nodes.length >= 2 && nodes.filter(n => n.type === 'department').length >= 2) {
      links.push({
        source: 'dept1',
        target: 'dept2',
        value: 3,
        type: 'dept_relation' as const
      });
    }

    return { nodes, links };
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-gov-background p-6 flex items-center justify-center">
        <Card className="p-8 text-center">
          <AlertCircle className="w-12 h-12 text-yellow-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold mb-2">로그인이 필요합니다</h2>
          <p className="text-gray-600 mb-4">통계 대시보드를 이용하려면 먼저 로그인해 주세요.</p>
          <Link href="/login">
            <Button>로그인 하기</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-gov-background p-6 flex items-center justify-center">
        <Card className="p-8 text-center">
          <AlertCircle className="w-12 h-12 text-orange-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold mb-2">접근 권한이 없습니다</h2>
          <p className="text-gray-600 mb-4">통계 대시보드는 관리자만 이용할 수 있습니다.</p>
          <Link href="/">
            <Button>민원 리스트로 이동</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gov-background p-6">
        <div className="max-w-[1200px] mx-auto">
          <div className="animate-pulse space-y-6">
            <div className="h-8 bg-gray-200 rounded w-1/3"></div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-24 bg-gray-200 rounded"></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="min-h-screen bg-gov-background p-6 flex items-center justify-center">
        <Card className="p-8 text-center">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold mb-2">데이터를 불러올 수 없습니다</h2>
          <p className="text-gray-600 mb-4">통계 데이터를 가져오는 중 오류가 발생했습니다.</p>
          <Button onClick={handleRefresh}>
            <RefreshCw className="w-4 h-4 mr-2" />
            다시 시도
          </Button>
        </Card>
      </div>
    );
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case "urgent": return "bg-red-500";
      case "high": return "bg-orange-500";
      case "medium": return "bg-blue-500";
      case "low": return "bg-green-500";
      default: return "bg-gray-500";
    }
  };


  return (
    <div className="min-h-screen bg-gov-background font-korean aat-data-screen aat-analytics-screen">
      <Navigation />

      {/* Main Content */}
      <main className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 24px" }}>
        
        {/* 통계 대시보드 타이틀 */}
        <div className="aat-workspace-intro"><WorkspaceHeading title="통계 대시보드" description="민원 처리 현황과 분석 결과를 확인하세요." eyebrow="WORKSPACE ANALYTICS" /></div>

        {/* 탭 네비게이션 */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="mb-6">
          <TabsList
            className="aat-analytics-tabs"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, 240px)",
              width: "1200px",
              maxWidth: "100%",
              backgroundColor: "transparent",
              borderBottom: "1px solid #E5E7EB",
              borderRadius: 0,
              padding: 0,
              height: "auto",
              gap: 0,
            }}
          >
            {([
              { v: "overview", l: "전체 운영 현황" },
              { v: "ai-analysis", l: "감성·키워드 분석" },
              { v: "knowledge-graph", l: "민원 연관 분석" },
              { v: "data-quality", l: "학습 데이터 품질" },
              { v: "ai-data", l: "AI 데이터 현황" },
            ] as const).map(tab => (
              <TabsTrigger
                key={tab.v}
                value={tab.v}
                style={{
                  borderRadius: 0,
                  backgroundColor: "transparent",
                  fontFamily: FF,
                  fontSize: 17,
                  fontWeight: activeTab === tab.v ? 600 : 400,
                  color: activeTab === tab.v ? "#2563EB" : "#6B7280",
                  borderBottom: activeTab === tab.v ? "2px solid #2563EB" : "2px solid transparent",
                  paddingBottom: 12,
                  paddingTop: 12,
                  paddingLeft: 0,
                  paddingRight: 0,
                  boxShadow: "none",
                  whiteSpace: "nowrap",
                }}
                className="data-[state=active]:shadow-none data-[state=active]:bg-transparent"
              >
                {tab.l}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="overview">
            {/* 기간 선택 */}
            <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, marginTop: 20, marginBottom: 20, fontFamily: FF }}>
              <span style={{ fontSize: 13, color: "#6B7280", marginRight: 4 }}>기간선택</span>
              {([
                { k: "week", l: "지난 1주" },
                { k: "month", l: "지난 1개월" },
                { k: "all", l: "전체" },
              ] as const).map(item => (
                <button
                  key={item.k}
                  onClick={() => setDateRange(item.k)}
                  style={{
                    height: 32, padding: "0 14px", fontSize: 13, borderRadius: 6,
                    border: `1px solid ${dateRange === item.k ? "#2563EB" : "#E5E7EB"}`,
                    backgroundColor: dateRange === item.k ? "#2563EB" : "#fff",
                    color: dateRange === item.k ? "#fff" : "#374151",
                    cursor: "pointer", fontFamily: FF, fontWeight: dateRange === item.k ? 600 : 400,
                    lineHeight: "32px",
                  }}
                >
                  {item.l}
                </button>
              ))}
              {/* 직접설정 — 캘린더 피커 */}
              <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                <PopoverTrigger asChild>
                  <button
                    onClick={() => { setDateRange("custom"); setCalendarOpen(true); }}
                    style={{
                      height: 32, padding: "0 14px", fontSize: 13, borderRadius: 6,
                      border: `1px solid ${dateRange === "custom" ? "#2563EB" : "#E5E7EB"}`,
                      backgroundColor: dateRange === "custom" ? "#2563EB" : "#fff",
                      color: dateRange === "custom" ? "#fff" : "#374151",
                      cursor: "pointer", fontFamily: FF, fontWeight: dateRange === "custom" ? 600 : 400,
                      lineHeight: "32px", display: "flex", alignItems: "center", gap: 5,
                    }}
                  >
                    <CalendarIcon size={13} />
                    {dateRange === "custom" && customRange?.from
                      ? customRange.to
                        ? `${customRange.from.toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })} ~ ${customRange.to.toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })}`
                        : customRange.from.toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })
                      : "직접설정"}
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  style={{ padding: 0, border: "1px solid #E5E7EB", borderRadius: 8, boxShadow: "0 4px 16px rgba(0,0,0,0.10)", backgroundColor: "#fff", width: "auto", fontFamily: FF }}
                >
                  <Calendar
                    mode="range"
                    selected={customRange}
                    onSelect={(range) => {
                      setCustomRange(range);
                      if (range?.from && range?.to) setCalendarOpen(false);
                    }}
                    numberOfMonths={2}
                    defaultMonth={customRange?.from ?? new Date()}
                    toDate={new Date()}
                    classNames={{
                      caption_label: "text-sm font-semibold",
                      day_selected: "bg-blue-600 text-white hover:bg-blue-600",
                      day_range_middle: "bg-blue-50 text-blue-700",
                      day_range_start: "bg-blue-600 text-white rounded-l-full",
                      day_range_end: "bg-blue-600 text-white rounded-r-full",
                    }}
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* KPI 4개 카드 */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 20, fontFamily: FF }}>
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>전체민원</span>
                <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                  <span style={{ fontSize: 32, fontWeight: 700, color: "#2563EB", lineHeight: 1.1 }}>{stats.totalPetitions.toLocaleString()}</span>
                  <span style={{ fontSize: 14, fontWeight: 500, color: "#2563EB" }}>건</span>
                </div>
              </div>
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>처리중 민원</span>
                <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                  <span style={{ fontSize: 32, fontWeight: 700, color: "#D97706", lineHeight: 1.1 }}>{stats.processingPetitions.toLocaleString()}</span>
                  <span style={{ fontSize: 14, fontWeight: 500, color: "#D97706" }}>건</span>
                </div>
              </div>
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>완료 민원</span>
                <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                  <span style={{ fontSize: 32, fontWeight: 700, color: "#16A34A", lineHeight: 1.1 }}>{stats.completedPetitions.toLocaleString()}</span>
                  <span style={{ fontSize: 14, fontWeight: 500, color: "#16A34A" }}>건</span>
                </div>
              </div>
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>반려 민원</span>
                <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                  <span style={{ fontSize: 32, fontWeight: 700, color: "#DC2626", lineHeight: 1.1 }}>{(stats.rejectedPetitions ?? 0).toLocaleString()}</span>
                  <span style={{ fontSize: 14, fontWeight: 500, color: "#DC2626" }}>건</span>
                </div>
              </div>
            </div>

            {/* Row 1: 부서별 처리 현황 + 월별 처리 추이 */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>

              {/* 부서별 처리 현황 */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px", fontFamily: FF }}>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 12 }}>
                    <span style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>부서별 처리 현황</span>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>(상위 10개)</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#9CA3AF", display: "inline-block", flexShrink: 0 }} />
                        접수
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#2563EB", display: "inline-block", flexShrink: 0 }} />
                        처리중
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#10B981", display: "inline-block", flexShrink: 0 }} />
                        완료
                      </div>
                    </div>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>단위: 건</span>
                  </div>
                </div>
                {(() => {
                  const deptChartData = [...stats.departmentStats]
                    .map(d => ({
                      department: d.department,
                      pending: d.pending ?? 0,
                      processing: d.processing ?? 0,
                      completed: d.completed,
                      total: d.total,
                    }))
                    .filter(d => d.total > 0)
                    .slice(0, 10);
                  if (deptChartData.length === 0) {
                    return (
                      <div style={{ height: 300, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                        데이터가 없습니다.
                      </div>
                    );
                  }
                  return (
                    <ResponsiveContainer width="100%" height={Math.max(220, deptChartData.length * 36)}>
                      <BarChart
                        data={deptChartData}
                        layout="vertical"
                        margin={{ top: 0, right: 48, left: 4, bottom: 0 }}
                        barSize={14}
                        barGap={0}
                      >
                        <CartesianGrid strokeDasharray="2 4" horizontal={false} stroke="#F3F4F6" />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          dataKey="department"
                          type="category"
                          tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }}
                          axisLine={false}
                          tickLine={false}
                          width={72}
                        />
                        <Tooltip
                          formatter={(v: number, name: string) => {
                            const label = name === "pending" ? "접수" : name === "processing" ? "처리중" : "완료";
                            return [`${v}건`, label];
                          }}
                          contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                        />
                        <Bar dataKey="pending" name="접수" stackId="a" fill="#9CA3AF" />
                        <Bar dataKey="processing" name="처리중" stackId="a" fill="#2563EB" />
                        <Bar dataKey="completed" name="완료" stackId="a" fill="#10B981" radius={[0, 3, 3, 0]}>
                          <LabelList
                            dataKey="total"
                            position="right"
                            style={{ fontSize: 11, fill: "#374151", fontFamily: FF }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  );
                })()}
              </div>

              {/* 월별 처리 추이 */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px", fontFamily: FF }}>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 10 }}>월별 처리 추이</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                      <span style={{ width: 20, height: 2, backgroundColor: "#2563EB", display: "inline-block" }} />
                      접수
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                      <span style={{ width: 20, height: 2, backgroundColor: "#10B981", display: "inline-block" }} />
                      답변
                    </div>
                  </div>
                </div>
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={stats.monthlyTrends} margin={{ top: 20, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" stroke="#F3F4F6" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(v: number, name: string) => [`${v.toLocaleString()}건`, name === "petitions" ? "접수" : "답변"]}
                      contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                    />
                    <Line type="monotone" dataKey="petitions" name="접수" stroke="#2563EB" strokeWidth={2}
                      dot={{ r: 4, fill: "#2563EB", strokeWidth: 0 }}
                      label={{ position: "top", fontSize: 11, fill: "#6B7280", fontFamily: FF }} />
                    <Line type="monotone" dataKey="responses" name="답변" stroke="#10B981" strokeWidth={2}
                      dot={{ r: 4, fill: "#10B981", strokeWidth: 0 }}
                      label={{ position: "top", fontSize: 11, fill: "#6B7280", fontFamily: FF }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Row 2: 민원 처리 소요일 분포 + 민원 유형별 분포 */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>

              {/* 민원 처리 소요일 분포 */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px", fontFamily: FF }}>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 10 }}>민원 처리 소요일 분포</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                      <span style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: "#2563EB", display: "inline-block" }} />
                      처리 건수
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                      <span style={{ width: 20, height: 2, backgroundColor: "#F59E0B", display: "inline-block" }} />
                      누적 비율(%)
                    </div>
                  </div>
                </div>
                {(stats.processingTimeDist ?? []).every(d => d.count === 0) ? (
                  <div style={{ height: 240, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                    완료된 민원 데이터가 없습니다.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={240}>
                    <ComposedChart data={stats.processingTimeDist ?? []} margin={{ top: 20, right: 40, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="2 4" stroke="#F3F4F6" vertical={false} />
                      <XAxis dataKey="range" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} allowDecimals={false} />
                      <YAxis yAxisId="right" orientation="right" domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                      <Tooltip
                        formatter={(v: number, name: string) => name === "count" ? [`${v}건`, "처리 건수"] : [`${v}%`, "누적 비율"]}
                        contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                      />
                      <Bar yAxisId="left" dataKey="count" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={40}>
                        <LabelList dataKey="count" position="top" style={{ fontSize: 11, fill: "#374151", fontFamily: FF }} />
                      </Bar>
                      <Line yAxisId="right" type="monotone" dataKey="cumulative" stroke="#F59E0B" strokeWidth={2} dot={{ r: 4, fill: "#F59E0B", strokeWidth: 0 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </div>

              {/* 민원 유형별 분포 — 감성 도넛과 동일 UI */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px", fontFamily: FF }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>민원 유형별 분포</div>
                <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 20 }}>저장된 카테고리 기준</div>
                {!tStats || !tStats.categoryDistribution?.length ? (
                  <div style={{ height: 220, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>데이터가 없습니다.</div>
                ) : (() => {
                  const _total = tStats.categoryDistribution.reduce((s: number, d: any) => s + d.value, 0);
                  const _items = tStats.categoryDistribution.slice(0, 5);
                  return (
                    <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
                      <div style={{ position: "relative", width: 200, height: 200, flexShrink: 0 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={_items} cx="50%" cy="50%" innerRadius={56} outerRadius={90} dataKey="value" stroke="none" paddingAngle={2}>
                              {_items.map((_: any, i: number) => <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />)}
                            </Pie>
                            <Tooltip
                              formatter={(v: number, _s: string, p: any) => [`${v.toLocaleString()}건`, p.payload.name]}
                              contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                        <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", textAlign: "center", pointerEvents: "none" }}>
                          <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 2 }}>전체</div>
                          <div style={{ fontSize: 20, fontWeight: 700, color: "#111827", lineHeight: 1 }}>{_total.toLocaleString()}</div>
                          <div style={{ fontSize: 11, color: "#6B7280", marginTop: 2 }}>건</div>
                        </div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1, minWidth: 0 }}>
                        {_items.map((item: any, i: number) => {
                          const pct = _total > 0 ? (( item.value / _total) * 100).toFixed(1) : "0.0";
                          return (
                            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: DIST_COLORS[i % DIST_COLORS.length], display: "inline-block", flexShrink: 0 }} />
                              <span style={{ fontSize: 14, color: "#374151", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span>
                              <span style={{ fontSize: 15, fontWeight: 600, color: "#111827", flexShrink: 0 }}>{pct}%</span>
                              <span style={{ fontSize: 13, color: "#9CA3AF", flexShrink: 0 }}>({item.value.toLocaleString()}건)</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Row 3 + Row 4: 분류별 분포 */}
            {tStats && (
              <div style={{ display: "flex", flexDirection: "column", gap: 20, fontFamily: FF }}>

                {/* Row 3: 대분류별 분포 + 중분류별 분포 */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>

                  {/* 대분류별 분포 */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>대분류별 분포</div>
                    <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>대분류 기준 민원 현황</div>
                    {tStats.mainCategoryDistribution?.length > 0 ? (
                      <ResponsiveContainer width="100%" height={Math.max(200, tStats.mainCategoryDistribution.slice(0, 12).length * 30)}>
                        <BarChart data={tStats.mainCategoryDistribution.slice(0, 12)} layout="vertical"
                          margin={{ top: 5, right: 60, left: 8, bottom: 5 }} barSize={14}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F3F4F6" />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <YAxis dataKey="name" type="category" width={110}
                            tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(v: number) => [`${v.toLocaleString()}건`, "민원 수"]}
                            contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }} />
                          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                            {tStats.mainCategoryDistribution.slice(0, 12).map((_: any, i: number) => (
                              <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                            ))}
                            <LabelList dataKey="value" position="right" style={{ fontSize: 11, fill: "#374151", fontFamily: FF }} />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div style={{ height: 150, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>데이터가 없습니다.</div>
                    )}
                  </div>

                  {/* 중분류별 분포 */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>중분류별 분포</div>
                    <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>중분류 기준 민원 현황</div>
                    {tStats.subCategoryDistribution?.length > 0 ? (
                      <ResponsiveContainer width="100%" height={Math.max(200, tStats.subCategoryDistribution.slice(0, 15).length * 30)}>
                        <BarChart data={tStats.subCategoryDistribution.slice(0, 15)} layout="vertical"
                          margin={{ top: 5, right: 60, left: 8, bottom: 5 }} barSize={14}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F3F4F6" />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <YAxis dataKey="name" type="category" width={110}
                            tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(v: number) => [`${v.toLocaleString()}건`, "민원 수"]}
                            contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }} />
                          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                            {tStats.subCategoryDistribution.slice(0, 15).map((_: any, i: number) => (
                              <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                            ))}
                            <LabelList dataKey="value" position="right" style={{ fontSize: 11, fill: "#374151", fontFamily: FF }} />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div style={{ height: 150, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>데이터가 없습니다.</div>
                    )}
                  </div>
                </div>

                {/* Row 4: 소분류별 분포 (2열 중 1열) */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>소분류별 분포</div>
                    <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>소분류 기준 민원 현황 (상위 20개)</div>
                    {tStats.detailCategoryDistribution?.length > 0 ? (
                      <ResponsiveContainer width="100%" height={Math.max(200, tStats.detailCategoryDistribution.slice(0, 20).length * 30)}>
                        <BarChart data={tStats.detailCategoryDistribution.slice(0, 20)} layout="vertical"
                          margin={{ top: 5, right: 60, left: 8, bottom: 5 }} barSize={14}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F3F4F6" />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <YAxis dataKey="name" type="category" width={110}
                            tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(v: number) => [`${v.toLocaleString()}건`, "민원 수"]}
                            contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }} />
                          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                            {tStats.detailCategoryDistribution.slice(0, 20).map((_: any, i: number) => (
                              <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                            ))}
                            <LabelList dataKey="value" position="right" style={{ fontSize: 11, fill: "#374151", fontFamily: FF }} />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div style={{ height: 150, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>데이터가 없습니다.</div>
                    )}
                  </div>
                  <div />
                </div>

              </div>
            )}

          </TabsContent>

        <TabsContent value="ai-analysis">
          {sentimentLoading ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: 400, color: "#9CA3AF", fontFamily: FF }}>
              <div style={{ textAlign: "center" }}>
                <Smile style={{ width: 48, height: 48, margin: "0 auto 12px", opacity: 0.4 }} />
                <div style={{ fontSize: 15 }}>감성 분석 중...</div>
              </div>
            </div>
          ) : sentimentData?.data ? (
            <div style={{ fontFamily: FF }}>

           

              {/* ── KPI 카드 4개 ── */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginTop: 34, marginBottom: 24, fontFamily: FF }}>
                {/* 전체 */}
                <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>전체</span>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                    <span style={{ fontSize: 32, fontWeight: 700, color: "#374151", lineHeight: 1.1 }}>{sentimentData.data.summary.total.toLocaleString()}</span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "#374151" }}>건</span>
                  </div>
                </div>
                {/* 긍정 */}
                <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>긍정</span>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                    <span style={{ fontSize: 32, fontWeight: 700, color: "#16A34A", lineHeight: 1.1 }}>{sentimentData.data.summary.positive.toLocaleString()}</span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "#16A34A" }}>건</span>
                  </div>
                  <span style={{ fontSize: 13, color: "#16A34A", fontWeight: 500 }}>
                    {sentimentData.data.summary.total > 0 ? `${Math.round(sentimentData.data.summary.positive / sentimentData.data.summary.total * 100)}%` : "0%"}
                  </span>
                </div>
                {/* 중립 */}
                <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>중립</span>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                    <span style={{ fontSize: 32, fontWeight: 700, color: "#6B7280", lineHeight: 1.1 }}>{sentimentData.data.summary.neutral.toLocaleString()}</span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "#6B7280" }}>건</span>
                  </div>
                  <span style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>
                    {sentimentData.data.summary.total > 0 ? `${Math.round(sentimentData.data.summary.neutral / sentimentData.data.summary.total * 100)}%` : "0%"}
                  </span>
                </div>
                {/* 부정 */}
                <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>부정</span>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                    <span style={{ fontSize: 32, fontWeight: 700, color: "#DC2626", lineHeight: 1.1 }}>{sentimentData.data.summary.negative.toLocaleString()}</span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "#DC2626" }}>건</span>
                  </div>
                  <span style={{ fontSize: 13, color: "#DC2626", fontWeight: 500 }}>
                    {sentimentData.data.summary.total > 0 ? `${Math.round(sentimentData.data.summary.negative / sentimentData.data.summary.total * 100)}%` : "0%"}
                  </span>
                </div>
              </div>

              {/* ── Row1: 감성 비율 + 키워드 Top5 ── */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>

                {/* 감성 비율 도넛 */}
                <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 20 }}>감성 비율</div>
                  {sentimentData.data.summary.total === 0 ? (
                    <div style={{ height: 220, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                      데이터가 없습니다.
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
                      <div style={{ position: "relative", width: 200, height: 200, flexShrink: 0 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={[
                                { name: "긍정", value: sentimentData.data.summary.positive },
                                { name: "중립", value: sentimentData.data.summary.neutral },
                                { name: "부정", value: sentimentData.data.summary.negative },
                              ]}
                              cx="50%" cy="50%"
                              innerRadius={56} outerRadius={90}
                              dataKey="value"
                              stroke="none"
                              paddingAngle={2}
                            >
                              <Cell fill="#16A34A" />
                              <Cell fill="#9CA3AF" />
                              <Cell fill="#EF4444" />
                            </Pie>
                            <Tooltip
                              formatter={(v: number, name: string) => [`${(v as number).toLocaleString()}건`, name]}
                              contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                        <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", textAlign: "center", pointerEvents: "none" }}>
                          <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 2 }}>전체</div>
                          <div style={{ fontSize: 20, fontWeight: 700, color: "#111827", lineHeight: 1 }}>{sentimentData.data.summary.total.toLocaleString()}</div>
                          <div style={{ fontSize: 11, color: "#6B7280", marginTop: 2 }}>건</div>
                        </div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
                        {([
                          { label: "긍정", color: "#16A34A", value: sentimentData.data.summary.positive },
                          { label: "중립", color: "#9CA3AF", value: sentimentData.data.summary.neutral },
                          { label: "부정", color: "#EF4444", value: sentimentData.data.summary.negative },
                        ] as const).map((item) => {
                          const pct = sentimentData.data.summary.total > 0
                            ? ((item.value / sentimentData.data.summary.total) * 100).toFixed(1)
                            : "0.0";
                          return (
                            <div key={item.label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: item.color, display: "inline-block", flexShrink: 0 }} />
                              <span style={{ fontSize: 15, color: "#374151", minWidth: 28 }}>{item.label}</span>
                              <span style={{ fontSize: 15, fontWeight: 600, color: "#111827" }}>{pct}%</span>
                              <span style={{ fontSize: 13, color: "#9CA3AF" }}>({item.value.toLocaleString()}건)</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* 키워드 Top5 */}
                <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                  <div style={{ display: "flex", borderBottom: "1px solid #E5E7EB", marginBottom: 16, marginTop: -8 }}>
                    {([
                      { v: "positive" as const, l: "긍정 키워드 Top5" },
                      { v: "negative" as const, l: "부정 키워드 Top5" },
                    ]).map(t => (
                      <button
                        key={t.v}
                        onClick={() => setKeywordTab(t.v)}
                        style={{
                          flex: 1,
                          padding: "10px 0",
                          fontSize: 14,
                          fontWeight: keywordTab === t.v ? 600 : 400,
                          color: keywordTab === t.v ? "#111827" : "#6B7280",
                          background: "none",
                          border: "none",
                          borderBottom: keywordTab === t.v ? "2px solid #111827" : "2px solid transparent",
                          cursor: "pointer",
                          fontFamily: FF,
                          marginBottom: -1,
                          outline: "none",
                        }}
                      >
                        {t.l}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const keywords = keywordTab === "positive"
                      ? sentimentData.data.topPositiveKeywords
                      : sentimentData.data.topNegativeKeywords;
                    if (keywords.length === 0) {
                      return (
                        <div style={{ padding: "40px 0", textAlign: "center", color: "#9CA3AF", fontSize: 15 }}>
                          키워드 데이터가 없습니다.
                        </div>
                      );
                    }
                    return (
                      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: FF }}>
                        <tbody>
                          {keywords.slice(0, 5).map((kw, i) => (
                            <tr key={i} style={{ borderBottom: i < keywords.slice(0, 5).length - 1 ? "1px solid #F3F4F6" : "none" }}>
                              <td style={{ padding: "10px 8px", fontSize: 13, color: "#9CA3AF", width: 36 }}>{i + 1}위</td>
                              <td style={{ padding: "10px 8px", fontSize: 15, color: "#111827", fontWeight: 500 }}>{kw.keyword}</td>
                              <td style={{ padding: "10px 8px", fontSize: 15, color: "#374151", textAlign: "right" }}>{kw.count}회</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              </div>

              {/* ── Row2: 부서별 감성 분포 ── */}
              <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24, marginBottom: 20 }}>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 10 }}>부서별 감성 분포</div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                      {[
                        { label: "긍정", color: "#16A34A" },
                        { label: "중립", color: "#9CA3AF" },
                        { label: "부정", color: "#EF4444" },
                      ].map(({ label, color }) => (
                        <div key={label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                          <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: color, display: "inline-block" }} />
                          {label}
                        </div>
                      ))}
                    </div>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>단위: 건</span>
                  </div>
                </div>
                {sentimentData.data.byDepartment.length === 0 ? (
                  <div style={{ height: 300, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                    데이터가 없습니다.
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={360}>
                      <BarChart
                        data={sentimentData.data.byDepartment}
                        margin={{ top: 16, right: 24, left: 0, bottom: 64 }}
                        barSize={18}
                      >
                        <CartesianGrid strokeDasharray="2 4" stroke="#F3F4F6" vertical={false} />
                        <XAxis
                          dataKey="department"
                          tick={{ fontSize: 11, fill: "#6B7280", fontFamily: FF }}
                          axisLine={false}
                          tickLine={false}
                          angle={-35}
                          textAnchor="end"
                          interval={0}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          formatter={(v: number, name: string) => {
                            const lbl = name === "positive" ? "긍정" : name === "neutral" ? "중립" : "부정";
                            return [`${v}건`, lbl];
                          }}
                          contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                        />
                        <Bar dataKey="positive" name="긍정" stackId="a" fill="#16A34A">
                          <LabelList dataKey="positive" position="center"
                            style={{ fontSize: 10, fill: "#fff", fontFamily: FF, fontWeight: 600 }}
                            formatter={(v: number) => v >= 20 ? String(v) : ""} />
                        </Bar>
                        <Bar dataKey="neutral" name="중립" stackId="a" fill="#9CA3AF">
                          <LabelList dataKey="neutral" position="center"
                            style={{ fontSize: 10, fill: "#fff", fontFamily: FF, fontWeight: 600 }}
                            formatter={(v: number) => v >= 20 ? String(v) : ""} />
                        </Bar>
                        <Bar dataKey="negative" name="부정" stackId="a" fill="#EF4444" radius={[3, 3, 0, 0]}>
                          <LabelList dataKey="negative" position="insideTop"
                            style={{ fontSize: 10, fill: "#fff", fontFamily: FF, fontWeight: 600 }}
                            formatter={(v: number) => v >= 15 ? String(v) : ""} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                    <div style={{ textAlign: "center", fontSize: 13, color: "#9CA3AF", marginTop: 4 }}>
                      중 {sentimentData.data.byDepartment.length}개 부서
                    </div>
                  </>
                )}
              </div>

              {/* ── Row3: 최근 30일 감성 트렌드 ── */}
              <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 10 }}>최근 30일 감성 트렌드</div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                      {[
                        { label: "긍정", color: "#16A34A" },
                        { label: "중립", color: "#9CA3AF" },
                        { label: "부정", color: "#EF4444" },
                      ].map(({ label, color }) => (
                        <div key={label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                          <span style={{ width: 20, height: 2, backgroundColor: color, display: "inline-block" }} />
                          {label}
                        </div>
                      ))}
                    </div>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>단위: 건</span>
                  </div>
                </div>
                {sentimentData.data.recentTrend.length === 0 ? (
                  <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                    트렌드 데이터가 없습니다.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={sentimentData.data.recentTrend} margin={{ top: 8, right: 24, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="2 4" stroke="#F3F4F6" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: string) => v.slice(5)}
                        interval={4}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(v: number, name: string) => {
                          const lbl = name === "positive" ? "긍정" : name === "neutral" ? "중립" : "부정";
                          return [`${v}건`, lbl];
                        }}
                        contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                      />
                      <Line type="monotone" dataKey="positive" name="긍정" stroke="#16A34A" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="neutral" name="중립" stroke="#9CA3AF" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="negative" name="부정" stroke="#EF4444" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>

            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: 500, color: "#9CA3AF", fontFamily: FF }}>
              <Smile style={{ width: 48, height: 48, marginBottom: 16, opacity: 0.4 }} />
              <div style={{ fontSize: 15 }}>분석할 민원 데이터가 없습니다.</div>
            </div>
          )}

          {/* ── 키워드 분석 (학습 데이터 기반) ── */}
          {tStats && (
            <div style={{ marginTop: 28, display: "flex", flexDirection: "column", gap: 20, fontFamily: FF }}>

              {/* 상위 키워드 분석 */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>상위 키워드 분석</div>
                <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>전체 민원에서 가장 많이 등장하는 키워드 (상위 20개)</div>
                {tStats.topKeywords?.length > 0 ? (
                  <ResponsiveContainer width="100%" height={500}>
                    <BarChart data={tStats.topKeywords.slice(0, 20)} layout="vertical"
                      margin={{ top: 5, right: 30, left: 80, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                      <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                      <YAxis dataKey="word" type="category" width={70}
                        tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                      <Tooltip formatter={(v: number) => [`${v.toLocaleString()}회`, "출현 횟수"]}
                        contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }} />
                      <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                        {tStats.topKeywords.slice(0, 20).map((_: any, i: number) => (
                          <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div style={{ height: 160, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>키워드 데이터가 없습니다.</div>
                )}
              </div>

              {/* 부서별 키워드 카드 */}
              {tStats.departmentTopKeywords?.length > 0 && (
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: "#374151", marginBottom: 12 }}>부서별 상위 키워드</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
                    {tStats.departmentTopKeywords.slice(0, 6).map((dept: any, index: number) => (
                      <div key={dept.department} style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 20 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                          <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: DIST_COLORS[index % DIST_COLORS.length], flexShrink: 0, display: "inline-block" }} />
                          <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>{dept.department}</span>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {dept.keywords.slice(0, 5).map((kw: any, kwIndex: number) => (
                            <div key={kw.word} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <span style={{ fontSize: 13, color: "#6B7280" }}>{kwIndex + 1}. {kw.word}</span>
                              <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>{kw.count.toLocaleString()}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          )}

        </TabsContent>


        <TabsContent value="knowledge-graph">
          <div style={{ fontFamily: FF, marginTop: 20 }}>
            {/* ── 그래프 카드 ── */}
            <div ref={graphCardRef} style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24, overflow: "hidden" }}>
              {/* 타이틀 + 설명 */}
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>민원 연관 관계 시각화</div>
                <div style={{ fontSize: 13, color: "#6B7280" }}>항목을 클릭하여 상세 정보 확인, 드래그하여 위치 조정, 마우스 휠로 확대/축소하세요.</div>
              </div>
              {knowledgeGraphLoading ? (
                <div style={{ height: 600, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                  <div style={{ textAlign: "center" }}>
                    <Network style={{ width: 48, height: 48, margin: "0 auto 12px", opacity: 0.4 }} />
                    <div>그래프 데이터 로딩 중...</div>
                  </div>
                </div>
              ) : knowledgeGraphNodes.length > 0 ? (
                <>
                  {/* 범례 */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginBottom: 16 }}>
                    {[
                      { label: "민원유형",     color: "#3B82F6", count: knowledgeGraphData?.data?.metadata?.node_types?.petition_type },
                      { label: "부서",         color: "#10B981", count: knowledgeGraphData?.data?.metadata?.node_types?.department },
                      { label: "민원 키워드",   color: "#F59E0B", count: knowledgeGraphData?.data?.metadata?.node_types?.keyword },
                      { label: "민원 처리 기준", color: "#8B5CF6", count: knowledgeGraphData?.data?.metadata?.node_types?.regulation },
                      { label: "민원 처리 단계", color: "#EF4444", count: knowledgeGraphData?.data?.metadata?.node_types?.process_step },
                      { label: "지역",          color: "#14B8A6", count: knowledgeGraphData?.data?.metadata?.node_types?.location },
                    ].map(({ label, color, count }) => (
                      <div key={label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: color, display: "inline-block", flexShrink: 0 }} />
                        {label} ({count ?? 0})
                      </div>
                    ))}
                  </div>
                  {/* 그래프 — overflow 없이 직접 렌더링 */}
                  <KnowledgeGraph
                    nodes={knowledgeGraphNodes}
                    links={knowledgeGraphLinks}
                    width={graphWidth}
                    height={700}
                    onNodeClick={() => {}}
                    onLinkClick={() => {}}
                  />
                </>
              ) : (
                <div style={{ height: 600, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 15 }}>
                  <div style={{ textAlign: "center" }}>
                    <Network style={{ width: 48, height: 48, margin: "0 auto 12px", opacity: 0.4 }} />
                    <div>연관 관계 데이터가 없습니다.</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ══════════════════════════════════════════
            학습 데이터 품질 탭
        ══════════════════════════════════════════ */}
        <TabsContent value="data-quality">
          <div style={{ fontFamily: FF, marginTop: 20 }}>
            {tStats ? (() => {
              const _total = Math.max(tStats.completenessStats?.total ?? 1, 1);
              const deptAccuracy = Math.round((tStats.completenessStats?.withDepartment ?? 0) / _total * 10000) / 100;
              const answerQuality = tStats.summary?.totalFeedbacks > 0
                ? Math.round(tStats.summary.approvedFeedbacks / tStats.summary.totalFeedbacks * 10000) / 100
                : Math.round((tStats.completenessStats?.withResponse ?? 0) / _total * 10000) / 100;
              const dataCompleteness = Math.round(
                ((tStats.completenessStats?.withDepartment ?? 0) +
                 (tStats.completenessStats?.withCategory ?? 0) +
                 (tStats.completenessStats?.withMainCategory ?? 0) +
                 (tStats.completenessStats?.withResponse ?? 0)) / (_total * 4) * 10000
              ) / 100;

              const completenessData = [
                { name: "부서 분류", value: tStats.completenessStats?.withDepartment ?? 0, total: _total },
                { name: "민원 유형", value: tStats.completenessStats?.withCategory ?? 0, total: _total },
                { name: "대분류",   value: tStats.completenessStats?.withMainCategory ?? 0, total: _total },
                { name: "답변 완료", value: tStats.completenessStats?.withResponse ?? 0, total: _total },
                { name: "피드백 제출", value: tStats.completenessStats?.withFeedback ?? 0, total: _total },
              ];
              const radarData = completenessData.map(item => ({
                subject: item.name,
                완료율: item.total > 0 ? Math.round((item.value / item.total) * 100) : 0,
                fullMark: 100,
              }));

              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

                  {/* KPI 4개 카드 */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16 }}>
                    {[
                      { label: "전체 민원 수",    value: (tStats.summary?.totalPetitions ?? 0).toLocaleString(), unit: "건", color: "#2563EB" },
                      { label: "학습 가능 데이터", value: (tStats.trainableData?.total ?? 0).toLocaleString(), unit: "건", color: "#16A34A" },
                      { label: "부서 수",         value: String(tStats.summary?.uniqueDepartments ?? 0),         unit: "개", color: "#7C3AED" },
                      { label: "분류 카테고리",    value: String(tStats.summary?.uniqueCategories ?? 0),          unit: "개", color: "#D97706" },
                    ].map(({ label, value, unit, color }) => (
                      <div key={label} style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                        <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                          <span style={{ fontSize: 32, fontWeight: 700, color, lineHeight: 1.1 }}>{value}</span>
                          <span style={{ fontSize: 14, fontWeight: 500, color }}>{unit}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 데이터 완성도 + 데이터 품질 지표 */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>

                    {/* 데이터 완성도 (레이더 차트) */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>데이터 완성도</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>학습에 필요한 필드별 입력 현황</div>
                      <ResponsiveContainer width="100%" height={320}>
                        <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="70%">
                          <PolarGrid />
                          <PolarAngleAxis dataKey="subject" tick={{ fontSize: 12, fontFamily: FF, fill: "#374151" }} />
                          <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "#9CA3AF" }} />
                          <Radar name="완료율" dataKey="완료율" stroke="#10b981" fill="#10b981" fillOpacity={0.45} />
                          <Tooltip
                            formatter={(v: number) => [`${v}%`, "완료율"]}
                            contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                          />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>

                    {/* 데이터 품질 지표 (Progress bars) */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>데이터 품질 지표</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 20 }}>각 항목별 입력 완료율</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                        {completenessData.map(item => {
                          const pct = item.total > 0 ? Math.round((item.value / item.total) * 100) : 0;
                          return (
                            <div key={item.name} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                                <span style={{ fontWeight: 600, color: "#374151" }}>{item.name}</span>
                                <span style={{ color: "#6B7280" }}>
                                  {item.value.toLocaleString()} / {item.total.toLocaleString()} ({pct}%)
                                </span>
                              </div>
                              <Progress value={pct} className="h-2" />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 피드백 현황 */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>피드백 현황</div>
                    <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>AI 답변에 대한 사용자 피드백 통계</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
                      {[
                        { label: "전체 피드백",   value: (tStats.summary?.totalFeedbacks ?? 0).toLocaleString(),    color: "#2563EB" },
                        { label: "승인된 피드백",  value: (tStats.summary?.approvedFeedbacks ?? 0).toLocaleString(), color: "#16A34A" },
                        { label: "반려된 피드백",  value: (tStats.summary?.rejectedFeedbacks ?? 0).toLocaleString(), color: "#DC2626" },
                      ].map(({ label, value, color }) => (
                        <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
                          <span style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                          <span style={{ fontSize: 28, fontWeight: 700, color }}>{value}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 부서별 학습 가능 데이터 + 텍스트 길이 분포 — 2열 */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>

                    {/* 부서별 학습 가능 데이터 */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>부서별 학습 가능 데이터</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>승인된 피드백이 있는 민원의 부서별 분포 (상위 15개)</div>
                      {Object.keys(tStats.trainableData?.byDepartment ?? {}).length > 0 ? (
                        <ResponsiveContainer width="100%" height={400}>
                          <BarChart
                            data={Object.entries(tStats.trainableData.byDepartment)
                              .sort((a: any, b: any) => b[1] - a[1])
                              .slice(0, 15)
                              .map(([name, value]) => ({ name, value }))}
                            layout="vertical"
                            margin={{ top: 5, right: 30, left: 100, bottom: 5 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                            <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                            <YAxis dataKey="name" type="category" width={90}
                              tick={{ fontSize: 11, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                            <Tooltip
                              formatter={(v: number) => [`${v.toLocaleString()}건`, "학습 데이터"]}
                              contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                            />
                            <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                              {Object.entries(tStats.trainableData.byDepartment)
                                .sort((a: any, b: any) => b[1] - a[1])
                                .slice(0, 15)
                                .map((_: any, i: number) => (
                                  <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                                ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div style={{ height: 200, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#9CA3AF", gap: 8 }}>
                          <AlertCircle style={{ width: 36, height: 36, color: "#D1D5DB" }} />
                          <p style={{ fontSize: 14 }}>아직 학습 가능한 데이터가 없습니다.</p>
                          <p style={{ fontSize: 13 }}>민원에 대한 피드백이 승인되면 여기에 표시됩니다.</p>
                        </div>
                      )}
                    </div>

                    {/* 텍스트 길이 분포 */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>텍스트 길이 분포</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>민원 본문 길이에 따른 분포 (학습 데이터 품질 지표)</div>
                      {tStats.textLengthDistribution?.length > 0 ? (
                        <>
                          <ResponsiveContainer width="100%" height={260}>
                            <BarChart data={tStats.textLengthDistribution}
                              margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                              <XAxis dataKey="range" tick={{ fontSize: 12, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                              <YAxis tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                              <Tooltip formatter={(v: number) => [`${v.toLocaleString()}건`, "민원 수"]}
                                contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }} />
                              <Bar dataKey="count" name="민원 수" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                          <div style={{ marginTop: 10, fontSize: 12, color: "#9CA3AF" }}>
                            * 텍스트 길이가 너무 짧거나(0-100자) 너무 긴(1000자+) 경우 학습 품질에 영향을 줄 수 있습니다.
                          </div>
                        </>
                      ) : (
                        <div style={{ height: 150, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>데이터가 없습니다.</div>
                      )}
                    </div>

                  </div>

                  {/* 데이터셋 요약 */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 16 }}>데이터셋 요약</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                        {[
                          { label: "등록된 데이터셋", value: `${tStats.summary?.totalDatasets ?? 0}개`, color: "#2563EB" },
                          {
                            label: "학습률", color: "#16A34A",
                            value: `${tStats.summary?.totalPetitions > 0
                              ? ((tStats.trainableData?.total ?? 0) / tStats.summary.totalPetitions * 100).toFixed(1)
                              : 0}%`,
                          },
                          { label: "부서 분류 정확도", value: `${deptAccuracy.toFixed(1)}%`, color: deptAccuracy >= 85 ? "#16A34A" : "#D97706" },
                          { label: "데이터 완전성",    value: `${dataCompleteness.toFixed(1)}%`, color: dataCompleteness >= 70 ? "#16A34A" : "#D97706" },
                          { label: "답변 품질 점수",   value: `${answerQuality.toFixed(1)}%`,   color: answerQuality >= 80 ? "#16A34A" : "#D97706" },
                        ].map(({ label, value, color }) => (
                          <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ fontSize: 12, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                            <span style={{ fontSize: 22, fontWeight: 700, color }}>{value}</span>
                          </div>
                        ))}
                      </div>
                      <div style={{ backgroundColor: "#F9FAFB", border: "1px solid #F3F4F6", borderRadius: 8, padding: 20 }}>
                        <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 10 }}>학습 데이터 권장 사항</div>
                        <ul style={{ fontSize: 13, color: "#6B7280", display: "flex", flexDirection: "column", gap: 6 }}>
                          <li>• 부서당 최소 100건 이상의 학습 데이터 권장</li>
                          <li>• 텍스트 길이는 100–500자 범위가 최적</li>
                          <li>• 정기적인 피드백 승인으로 데이터 품질 유지</li>
                          <li>• 다양한 민원 유형을 골고루 수집</li>
                          <li style={{ color: deptAccuracy >= 85 ? "#16A34A" : "#D97706" }}>
                            {deptAccuracy >= 85 ? "✓" : "✗"} 부서 분류 정확도 {deptAccuracy.toFixed(1)}%
                            ({deptAccuracy >= 85 ? "85% 기준 달성" : "85% 기준 미달"})
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>

                </div>
              );
            })() : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: 400, color: "#9CA3AF" }}>
                <Brain style={{ width: 48, height: 48, marginBottom: 16, opacity: 0.4 }} />
                <div style={{ fontSize: 15 }}>학습 데이터를 불러오는 중입니다...</div>
              </div>
            )}
          </div>
        </TabsContent>

        {/* ══════════════════════════════════════════
            AI 데이터 현황 탭
        ══════════════════════════════════════════ */}
        <TabsContent value="ai-data">
          <div style={{ fontFamily: FF, marginTop: 20, display: "flex", flexDirection: "column", gap: 20 }}>
            {(() => {
              const vocStats = vocStatsRaw;
              const _total = Math.max(tStats?.completenessStats?.total ?? 1, 1);
              const vocVectorCount = vocStats?.vectorsInStore ?? vocStats?.totalRecords ?? 0;
              const deptAccuracy = Math.round((tStats?.completenessStats?.withDepartment ?? 0) / _total * 10000) / 100;
              const answerQuality = (tStats?.summary?.totalFeedbacks ?? 0) > 0
                ? Math.round(tStats.summary.approvedFeedbacks / tStats.summary.totalFeedbacks * 10000) / 100
                : Math.round((tStats?.completenessStats?.withResponse ?? 0) / _total * 10000) / 100;
              const vocCoverage = Math.min(100, Math.round(vocVectorCount / _total * 10000) / 100);
              const dataCompleteness = Math.round(
                ((tStats?.completenessStats?.withDepartment ?? 0) +
                 (tStats?.completenessStats?.withCategory ?? 0) +
                 (tStats?.completenessStats?.withMainCategory ?? 0) +
                 (tStats?.completenessStats?.withResponse ?? 0)) / (_total * 4) * 10000
              ) / 100;

              return (
                <>
                  {/* ── VOC 임베딩 학습 데이터 ── */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>VOC 임베딩 학습 데이터</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>VOC 레코드에서 생성된 벡터 데이터</div>
                    </div>
                    {vocStats?.available ? (
                      <>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 12 }}>
                          {[
                            { label: "전체 VOC 레코드", value: vocStats.totalRecords?.toLocaleString() ?? "0", color: "#6366F1" },
                            { label: "벡터 저장소",     value: vocStats.vectorsInStore?.toLocaleString() ?? "0", color: "#16A34A" },
                            { label: "파일 크기",       value: `${vocStats.fileSizeMB ?? 0} MB`,               color: "#2563EB" },
                            { label: "벡터화율",        value: `${vocStats.totalRecords ? ((vocStats.vectorsInStore ?? 0) / vocStats.totalRecords * 100).toFixed(1) : 0}%`, color: "#7C3AED" },
                          ].map(({ label, value, color }) => (
                            <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
                              <span style={{ fontSize: 15, color: "#6B7280", fontWeight: 500 }}>{label}</span>
                              <span style={{ fontSize: 32, fontWeight: 700, color }}>{value}</span>
                            </div>
                          ))}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#9CA3AF" }}>
                          <Target style={{ width: 14, height: 14 }} />
                          최종 수정: {vocStats.lastModified ? new Date(vocStats.lastModified).toLocaleDateString("ko-KR") : "-"}
                          <span style={{ marginLeft: "auto", fontSize: 12, padding: "2px 8px", border: "1px solid #E5E7EB", borderRadius: 4, color: "#6B7280" }}>384차원 임베딩</span>
                        </div>
                      </>
                    ) : (
                      <div style={{ padding: "24px 0", textAlign: "center", color: "#9CA3AF", fontSize: 14 }}>
                        VOC 임베딩 데이터를 불러오는 중이거나 사용할 수 없습니다.
                      </div>
                    )}
                  </div>

                  {/* ── 벡터 임베딩 현황 + 학습 데이터 품질 메트릭 ── */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>

                    {/* 벡터 임베딩 현황 */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>벡터 임베딩 현황</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 20 }}>VOC 데이터 기반 임베딩 벡터 저장소 현황</div>
                      {vocStats?.available ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                            {[
                              { label: "저장된 벡터", value: vocStats.vectorsInStore?.toLocaleString() ?? "0", color: "#6366F1", Icon: Zap },
                              { label: "벡터 차원",   value: "384",                                             color: "#16A34A", Icon: Target },
                            ].map(({ label, value, color, Icon }) => (
                              <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "20px 16px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                                <Icon style={{ width: 28, height: 28, color }} />
                                <span style={{ fontSize: 28, fontWeight: 700, color }}>{value}</span>
                                <span style={{ fontSize: 15, color: "#6B7280" }}>{label}</span>
                              </div>
                            ))}
                          </div>
                          <div style={{ backgroundColor: "#F9FAFB", border: "1px solid #F3F4F6", borderRadius: 8, padding: 16 }}>
                            <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 10 }}>임베딩 모델 정보</div>
                            {[
                              ["모델",        "multilingual-e5-small"],
                              ["언어",        "다국어 (한국어 최적화)"],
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
                        <div style={{ height: 200, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#9CA3AF", gap: 8 }}>
                          <AlertCircle style={{ width: 36, height: 36, color: "#D1D5DB" }} />
                          <p style={{ fontSize: 14 }}>VOC 벡터 데이터가 없습니다.</p>
                          <p style={{ fontSize: 13 }}>VOC 임베딩 학습을 먼저 실행해주세요.</p>
                        </div>
                      )}
                    </div>

                    {/* 학습 데이터 품질 메트릭 */}
                    <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>학습 데이터 품질 메트릭</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 20 }}>AI 모델 학습 품질 평가 지표</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                        {[
                          { label: "부서 분류 정확도",  value: deptAccuracy,     color: "#16A34A", desc: "부서 분류 완료 민원 / 전체 민원" },
                          { label: "답변 품질 점수",    value: answerQuality,    color: "#2563EB", desc: (tStats?.summary?.totalFeedbacks ?? 0) > 0 ? `피드백 승인률 (${tStats.summary.approvedFeedbacks}/${tStats.summary.totalFeedbacks}건)` : "답변 완료율" },
                          { label: "VOC 벡터 커버리지", value: vocCoverage,      color: "#7C3AED", desc: `임베딩 벡터 ${vocVectorCount.toLocaleString()}개 / 전체 민원 ${_total.toLocaleString()}건` },
                          { label: "데이터 완전성",     value: dataCompleteness, color: "#D97706", desc: "부서·유형·대분류·답변 4개 필드 평균 완전율" },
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
                            {deptAccuracy >= 85
                              ? <CheckCircle style={{ width: 15, height: 15, color: "#16A34A" }} />
                              : <AlertCircle style={{ width: 15, height: 15, color: "#D97706" }} />}
                            품질 기준 현황
                          </div>
                          <ul style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
                            <li style={{ color: deptAccuracy >= 85 ? "#16A34A" : "#D97706" }}>
                              {deptAccuracy >= 85 ? "✓" : "✗"} 부서 분류 정확도 {deptAccuracy.toFixed(1)}%
                              ({deptAccuracy >= 85 ? "85% 기준 달성" : "85% 기준 미달"})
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
                    </div>
                  </div>

                  {/* ── 부서별 학습 데이터 분포 ── */}
                  <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>부서별 학습 데이터 분포</div>
                    <div style={{ fontSize: 13, color: "#9CA3AF", marginBottom: 16 }}>각 부서의 VOC 학습 데이터 비율 (상위 10개)</div>
                    {(tStats?.departmentDistribution?.length ?? 0) > 0 ? (
                      <ResponsiveContainer width="100%" height={350}>
                        <BarChart data={tStats.departmentDistribution.slice(0, 10)}
                          margin={{ top: 20, right: 30, left: 20, bottom: 60 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                          <XAxis dataKey="name" angle={-45} textAnchor="end" height={80}
                            tick={{ fontSize: 10, fill: "#374151", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                          <Tooltip
                            formatter={(v: number) => [`${v.toLocaleString()}건`, "데이터 수"]}
                            contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6, border: "1px solid #E5E7EB" }}
                          />
                          <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                            {tStats.departmentDistribution.slice(0, 10).map((_: any, i: number) => (
                              <Cell key={i} fill={DIST_COLORS[i % DIST_COLORS.length]} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 14 }}>
                        {tStats ? "데이터가 없습니다." : "데이터를 불러오는 중입니다..."}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </TabsContent>

        </Tabs>
      </main>
      <SiteFooter />
    </div>
  );
}