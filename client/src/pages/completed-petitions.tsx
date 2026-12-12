import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Petition } from "@shared/schema";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading, { PetitionSummary } from "@/components/WorkspaceHeading";
import DepartmentMultiSelect from "@/components/DepartmentMultiSelect";
import { useAuth } from "@/contexts/AuthContext";
import "@/components/data-screens.css";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const PAGE_SIZES = [10, 20, 50, 100];

/* ── 페이지 버튼 스타일 ── */
const pageBtn = (active = false, disabled = false): React.CSSProperties => ({
  height: 32, minWidth: 32, padding: "0 10px", borderRadius: 6,
  fontSize: 14, fontWeight: active ? 600 : 400,
  color: active ? "#fff" : disabled ? "#D1D5DB" : "#374151",
  backgroundColor: active ? "#16654E" : "transparent",
  border: `1px solid ${active ? "#16654E" : "#E5E7EB"}`,
  cursor: disabled ? "not-allowed" : "pointer",
  fontFamily: FF,
  display: "inline-flex", alignItems: "center", justifyContent: "center",
  opacity: disabled ? 0.5 : 1,
  lineHeight: 1,
});

/* ── 페이지 범위 계산 ── */
function getPagination(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const result: (number | "...")[] = [];
  let start = Math.max(1, current - 2);
  let end = Math.min(total, start + 4);
  start = Math.max(1, end - 4);
  if (start > 1) { result.push(1); if (start > 2) result.push("..."); }
  for (let i = start; i <= end; i++) result.push(i);
  if (end < total) { if (end < total - 1) result.push("..."); result.push(total); }
  return result;
}

