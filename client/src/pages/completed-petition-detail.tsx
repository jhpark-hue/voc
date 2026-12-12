import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ChevronLeft, ChevronDown, Clock } from "lucide-react";
import type { Petition, ApprovalHistory } from "@shared/schema";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import "@/components/data-screens.css";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

/* ── 날짜 포맷 ── */
function fmtDate(d?: string | Date | null) {
  if (!d) return "-";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return "-";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

/* ── 처리기간(일) 계산 ── */
function calcDays(start?: string | Date | null, end?: string | Date | null) {
  if (!start || !end) return null;
  const s = new Date(start);
  const e = new Date(end);
  const ms = e.getTime() - s.getTime();
  return Math.max(1, Math.round(ms / (1000 * 60 * 60 * 24)));
}

/* ── 분류경로 텍스트 ── */
function classPath(p: Petition) {
  const parts = [p.category, p.categoryMain, p.categorySub, p.categoryDetail].filter(Boolean);
  return parts.length ? parts.join(" > ") : "-";
}

/* ── 아코디언 행 ── */
function AccordionRow({ label, count, children }: { label: string; count?: number; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderTop: "1px solid #E5E7EB" }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "16px 0", background: "none", border: "none", cursor: "pointer",
          fontSize: 14, fontWeight: 600, color: "#374151", fontFamily: FF,
        }}
      >
        <span>
          {label}
          {count !== undefined && (
            <span style={{ marginLeft: 6, fontSize: 13, fontWeight: 400, color: "#6B7280" }}>({count}건)</span>
          )}
        </span>
        <ChevronDown size={16} color="#6B7280" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
      </button>
      {open && children && (
        <div style={{ paddingBottom: 16, fontSize: 13, color: "#6B7280", lineHeight: 1.6 }}>
          {children}
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════
   메인 컴포넌트
════════════════════════════════════════════════ */
export default function CompletedPetitionDetail({ petition }: { petition: Petition }) {
  const [, setLocation] = useLocation();

  /* 응답 데이터 */
  const { data: response } = useQuery<{
    id: string; petitionId: string; content: string;
    aiAnalysis?: { sentiment?: string; urgency?: string; processingTime?: string };
    explanationData?: {
      similarCases?: { petitionNumber: string; title: string; department: string; similarity: number; excerpt: string }[];
      departmentReasoning?: { primary: string; reasons: string[]; confidence: number };
    };
  }>({
    queryKey: ["/api/petitions", petition.id, "response"],
    queryFn: async () => {
      const r = await fetch(`/api/petitions/${petition.id}/response`);
      if (!r.ok) return null;
      return r.json();
    },
    enabled: !!petition.id,
    retry: false,
  });

  /* 결재 이력 */
  const { data: approvalHistoryList = [] } = useQuery<ApprovalHistory[]>({
    queryKey: ["/api/petitions", petition.id, "approval-history"],
    queryFn: async () => {
      const r = await fetch(`/api/petitions/${petition.id}/approval-history`, { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
    enabled: !!petition.id,
    retry: false,
  });

  /* 결재선 step1~3 */
  const step = (n: "step1" | "step2" | "step3") =>
    approvalHistoryList.find(h => h.approvalStep === n);

  const days = calcDays(petition.createdAt, petition.updatedAt);
  const aiAnalysis = response?.aiAnalysis;
  const similarCases = response?.explanationData?.similarCases ?? [];
  const deptReasoning = response?.explanationData?.departmentReasoning;
  const responseText = response?.content ?? "";

  /* 감정/긴급도 표시 */
  const sentimentLabel = aiAnalysis?.sentiment === "positive" ? "긍정" : aiAnalysis?.sentiment === "negative" ? "부정" : aiAnalysis?.sentiment ?? "중립";
  const urgencyLabel = aiAnalysis?.urgency === "high" ? "높음" : aiAnalysis?.urgency === "medium" ? "보통" : aiAnalysis?.urgency === "low" ? "낮음" : aiAnalysis?.urgency ?? "-";
  const procTimeLabel = aiAnalysis?.processingTime ?? "-";

  /* 감정 점 색상 */
  const sentimentColor = aiAnalysis?.sentiment === "positive" ? "#10B981" : aiAnalysis?.sentiment === "negative" ? "#EF4444" : "#F59E0B";
  /* 긴급도 점 색상 */
  const urgencyColor = aiAnalysis?.urgency === "high" ? "#EF4444" : aiAnalysis?.urgency === "medium" ? "#F59E0B" : "#10B981";

  return (
    <div className="aat-data-screen aat-completed-detail" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <div className="aat-page-container aat-completed-detail-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px" }}>
        <div style={{ height: 32 }} />

        {/* < 목록 버튼 */}
        <button
          onClick={() => setLocation("/completed-petitions")}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            padding: "6px 12px",
            backgroundColor: "#fff",
            border: "1px solid #E5E7EB",
            borderRadius: 6,
            fontSize: 13, color: "#374151", fontFamily: FF,
            cursor: "pointer", marginBottom: 13,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
        >
          <ChevronLeft size={14} />
          목록
        </button>

        {/* ── 메인 카드 ── */}
        <div className="aat-completed-detail-card" style={{
          backgroundColor: "#fff",
          border: "1px solid #E5E7EB",
          borderRadius: 8,
          overflow: "hidden",
          marginBottom: 60,
        }}>

          {/* ─ 헤더 섹션 ─ */}
          <div style={{ padding: "28px 36px 24px", borderBottom: "1px solid #F3F4F6" }}>
            {/* 완료 배지 + 제목 */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <span style={{
                display: "inline-flex", alignItems: "center",
                padding: "3px 10px", fontSize: 12, fontWeight: 600,
                backgroundColor: "#DCFCE7", color: "#15803D",
                border: "1px solid #BBF7D0", borderRadius: 4,
                whiteSpace: "nowrap",
              }}>
                완료
              </span>
              <h1 style={{ fontSize: 20, fontWeight: 700, color: "#111827", margin: 0, fontFamily: FF }}>
                {petition.title}
              </h1>
            </div>

            {/* 메타 정보 행 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 13, color: "#6B7280" }}>
                <span><strong style={{ color: "#374151" }}>민원인</strong> {petition.name}</span>
                <span style={{ color: "#D1D5DB" }}>|</span>
                <span><strong style={{ color: "#374151" }}>접수번호</strong> {petition.petitionNumber}</span>
                <span style={{ color: "#D1D5DB" }}>|</span>
                <span><strong style={{ color: "#374151" }}>연락처</strong> {petition.contact}</span>
              </div>
              <div style={{ fontSize: 13, color: "#6B7280" }}>
                <strong style={{ color: "#374151" }}>처리기간:</strong>{" "}
                {fmtDate(petition.createdAt)} ~ {fmtDate(petition.updatedAt)}
                {days !== null && <span style={{ color: "#9CA3AF" }}> ({days}일)</span>}
              </div>
            </div>
          </div>

          {/* ─ 민원요약 행 ─ */}
          <div style={{
            padding: "14px 36px",
            display: "flex", alignItems: "center", gap: 24,
          }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "rgb(156, 163, 175)" }}>민원요약</span>

            {/* 감정 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: sentimentColor, flexShrink: 0 }} />
              감정 {sentimentLabel}
            </div>

            {/* 긴급도 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: urgencyColor, flexShrink: 0 }} />
              긴급도 {urgencyLabel}
            </div>

            {/* 예상 처리기간 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
              <Clock size={13} color="rgb(156, 163, 175)" />
              예상 처리기간 {procTimeLabel}
            </div>
          </div>

          {/* ─ 민원 내용 ─ */}
          <div style={{ padding: "20px 36px 24px" }}>
            <p style={{ fontSize: 14, color: "#374151", lineHeight: 1.7, margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {petition.content}
            </p>
          </div>

          {/* ─ 배정결과 + 결재선요약 2열 ─ */}
          <div style={{
            display: "grid", gridTemplateColumns: "1fr 1fr",
            gap: 16, padding: "20px 36px",
          }}>
            {/* 배정 결과 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>
              <div style={{ padding: "10px 16px", background: "#F9FAFB", borderBottom: "1px solid #E5E7EB" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#111827", fontFamily: FF }}>배정 결과</span>
              </div>
              <div style={{ display: "flex" }}>
                {([
                  { label: "분류설정", value: classPath(petition) },
                  { label: "주관부서", value: petition.department || "-" },
                  { label: "협조부서", value: petition.collaborativeDepartments?.length ? petition.collaborativeDepartments.join(", ") : "-" },
                ] as const).map(({ label, value }, i) => (
                  <div key={label} style={{
                    flex: 1, padding: "12px 14px",
                    borderRight: i < 2 ? "1px solid #E5E7EB" : "none",
                  }}>
                    <div style={{ fontSize: 12, color: "#9CA3AF", marginBottom: 4, fontFamily: FF }}>{label}</div>
                    <div style={{ fontSize: 13, color: "#374151", wordBreak: "break-word", fontFamily: FF }}>{value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* 결재선 요약 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "10px 16px", background: "#F9FAFB", borderBottom: "1px solid #E5E7EB", flexShrink: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#111827", fontFamily: FF }}>결재선 요약</span>
              </div>
              <div style={{ display: "flex", flex: 1 }}>
                {(["step1", "step2", "step3"] as const).map((s, i) => {
                  const h = step(s);
                  const actionLabel = h?.action === "approved" ? "승인" : h?.action === "rejected" ? "반려" : "승인";
                  const approverLabel = h?.approverName ? `${i + 1}차 ${h.approverName}` : `${i + 1}차 담당`;
                  return (
                    <div key={s} style={{
                      flex: 1,
                      display: "flex", flexDirection: "column", alignItems: "center",
                      justifyContent: "center", gap: 8,
                      padding: "14px 8px",
                      borderRight: i < 2 ? "1px solid #E5E7EB" : "none",
                    }}>
                      <div style={{ fontSize: 12, color: "#6B7280", fontFamily: FF }}>{approverLabel}</div>
                      <span style={{
                        display: "inline-flex", alignItems: "center",
                        padding: "0 14px", height: 26, fontSize: 12, fontWeight: 400,
                        backgroundColor: "#fff",
                        border: "1px solid #16654E", color: "#16654E",
                        borderRadius: 9999, cursor: "default",
                        fontFamily: FF,
                      }}>
                        {actionLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ─ 민원 답변 ─ */}
          <div style={{ padding: "24px 36px" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#111827", marginBottom: 14, fontFamily: FF }}>
              민원 답변
            </div>
            <div style={{
              position: "relative",
              backgroundColor: "#F9FAFB",
              border: "1px solid #E5E7EB",
              borderRadius: 8,
              padding: "40px 20px 20px",
              minHeight: 120,
            }}>
              {/* 글자수 */}
              <span style={{
                position: "absolute", top: 12, right: 16,
                fontSize: 12, color: "#9CA3AF",
              }}>
                {responseText.length}자
              </span>
              <p style={{ fontSize: 14, color: "#374151", lineHeight: 1.75, margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {responseText || "답변 내용이 없습니다."}
              </p>
            </div>
          </div>

          {/* ─ 아코디언 섹션들 ─ */}
          <div style={{ padding: "0 36px 8px" }}>
            {/* 부서 분류 근거 */}
            <AccordionRow label="부서 분류 근거">
              {deptReasoning ? (
                <div style={{ paddingTop: 4 }}>
                  <div style={{ marginBottom: 6 }}>
                    <strong style={{ color: "#374151" }}>배정 부서:</strong> {deptReasoning.primary}
                    {deptReasoning.confidence !== undefined && (
                      <span style={{ marginLeft: 8, color: "#9CA3AF" }}>
                        (신뢰도 {Math.round(deptReasoning.confidence * 100)}%)
                      </span>
                    )}
                  </div>
                  {deptReasoning.reasons?.map((r, i) => (
                    <div key={i} style={{ marginBottom: 4 }}>• {r}</div>
                  ))}
                </div>
              ) : (
                <div style={{ paddingTop: 4, color: "#9CA3AF" }}>분류 근거 정보가 없습니다.</div>
              )}
            </AccordionRow>

            {/* 유사사례 */}
            <AccordionRow label="유사사례" count={similarCases.length}>
              {similarCases.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 4 }}>
                  {similarCases.map((c, i) => (
                    <div key={i} style={{
                      padding: "12px 14px",
                      backgroundColor: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 6,
                    }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                        <span style={{ fontSize: 12, color: "#9CA3AF" }}>{c.petitionNumber}</span>
                        <span style={{ fontSize: 12, color: "#9CA3AF" }}>|</span>
                        <span style={{ fontSize: 12, color: "#16654E" }}>{c.department}</span>
                        <span style={{ marginLeft: "auto", fontSize: 12, color: "#9CA3AF" }}>
                          유사도 {Math.round(c.similarity * 100)}%
                        </span>
                      </div>
                      <div style={{ fontSize: 13, color: "#374151", fontWeight: 500, marginBottom: 2 }}>{c.title}</div>
                      <div style={{ fontSize: 12, color: "#6B7280" }}>{c.excerpt}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ paddingTop: 4, color: "#9CA3AF" }}>유사사례가 없습니다.</div>
              )}
            </AccordionRow>
          </div>

        </div>
      </div>

      <SiteFooter />
    </div>
  );
}
