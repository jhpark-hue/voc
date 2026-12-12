import { useState, useRef, useEffect } from "react";
import StatusBadge from "@/components/StatusBadge";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Clock,
  ArrowUp,
  ArrowDown,
  CheckCircle,
  AlertCircle,
  CalendarClock,
  Eye,
  Bell,
} from "lucide-react";
import { DeadlineExtensionDialog } from "@/components/DeadlineExtensionDialog";
import { ResponseViewDialog } from "@/components/ResponseViewDialog";
import DepartmentMultiSelect from "@/components/DepartmentMultiSelect";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link, useLocation } from "wouter";
import type { Petition } from "@shared/schema";
import { useAuth } from "@/contexts/AuthContext";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading, { PetitionSummary } from "@/components/WorkspaceHeading";
import { getPaginationRange } from "@/lib/pagination-utils";
import "@/components/data-screens.css";

export default function PetitionList() {
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);
  const [showScrollButtons, setShowScrollButtons] = useState(false);
  const [selectedPetitionForExtension, setSelectedPetitionForExtension] = useState<Petition | null>(null);
  const [isExtensionDialogOpen, setIsExtensionDialogOpen] = useState(false);
  const [selectedPetitionForResponse, setSelectedPetitionForResponse] = useState<Petition | null>(null);
  const [isResponseDialogOpen, setIsResponseDialogOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  
  // 필터링 상태
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const [selectedDepartments, setSelectedDepartments] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [dateSortOrder, setDateSortOrder] = useState<"asc" | "desc" | null>(null);
  
  // 결재자 여부 확인 (Task 2)
  const isApprover = user?.role === "approver";

  // Fetch pending petitions count (D-3) for department users
  const { data: pendingCountData } = useQuery<{ count: number; daysThreshold: number; department: string }>({
    queryKey: ["/api/petitions/pending-count?daysThreshold=3"],
    enabled: user?.role === "department",
    staleTime: 60000, // 1 minute
  });

  // Scroll buttons visibility
  useEffect(() => {
    const handleScroll = () => {
      setShowScrollButtons(window.scrollY > 300);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Scroll functions
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToBottom = () => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  };

  // Fetch petitions from database
  const { data: allPetitions = [], refetch: refetchPetitions, isLoading, isError } = useQuery<Petition[]>({
    queryKey: ["/api/petitions"],
    staleTime: 0, // Data becomes stale immediately
    refetchOnMount: true, // Always refetch when component mounts
    refetchOnWindowFocus: true, // Refetch when browser tab becomes active
  });

  // 비어드민 여부
  const isDeptOrApprover = user?.role === "department" || user?.role === "approver";

  // Task 2 & 4: 민원 필터링 로직
  const dbPetitions = allPetitions.filter(petition => {
    // 기본 필터: 완료·신청 상태는 민원리스트에 미노출
    if (petition.status === "완료" || petition.status === "신청") return false;

    // 부서담당자·결재승인자: 처리중 민원만 노출
    if (isDeptOrApprover && petition.status !== "처리중") return false;
    
    // Task 2: 결재자는 결재 대기 민원만 표시 (step1, step2, step3 상태)
    if (isApprover) {
      const pendingApprovalStatuses = ["step1", "step2", "step3"];
      const needsApproval = petition.approvalStatus && 
        pendingApprovalStatuses.includes(petition.approvalStatus);
      if (!needsApproval) return false;
    }
    
    // Task 4: 상태 필터
    if (statusFilter !== "all" && petition.status !== statusFilter) return false;
    
    // Task 4: 부서 필터 (멀티셀렉트)
    if (selectedDepartments.size > 0 && !selectedDepartments.has(petition.department || '')) return false;
    
    // Task 4: 검색어 필터
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      const matchesTitle = petition.title?.toLowerCase().includes(query);
      const matchesContent = petition.content?.toLowerCase().includes(query);
      const matchesNumber = petition.petitionNumber?.toLowerCase().includes(query);
      if (!matchesTitle && !matchesContent && !matchesNumber) return false;
    }
    
    return true;
  });
  
  // 정렬 (날짜 정렬 우선, 없으면 최신순)
  const sortedPetitions = [...dbPetitions].sort((a, b) => {
    if (dateSortOrder) {
      const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return dateSortOrder === "asc" ? diff : -diff;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  // 날짜 포맷 YYYY.MM.DD
  const formatDate = (d: string | Date | null) => {
    if (!d) return "-";
    const dt = new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}.${m}.${day}`;
  };

  // 민원유형 4depth 조합
  const formatCategory = (p: Petition) =>
    [p.category, p.categoryMain, p.categorySub, p.categoryDetail]
      .filter(Boolean)
      .join(" > ") || "-";


  // 상태 드롭다운 외부 클릭 닫기
  const statusDropdownRef = useRef<HTMLDivElement>(null);
  
  // 알림 목록 (미처리 민원 D-3 이하)
  const notifications = allPetitions
    .filter(p => {
      if (p.status === "완료") return false;
      const createdDate = new Date(p.createdAt);
      const today = new Date();
      const daysDiff = Math.floor((today.getTime() - createdDate.getTime()) / (1000 * 60 * 60 * 24));
      return daysDiff >= 3; // D-3 이상 경과
    })
    .slice(0, 10); // 최대 10개

  // Calculate pagination
  const totalPetitions = sortedPetitions.length;
  const totalPages = Math.ceil(totalPetitions / itemsPerPage);
  
  // Get current page items
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const currentDbPetitions = sortedPetitions.slice(startIndex, endIndex);

  // Reset to page 1 when data changes
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(1);
    }
  }, [totalPetitions, currentPage, totalPages]);


  const getCurrentTime = () => {
    return new Date().toLocaleString("ko-KR", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };


  // 민원 내용을 적절한 길이로 표시하는 함수 (전체 내용 표시)
  const formatContent = (content: string | undefined) => {
    if (!content) return '-';
    return content; // 전체 내용 표시
  };

  const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

  const getPagination = (current: number, total: number): (number | "...")[] => {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const result: (number | "...")[] = [];
    let start = Math.max(1, current - 2);
    let end = Math.min(total, start + 4);
    start = Math.max(1, end - 4);
    if (start > 1) { result.push(1); if (start > 2) result.push("..."); }
    for (let i = start; i <= end; i++) result.push(i);
    if (end < total) { if (end < total - 1) result.push("..."); result.push(total); }
    return result;
  };

  const pageButtons = getPagination(currentPage, totalPages);

  const navBtn = (active = false, disabled = false): React.CSSProperties => ({
    height: 32, minWidth: 32, padding: "0 10px", borderRadius: 6,
    fontSize: 14, fontWeight: active ? 600 : 400,
    color: active ? "#fff" : disabled ? "#D1D5DB" : "#374151",
    backgroundColor: active ? "#16654E" : "transparent",
    border: `1px solid ${active ? "#16654E" : "#E5E7EB"}`,
    cursor: disabled ? "not-allowed" : "pointer",
    fontFamily: FF, display: "inline-flex", alignItems: "center", justifyContent: "center",
    opacity: disabled ? 0.5 : 1,
  });

  return (
    <div className="aat-data-screen aat-list-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <main className="aat-page-container aat-list-main">
        {/* 타이틀 */}
        <div className="aat-page-container aat-workspace-intro">
          <WorkspaceHeading title="민원 관리" description="시민의 목소리를 살피고, 필요한 업무를 빠르게 처리하세요." actions={<Link href="/petition-form" className="aat-heading-link">민원 등록</Link>} />
          {!isError && <PetitionSummary petitions={allPetitions} loading={isLoading} />}
          {isError && <div className="aat-workspace-error" role="alert">민원 정보를 불러오지 못했습니다.<button onClick={() => refetchPetitions()}>다시 시도</button></div>}
        </div>

        {/* 검색 영역 */}
        <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px" }}>
          <section className="aat-petition-panel">
          <div className="aat-panel-heading">전체 민원 목록<small>진행 상태와 담당 부서를 확인하세요.</small></div>
          {!isDeptOrApprover && <div className="aat-status-tabs" role="group" aria-label="민원 상태">
            {["all", "접수", "처리중", "재배정"].map(status => <button key={status} aria-pressed={statusFilter === status} onClick={() => { setStatusFilter(status); setCurrentPage(1); }}>{status === "all" ? "전체" : status}<span>{allPetitions.filter(p => p.status !== "완료" && p.status !== "신청" && (status === "all" || p.status === status)).length}</span></button>)}
          </div>}
          <div className="aat-list-filters" style={{ border: "1px solid #E5E7EB", borderRadius: 8, backgroundColor: "#fff", padding: "16px 24px" }}>
            <div className="aat-filter-controls" style={{ display: "flex", alignItems: "center", gap: 8 }}>

              {/* 검색바 360px */}
              <input
                type="text"
                placeholder="접수번호나 민원제목 또는 내용으로 검색하세요."
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                data-testid="input-search"
                style={{
                  width: 360, flexShrink: 0, height: 40, padding: "0 14px",
                  fontSize: 14, color: "#374151", border: "1px solid #D1D5DB",
                  borderRadius: 6, outline: "none", boxSizing: "border-box", fontFamily: FF,
                }}
                onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />

              {/* 상태 드롭다운 — 어드민 전용 */}
              {!isDeptOrApprover && (
                <div ref={statusDropdownRef} style={{ width: 130, flexShrink: 0, position: "relative" }}>
                  {statusDropdownOpen && (
                    <div style={{ position: "fixed", inset: 0, zIndex: 999 }} onClick={() => setStatusDropdownOpen(false)} />
                  )}
                  <button
                    onClick={() => setStatusDropdownOpen((v) => !v)}
                    data-testid="select-status-filter"
                    style={{
                      width: "100%", height: 40, padding: "0 12px", fontSize: 14, fontWeight: 400,
                      color: "#374151", backgroundColor: "#fff",
                      border: "1px solid #D1D5DB",
                      borderRadius: 6, cursor: "pointer", display: "flex", alignItems: "center",
                      justifyContent: "space-between", gap: 6, fontFamily: FF, outline: "none",
                    }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {statusFilter === "all" ? "전체 상태" : statusFilter}
                    </span>
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, transform: statusDropdownOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
                      <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  {statusDropdownOpen && (
                    <div style={{
                      position: "absolute", top: "calc(100% + 4px)", left: 0, minWidth: "100%",
                      backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 6,
                      boxShadow: "0 4px 16px rgba(0,0,0,0.1)", zIndex: 1000, maxHeight: 260, overflowY: "auto",
                    }}>
                      {[{ v: "all", l: "전체" }, { v: "접수", l: "접수" }, { v: "처리중", l: "처리중" }, { v: "재배정", l: "재배정" }].map((opt) => (
                        <button
                          key={opt.v}
                          onClick={() => { setStatusFilter(opt.v); setStatusDropdownOpen(false); setCurrentPage(1); }}
                          style={{
                            display: "block", width: "100%", textAlign: "left", padding: "9px 14px",
                            fontSize: 14, color: statusFilter === opt.v ? "#16654E" : "#374151",
                            fontWeight: statusFilter === opt.v ? 600 : 400,
                            backgroundColor: statusFilter === opt.v ? "#EFF6FF" : "transparent",
                            border: "none", cursor: "pointer", fontFamily: FF,
                          }}
                          onMouseEnter={(e) => { if (statusFilter !== opt.v) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
                          onMouseLeave={(e) => { if (statusFilter !== opt.v) (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"; }}
                        >
                          {opt.l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 전체 부서 드롭다운: 어드민만 표시 */}
              {!isDeptOrApprover && (
                <DepartmentMultiSelect
                  selectedDepartments={selectedDepartments}
                  onChange={(next) => { setSelectedDepartments(next); setCurrentPage(1); }}
                />
              )}

              {/* 검색 버튼 */}
              <button
                onClick={() => setCurrentPage(1)}
                style={{
                  height: 40, padding: "0 24px", flexShrink: 0,
                  backgroundColor: "#16654E", color: "#fff",
                  border: "none", borderRadius: 6,
                  fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF,
                }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
                aria-label="검색"
              >
                검색
              </button>

              {/* 선택된 부서 chips */}
              {selectedDepartments.size > 0 && (
                <div style={{ flex: 1, display: "flex", flexWrap: "wrap", gap: 4, overflow: "hidden" }}>
                  {Array.from(selectedDepartments).slice(0, 3).map((dept) => (
                    <span key={dept} style={{
                      display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 8px",
                      backgroundColor: "#EFF6FF", color: "#16654E", border: "1px solid #BFDBFE",
                      borderRadius: 99, fontSize: 12, fontWeight: 500, fontFamily: FF, whiteSpace: "nowrap",
                    }}>
                      {dept}
                    </span>
                  ))}
                  {selectedDepartments.size > 3 && (
                    <span style={{ fontSize: 12, color: "#6B7280", display: "flex", alignItems: "center" }}>
                      +{selectedDepartments.size - 3}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        {/* 테이블 영역 */}
          <div className="aat-list-card" style={{ border: "1px solid #E5E7EB", borderRadius: 6, backgroundColor: "#fff", padding: "24px" }}>

            {/* 테이블 상단 정보 */}
            <div style={{ borderBottom: "1px solid #F3F4F6" }}>
              <div style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 0 12px" }}>
                <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
                  전체 <strong style={{ fontWeight: 700 }}>{totalPetitions}</strong>건
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
                  <select
                    value={itemsPerPage}
                    onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                    data-testid="select-items-per-page"
                    style={{
                      height: 32, padding: "0 8px", fontSize: 14, color: "#374151",
                      border: "1px solid #D1D5DB", borderRadius: 6, outline: "none",
                      backgroundColor: "#fff", cursor: "pointer", fontFamily: FF,
                    }}
                  >
                    <option value={20}>20개</option>
                    <option value={50}>50개</option>
                    <option value={100}>100개</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="aat-table-viewport">
              <table style={{
                width: "100%", tableLayout: "fixed",
                borderCollapse: "collapse", fontSize: 14, fontFamily: FF,
              }}>
                <colgroup>
                  <col style={{ width: "7%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "33%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "14%" }} />
                </colgroup>
                <thead>
                  <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                    <th style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>상태</th>
                    <th style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left", whiteSpace: "nowrap" }}>민원제목</th>
                    <th style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left", whiteSpace: "nowrap" }}>민원내용</th>
                    <th
                      style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap", cursor: "pointer", userSelect: "none" }}
                      onClick={() => setDateSortOrder((v) => v === "asc" ? "desc" : v === "desc" ? null : "asc")}
                    >
                      접수일자 <span style={{ fontSize: 11 }}>{dateSortOrder === "asc" ? "↑" : dateSortOrder === "desc" ? "↓" : "↑↓"}</span>
                    </th>
                    <th style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>민원유형</th>
                    <th style={{ padding: "12px 8px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>주관부서</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr><td colSpan={6} style={{ padding: 24 }}><div className="aat-table-skeleton" aria-label="민원 목록 불러오는 중"><i /><i /><i /><i /></div></td></tr>
                  ) : currentDbPetitions.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: "48px 0", textAlign: "center", color: "#9CA3AF", fontSize: 14 }}>
                         <div className="aat-composed-empty"><strong>{isError ? "민원 목록을 표시할 수 없습니다." : "검색 조건에 해당하는 민원이 없습니다."}</strong><p>{isError ? "다시 시도해 주세요." : "검색어와 부서, 처리 상태를 확인해 주세요."}</p>{!isError && <button onClick={() => { setSearchQuery(""); setStatusFilter("all"); setSelectedDepartments(new Set()); setCurrentPage(1); }}>필터 초기화</button>}</div>
                      </td>
                    </tr>
                  ) : (
                    <>
                      {currentDbPetitions.map((petition) => {
                        return (
                          <tr
                            key={petition.id}
                            tabIndex={0}
                            aria-label={`${petition.title || "민원"} 상세 보기`}
                            onKeyDown={e => { if (e.key === "Enter") setLocation(`/petition/${petition.id}`); }}
                            style={{ borderBottom: "1px solid #E5E7EB", cursor: "pointer" }}
                            onMouseEnter={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"}
                            onMouseLeave={(e) => (e.currentTarget as HTMLElement).style.backgroundColor = "transparent"}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest("button, input")) return;
                              setLocation(`/petition/${petition.id}`);
                            }}
                            data-testid={`row-petition-${petition.id}`}
                          >
                            <td style={{ padding: "0 8px", textAlign: "center", height: 48 }}>
                              <StatusBadge status={petition.status} />
                            </td>
                            <td style={{ padding: "0 8px", textAlign: "left", height: 48, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#111827" }}>
                              {petition.title || "-"}
                            </td>
                            <td style={{ padding: "0 8px", textAlign: "left", height: 48, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#374151" }}>
                              {petition.content || "-"}
                            </td>
                            <td style={{ padding: "0 8px", textAlign: "center", height: 48, color: "#6B7280", whiteSpace: "nowrap" }}>
                              {formatDate(petition.createdAt)}
                            </td>
                            <td style={{ padding: "0 8px", textAlign: "center", height: 48, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#6B7280" }}>
                              {formatCategory(petition)}
                            </td>
                            <td style={{ padding: "0 8px", textAlign: "center", height: 48, color: "#374151" }}>
                              {petition.department || "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </>
                  )}
                </tbody>
              </table>
            </div>

            {/* 페이지네이션 */}
            {totalPages > 1 && (
              <div style={{ padding: "16px 0", display: "flex", justifyContent: "center", alignItems: "center", gap: 4, borderTop: "1px solid #F3F4F6", fontFamily: FF }}>
                <button onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1} style={navBtn(false, currentPage === 1)}>‹</button>
                {pageButtons.map((page, i) =>
                  page === "..." ? (
                    <span key={`e-${i}`} style={{ padding: "0 6px", color: "#9CA3AF", fontSize: 14 }}>...</span>
                  ) : (
                    <button key={page} onClick={() => setCurrentPage(page as number)} style={navBtn(currentPage === page)} data-testid={`pagination-page-${page}`}>{page}</button>
                  )
                )}
                <button onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} style={navBtn(false, currentPage === totalPages)}>›</button>
              </div>
            )}
          </div>
          </section>
        </div>

        {/* 간격: 테이블 ↔ 푸터 80px */}
        <div style={{ height: 80 }} />
      </main>

      <SiteFooter />

      {/* 스크롤 버튼 */}
      {showScrollButtons && (
        <>
          <div style={{ position: "fixed", bottom: 96, right: 24, zIndex: 50 }}>
            <button onClick={scrollToTop} data-testid="button-scroll-to-top" title="맨 위로" style={{ width: 40, height: 40, borderRadius: "50%", backgroundColor: "#fff", border: "1px solid #E5E7EB", boxShadow: "0 2px 8px rgba(0,0,0,0.12)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ArrowUp style={{ width: 18, height: 18, color: "#6B7280" }} />
            </button>
          </div>
          <div style={{ position: "fixed", bottom: 144, right: 24, zIndex: 50 }}>
            <button onClick={scrollToBottom} data-testid="button-scroll-to-bottom" title="맨 아래로" style={{ width: 40, height: 40, borderRadius: "50%", backgroundColor: "#fff", border: "1px solid #E5E7EB", boxShadow: "0 2px 8px rgba(0,0,0,0.12)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ArrowDown style={{ width: 18, height: 18, color: "#6B7280" }} />
            </button>
          </div>
        </>
      )}


      {selectedPetitionForExtension && (
        <DeadlineExtensionDialog
          petition={selectedPetitionForExtension}
          open={isExtensionDialogOpen}
          onOpenChange={(open) => { setIsExtensionDialogOpen(open); if (!open) setSelectedPetitionForExtension(null); }}
        />
      )}
      <ResponseViewDialog
        petition={selectedPetitionForResponse}
        open={isResponseDialogOpen}
        onOpenChange={(open) => { setIsResponseDialogOpen(open); if (!open) setSelectedPetitionForResponse(null); }}
      />
    </div>
  );
}