function fmtDate(d?: string | Date | null) {
  if (!d) return "-";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return "-";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

/* ── 커스텀 드롭다운 ── */
function SelectDropdown({
  value, options, onChange, width = 130,
}: {
  value: string;
  options: { label: string; value: string }[];
  onChange: (v: string) => void;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const label = options.find(o => o.value === value)?.label ?? value;

  return (
    <div ref={ref} style={{ position: "relative", width, flexShrink: 0 }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", height: 40,
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6,
          padding: "0 12px",
          border: "1px solid #D1D5DB", borderRadius: 6,
          backgroundColor: "#fff", cursor: "pointer",
          fontSize: 14, fontWeight: 400, color: "#374151", fontFamily: FF, outline: "none",
        }}
      >
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
          <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, minWidth: "100%",
          backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 6,
          boxShadow: "0 4px 16px rgba(0,0,0,0.1)", zIndex: 500,
          maxHeight: 260, overflowY: "auto",
        }}>
          {options.map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => { onChange(opt.value); setOpen(false); }}
              style={{
                display: "block", width: "100%", padding: "9px 14px",
                border: "none", cursor: "pointer", fontSize: 14,
                fontFamily: FF, color: opt.value === value ? "#16654E" : "#374151",
                textAlign: "left",
                backgroundColor: opt.value === value ? "#EFF6FF" : "transparent",
              }}
              onMouseEnter={e => { if (opt.value !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
              onMouseLeave={e => { if (opt.value !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════
   메인 컴포넌트
════════════════════════════════════════════════ */
export default function CompletedPetitions() {
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const isDeptOrApprover = user?.role === "department" || user?.role === "approver";

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDepts, setSelectedDepts] = useState<Set<string>>(new Set());
  const [dateFilter, setDateFilter] = useState("all");
  const [sortField, setSortField] = useState<"createdAt" | "updatedAt" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const { data: allPetitions = [], isLoading, isError, refetch } = useQuery<Petition[]>({
    queryKey: ["/api/petitions"],
    staleTime: 0,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
  });

  const completedBase = allPetitions.filter(p => p.status === "완료");

  const getDateStart = (key: string): Date | null => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (key === "today") return today;
    if (key === "week") { const s = new Date(today); s.setDate(s.getDate() - 7); return s; }
    if (key === "month") { const s = new Date(today); s.setMonth(s.getMonth() - 1); return s; }
    if (key === "3month") { const s = new Date(today); s.setMonth(s.getMonth() - 3); return s; }
    return null;
  };

  const filtered = completedBase.filter(p => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      if (!(p.title?.toLowerCase().includes(q) ||
        p.content?.toLowerCase().includes(q) ||
        p.petitionNumber?.toLowerCase().includes(q) ||
        p.name?.toLowerCase().includes(q))) return false;
    }
    if (selectedDepts.size > 0 && !selectedDepts.has(p.department ?? "")) return false;
    if (dateFilter !== "all") {
      const start = getDateStart(dateFilter);
      if (start && new Date(p.updatedAt) < start) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const field = sortField ?? "updatedAt";
    const diff = new Date(a[field]).getTime() - new Date(b[field]).getTime();
    return sortField ? (sortDir === "asc" ? diff : -diff) : -diff;
  });

  const totalCount = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const pageItems = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(1);
  }, [totalCount, pageSize, totalPages]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchQuery(searchInput);
    setCurrentPage(1);
  };

  const toggleSort = (field: "createdAt" | "updatedAt") => {
    if (sortField === field) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDir("desc"); }
    setCurrentPage(1);
  };

  const dateOptions = [
    { label: "기간 선택", value: "all" },
    { label: "오늘", value: "today" },
    { label: "최근 1주", value: "week" },
    { label: "최근 1개월", value: "month" },
    { label: "최근 3개월", value: "3month" },
  ];
  const pageSizeOptions = PAGE_SIZES.map(n => ({ label: `${n}개`, value: String(n) }));
  const pageButtons = getPagination(currentPage, totalPages);

  return (
    <div className="aat-data-screen aat-completed-list" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px" }}>

        {/* 페이지 타이틀 */}
        <div className="aat-workspace-intro">
          <WorkspaceHeading title="답변완료" description="완료된 답변과 처리 이력을 한곳에서 확인하세요." />
          {!isError && <PetitionSummary petitions={allPetitions} loading={isLoading} />}
          {isError && <div className="aat-workspace-error" role="alert">완료 민원을 불러오지 못했습니다.<button onClick={() => refetch()}>다시 시도</button></div>}
        </div>
        <section className="aat-petition-panel">
        <div className="aat-panel-heading">완료 민원 목록<small>답변 내용과 처리 결과를 확인하세요.</small></div>

        {/* ── 검색 카드 ── */}
        <form onSubmit={handleSearch}>
          <div className="aat-completed-filters" style={{
            backgroundColor: "#fff",
            border: "1px solid #E5E7EB",
            borderRadius: 8,
            padding: "16px 24px",
            marginBottom: 20,
          }}>
            <div className="aat-filter-controls" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder="접수번호나 민원제목 또는 내용으로 검색하세요"
                style={{
                  width: 360, flexShrink: 0, height: 40,
                  padding: "0 14px", boxSizing: "border-box",
                  border: "1px solid #D1D5DB", borderRadius: 6,
                  fontSize: 14, color: "#374151", fontFamily: FF, outline: "none",
                }}
                onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
              {!isDeptOrApprover && (
                <DepartmentMultiSelect selectedDepartments={selectedDepts} onChange={next => { setSelectedDepts(next); setCurrentPage(1); }} />
              )}
              <SelectDropdown value={dateFilter} options={dateOptions} onChange={v => { setDateFilter(v); setCurrentPage(1); }} width={120} />
              <button
                type="submit"
                style={{
                  height: 40, padding: "0 24px", flexShrink: 0,
                  backgroundColor: "#16654E", color: "#fff",
                  border: "none", borderRadius: 6,
                  fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF,
                }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
              >
                검색
              </button>
            </div>
          </div>
        </form>

        {/* ── 테이블 외곽 카드 ── */}
        <div className="aat-completed-card" style={{
          backgroundColor: "#fff",
          border: "1px solid #E5E7EB",
          borderRadius: 8,
          padding: "24px",
        }}>

          {/* 총 N건 + 페이지당 */}
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "0 0 12px",
          }}>
            <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
              전체 <strong style={{ fontWeight: 700 }}>{totalCount.toLocaleString()}</strong>건
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
              <select
                value={pageSize}
                onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                style={{
                  height: 32, padding: "0 8px", fontSize: 14, color: "#374151",
                  border: "1px solid #D1D5DB", borderRadius: 6, outline: "none",
                  backgroundColor: "#fff", cursor: "pointer", fontFamily: FF,
                }}
              >
                {PAGE_SIZES.map(n => <option key={n} value={n}>{n}개</option>)}
              </select>
            </div>
          </div>

          {/* ── 내부 테이블 (배경 투명) ── */}
          <div className="aat-table-viewport" style={{ overflowX: "auto" }}>
            <table style={{
              width: "100%",
              borderCollapse: "collapse",
              tableLayout: "fixed",
              backgroundColor: "transparent",
              fontFamily: FF,
            }}>
              <colgroup>
                <col style={{ width: "18%" }} />
                <col style={{ width: "38%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "16%" }} />
              </colgroup>

              <thead>
                <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                  {/* 민원제목 */}
                  <th style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left", whiteSpace: "nowrap" }}>
                    민원제목
                  </th>
                  {/* 민원내용 */}
                  <th style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left", whiteSpace: "nowrap" }}>
                    민원내용
                  </th>
                  {/* 접수일자 - 정렬 가능, 중앙 */}
                  <th
                    style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap", cursor: "pointer", userSelect: "none" }}
                    onClick={() => toggleSort("createdAt")}
                  >
                    접수일자 <span style={{ fontSize: 11 }}>{sortField === "createdAt" ? (sortDir === "asc" ? "↑" : "↓") : "↑↓"}</span>
                  </th>
                  {/* 처리일자 - 정렬 가능, 중앙 */}
                  <th
                    style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap", cursor: "pointer", userSelect: "none" }}
                    onClick={() => toggleSort("updatedAt")}
                  >
                    처리일자 <span style={{ fontSize: 11 }}>{sortField === "updatedAt" ? (sortDir === "asc" ? "↑" : "↓") : "↑↓"}</span>
                  </th>
                  {/* 주관부서 - 중앙 */}
                  <th style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>
                    주관부서
                  </th>
                </tr>
              </thead>

              <tbody>
                {isLoading && (
                  <tr>
                    <td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                      <div className="aat-table-skeleton" aria-label="완료 민원 불러오는 중"><i /><i /><i /></div>
                    </td>
                  </tr>
                )}

                {!isLoading && pageItems.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                      {searchQuery || selectedDepts.size > 0 || dateFilter !== "all"
                        ? "검색 결과가 없습니다."
                        : "처리 완료된 민원이 없습니다."}
                    </td>
                  </tr>
                )}

                {!isLoading && pageItems.map((p, idx) => (
                  <tr
                    key={p.id}
                    tabIndex={0}
                    aria-label={`${p.title || "민원"} 상세 보기`}
                    onKeyDown={e => { if (e.key === "Enter") setLocation(`/petition/${p.id}`); }}
                    onClick={() => setLocation(`/petition/${p.id}`)}
                    style={{
                      borderBottom: "1px solid #F3F4F6",
                      cursor: "pointer",
                      backgroundColor: "transparent",
                      transition: "background 0.1s",
                    }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                  >
                    {/* 민원제목: 좌측, 1줄 말줄임 */}
                    <td style={{
                      padding: "13px 10px",
                      overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
                      fontSize: 14, color: "#111827", fontWeight: 400,
                    }}>
                      {p.title || "-"}
                    </td>

                    {/* 민원내용: 좌측, 1줄 말줄임 */}
                    <td style={{
                      padding: "13px 10px",
                      overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
                      fontSize: 14, color: "#374151",
                    }}>
                      {p.content || "-"}
                    </td>

                    {/* 접수일자: 중앙 */}
                    <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#6B7280" }}>
                      {fmtDate(p.createdAt)}
                    </td>

                    {/* 처리일자: 중앙 */}
                    <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#6B7280" }}>
                      {fmtDate(p.updatedAt)}
                    </td>

                    {/* 주관부서: 중앙 */}
                    <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151" }}>
                      {p.department || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* ── 페이지네이션 (카드 내부 하단) ── */}
          {totalPages > 1 && (
            <div style={{
              display: "flex", justifyContent: "center", alignItems: "center", gap: 4,
              padding: "16px 0",
              borderTop: "1px solid #F3F4F6",
              fontFamily: FF,
            }}>
              {/* 이전 */}
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                style={pageBtn(false, currentPage === 1)}
                aria-label="이전 페이지"
              >
                <ChevronLeft size={14} />
              </button>

              {pageButtons.map((page, i) =>
                page === "..." ? (
                  <span key={`e-${i}`} style={{ padding: "0 6px", color: "#9CA3AF", fontSize: 14 }}>...</span>
                ) : (
                  <button
                    key={page}
                    onClick={() => setCurrentPage(page as number)}
                    style={pageBtn(currentPage === page)}
                  >
                    {page}
                  </button>
                )
              )}

              {/* 다음 */}
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                style={pageBtn(false, currentPage === totalPages)}
                aria-label="다음 페이지"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        </section>
        <div style={{ height: 60 }} />
      </div>

      <SiteFooter />
    </div>
  );
}
