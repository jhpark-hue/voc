import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LabelList, Cell
} from "recharts";
import { Loader2, AlertCircle, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import Navigation from "@/components/Navigation";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import SiteFooter from "@/components/SiteFooter";
import "@/components/data-screens.css";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

function InfoTooltip({ text, size = 16 }: { text: string; size?: number }) {
  const [visible, setVisible] = useState(false);
  return (
    <span style={{ position: "relative", display: "inline-flex", alignItems: "center" }}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
    >
      <Info size={size} color="#9CA3AF" style={{ cursor: "default" }} />
      {visible && (
        <span style={{
          position: "absolute",
          top: "calc(100% + 6px)",
          left: "50%",
          transform: "translateX(-50%)",
          backgroundColor: "#1F2937",
          color: "#fff",
          fontSize: 12,
          fontFamily: FF,
          fontWeight: 400,
          padding: "8px 12px",
          borderRadius: 6,
          whiteSpace: "normal",
          width: "max-content",
          maxWidth: 280,
          lineHeight: 1.5,
          boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
          zIndex: 9999,
          pointerEvents: "none",
        }}>
          {text}
          <span style={{
            position: "absolute",
            bottom: "100%",
            left: "50%",
            transform: "translateX(-50%)",
            borderWidth: "0 5px 5px 5px",
            borderStyle: "solid",
            borderColor: "transparent transparent #1F2937 transparent",
          }} />
        </span>
      )}
    </span>
  );
}

interface RealtimeDashboardData {
  statusCounts: {
    received: number;
    inProgress: number;
    pendingApproval: number;
    completed: number;
    rejected: number;
    total: number;
  };
  todayStats: {
    received: number;
    completed: number;
    rejected: number;
  };
  changeRates: {
    receivedPct: number;
    completedPct: number;
    rejectedPct: number;
    inProgressPct: number;
    overduePct: number;
  };
  departmentStats: Array<{
    department: string;
    total: number;
    pending: number;
    inProgress: number;
    notOverdue: number;
    overdue: number;
  }>;
  recentPetitions: Array<{
    id: string;
    petitionNumber: string;
    title: string;
    department: string;
    status: string;
    category: string;
    createdAt: string;
  }>;
  overduePetitions: number;
  overdueStats: {
    total: number;
    maxDelayDays: number;
    maxDelayHours: number;
    avgDelayDays: number;
    avgDelayHours: number;
    top10: Array<{
      id: string | number;
      title: string;
      department: string;
      createdAt: string;
      delayDays: number;
      delayHours: number;
    }>;
  };
  processingRate: number;
  categoryDistribution: Array<{ category: string; count: number }>;
}

function fmtDate(s: string) {
  const d = new Date(s);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}

function PctBadge({ pct, color }: { pct: number; color: string }) {
  const sign = pct >= 0 ? "+" : "";
  return (
    <span style={{ fontSize: 12, color, fontWeight: 500 }}>
      전일대비 {sign}{pct}%
    </span>
  );
}

/* ─ KPI 카드 ─ */
interface KpiCardProps {
  label: string;
  value: number;
  unit?: string;
  pct: number;
  accentColor: string;
  labelBold?: boolean;
  tooltip?: string;
}
function KpiCard({ label, value, unit = "건", pct, accentColor, labelBold, tooltip }: KpiCardProps) {
  return (
    <div style={{
      backgroundColor: "#fff",
      border: "1px solid #E5E7EB",
      borderRadius: 8,
      padding: "18px 20px",
      display: "flex", flexDirection: "column", gap: 4,
      fontFamily: FF,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <span style={{ fontSize: 15, color: labelBold ? accentColor : "#6B7280", fontWeight: labelBold ? 700 : 500 }}>{label}</span>
        {tooltip && <InfoTooltip text={tooltip} size={13} />}
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
        <span style={{ fontSize: 32, fontWeight: 700, color: accentColor, lineHeight: 1.1 }}>{value.toLocaleString()}</span>
        <span style={{ fontSize: 14, color: accentColor, fontWeight: 500 }}>{unit}</span>
      </div>
      <PctBadge pct={pct} color={accentColor} />
    </div>
  );
}

/* ─ 커스텀 바 레이블 (내부 숫자) ─ */
const BarInnerLabel = (props: any) => {
  const { x, y, width, height, value } = props;
  if (!value || width < 24) return null;
  return (
    <text x={x + width - 6} y={y + height / 2} fill="#fff" textAnchor="end"
      dominantBaseline="central" fontSize={11} fontFamily={FF}>
      {value}
    </text>
  );
};

/* ─ 커스텀 바 오른쪽 합계 레이블 ─ */
const TotalLabel = (props: any) => {
  const { x, y, width, height, value } = props;
  if (!value) return null;
  return (
    <text x={x + width + 6} y={y + height / 2} fill="#374151"
      dominantBaseline="central" fontSize={12} fontFamily={FF}>
      {value}
    </text>
  );
};

export default function RealtimeDashboard() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());

  const { data, isLoading, refetch } = useQuery<{
    success: boolean;
    data: RealtimeDashboardData;
    timestamp: string;
  }>({
    queryKey: ["/api/realtime-dashboard"],
    enabled: !!user,
    refetchInterval: 30000,
  });

  useEffect(() => {
    if (data?.timestamp) setLastUpdate(new Date(data.timestamp));
  }, [data?.timestamp]);

  if (!user) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "#F9FAFB" }}>
        <div style={{ textAlign: "center" }}>
          <p style={{ color: "#6B7280", marginBottom: 16, fontFamily: FF }}>로그인이 필요합니다.</p>
          <Link href="/login"><Button>로그인</Button></Link>
        </div>
      </div>
    );
  }

  const stats = data?.data;

  return (
    <div className="aat-data-screen aat-realtime-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <main className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 32px" }}>

        {/* ── 페이지 제목 ── */}
        <div className="aat-workspace-intro" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <WorkspaceHeading title="실시간 현황" description="오늘 접수된 민원의 진행 상황을 확인하세요." eyebrow="LIVE WORKSPACE" />
            <InfoTooltip text="실시간 현황 수치는 오늘 00:00부터 현재까지 접수된 민원 기준입니다." />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "#9CA3AF" }}>
              마지막 업데이트: {lastUpdate.toLocaleTimeString("ko-KR")}
            </span>
            <button
              onClick={() => { refetch(); setLastUpdate(new Date()); }}
              title="새로고침"
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 28, height: 28, borderRadius: 6,
                border: "1px solid #E5E7EB", backgroundColor: "#fff",
                cursor: "pointer", color: "#6B7280",
              }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.backgroundColor = "#F3F4F6"; }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.backgroundColor = "#fff"; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
                <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                <path d="M8 16H3v5" />
              </svg>
            </button>
          </div>
        </div>

        {isLoading ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "80px 0" }}>
            <Loader2 size={32} className="animate-spin" color="#16654E" />
            <span style={{ marginLeft: 10, color: "#6B7280", fontFamily: FF }}>데이터 로딩 중...</span>
          </div>
        ) : stats ? (
          <>
            {/* ── KPI 카드 5개 ── */}
            <div className="aat-realtime-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 16, marginBottom: 28 }}>
              <KpiCard label="오늘 접수" value={stats.todayStats.received} pct={stats.changeRates.receivedPct} accentColor="#16654E" />
              <KpiCard label="오늘 완료" value={stats.todayStats.completed} pct={stats.changeRates.completedPct} accentColor="#16A34A" />
              <KpiCard label="오늘 반려" value={stats.todayStats.rejected} pct={stats.changeRates.rejectedPct} accentColor="#D97706" />
              <KpiCard label="처리중" value={stats.statusCounts.inProgress} pct={stats.changeRates.inProgressPct} accentColor="#374151" />
              <KpiCard label="처리 지연" value={stats.overduePetitions} pct={stats.changeRates.overduePct} accentColor="#DC2626" labelBold tooltip="접수 후 5일 초과 시 처리 지연으로 전환됩니다. 오늘 지연 전환된 민원 수를 표시합니다." />
            </div>

            {/* ── 2열 콘텐츠 ── */}
            <div className="aat-realtime-content" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>

              {/* ── 좌: 부서별 업무량 ── */}
              <div style={{
                backgroundColor: "#fff", borderRadius: 10,
                border: "1px solid #E5E7EB", padding: "24px 24px 20px",
              }}>
                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
                    <span style={{ fontSize: 17, fontWeight: 700, color: "#111827", fontFamily: FF }}>
                      부서별 업무량
                    </span>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>(상위 10개)</span>
                  </div>
                  {/* 범례 + 단위 같은 행 */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#3B82F6", display: "inline-block" }} />
                        미처리
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, color: "#6B7280" }}>
                        <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#EF4444", display: "inline-block" }} />
                        처리지연
                      </div>
                    </div>
                    <span style={{ fontSize: 13, color: "#9CA3AF" }}>단위: 건</span>
                  </div>
                </div>

                {stats.departmentStats.length > 0 ? (
                  <ResponsiveContainer width="100%" height={320}>
                    <BarChart
                      data={stats.departmentStats}
                      layout="vertical"
                      margin={{ top: 0, right: 52, left: 72, bottom: 0 }}
                      barSize={18}
                      barCategoryGap="28%"
                    >
                      <CartesianGrid strokeDasharray="2 4" horizontal={false} stroke="#F3F4F6" />
                      <XAxis type="number" tick={{ fontSize: 11, fill: "#9CA3AF", fontFamily: FF }} axisLine={false} tickLine={false} />
                      <YAxis
                        dataKey="department" type="category"
                        tick={{ fontSize: 12, fill: "#374151", fontFamily: FF }}
                        axisLine={false} tickLine={false} width={68}
                      />
                      <Tooltip
                        formatter={(value: number, name: string) => [
                          `${value}건`,
                          name === "notOverdue" ? "미처리" : "처리지연"
                        ]}
                        labelStyle={{ fontFamily: FF, fontSize: 12 }}
                        contentStyle={{ fontFamily: FF, fontSize: 12, borderRadius: 6 }}
                      />
                      <Bar dataKey="notOverdue" name="미처리" stackId="a" fill="#16654E" radius={[0, 0, 0, 0]}>
                        <LabelList content={<BarInnerLabel />} />
                      </Bar>
                      <Bar dataKey="overdue" name="처리지연" stackId="a" fill="#EF4444" radius={[0, 3, 3, 0]}>
                        <LabelList content={<BarInnerLabel />} />
                        <LabelList dataKey="total" content={<TotalLabel />} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div style={{ padding: "40px 0", textAlign: "center", color: "#9CA3AF", fontSize: 15 }}>
                    오늘 접수된 민원이 없습니다.
                  </div>
                )}
              </div>

              {/* ── 우: 처리지연 리스트 ── */}
              <div style={{
                backgroundColor: "#fff", borderRadius: 10,
                border: "1px solid #E5E7EB", padding: "24px",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 16 }}>
                  <span style={{ fontSize: 17, fontWeight: 700, color: "#111827", fontFamily: FF }}>
                    처리지연 리스트
                  </span>
                  <span style={{ fontSize: 13, color: "#9CA3AF" }}>(오늘 기준)</span>
                </div>

                <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: FF }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                      {["민원제목", "주관부서", "접수일자", "지연시간"].map(col => (
                        <th key={col} style={{
                          padding: "8px 8px", textAlign: "left",
                          fontSize: 13, fontWeight: 600, color: "#9CA3AF",
                        }}>{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {stats.overdueStats.top10.length > 0 ? (
                      stats.overdueStats.top10.map((row, i) => (
                        <tr
                          key={row.id}
                          onClick={() => setLocation(`/petitions/${row.id}`)}
                          style={{
                            borderBottom: i < stats.overdueStats.top10.length - 1 ? "1px solid #F3F4F6" : "none",
                            cursor: "pointer",
                          }}
                          onMouseEnter={e => (e.currentTarget as HTMLElement).style.backgroundColor = "#FAFAFA"}
                          onMouseLeave={e => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}
                        >
                          <td style={{ padding: "9px 8px", fontSize: 13, color: "#374151", maxWidth: 130, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {row.title}
                          </td>
                          <td style={{ padding: "9px 8px", fontSize: 13, color: "#374151" }}>
                            {row.department}
                          </td>
                          <td style={{ padding: "9px 8px", fontSize: 13, color: "#6B7280" }}>
                            {fmtDate(row.createdAt)}
                          </td>
                          <td style={{ padding: "9px 8px", fontSize: 13, color: "#DC2626" }}>
                            {row.delayDays}일 {row.delayHours}시간 초과
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} style={{ padding: "48px 0", textAlign: "center", fontSize: 13, color: "#9CA3AF", fontFamily: FF }}>
                          오늘 처리 지연된 민원이 없습니다
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "80px 0", gap: 12 }}>
            <AlertCircle size={40} color="#F59E0B" />
            <p style={{ color: "#6B7280", fontFamily: FF }}>데이터를 불러올 수 없습니다.</p>
            <Button onClick={() => refetch()}>다시 시도</Button>
          </div>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}
