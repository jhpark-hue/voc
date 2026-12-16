import { useState, useRef, useEffect, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronLeft, ChevronRight, Plus, Pencil, Trash2 } from "lucide-react";
import type { PetitionCategory } from "@shared/schema";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const LEVELS = [
  { value: "type",   label: "민원유형" },
  { value: "main",   label: "대분류" },
  { value: "sub",    label: "중분류" },
  { value: "detail", label: "소분류" },
];

const PAGE_SIZES = [20, 50, 100];
const KEYWORD_MAX = 3;

/* ── 페이지 버튼 스타일 ── */
const pageBtn = (active = false, disabled = false): React.CSSProperties => ({
  height: 32, minWidth: 32, padding: "0 10px", borderRadius: 6,
  fontSize: 14, fontWeight: active ? 600 : 400,
  color: active ? "#fff" : disabled ? "#D1D5DB" : "#374151",
  backgroundColor: active ? "#246BEB" : "transparent",
  border: `1px solid ${active ? "#246BEB" : "#E5E7EB"}`,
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

/* ── 커스텀 드롭다운 (completed-petitions 동일) ── */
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
                fontFamily: FF, color: opt.value === value ? "#246BEB" : "#374151",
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
export function CategoryCodeManagement() {
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm]   = useState("");
  const [filterLevel, setFilterLevel] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize]       = useState(20);

  const [showAddDialog, setShowAddDialog]     = useState(false);
  const [editingCategory, setEditingCategory] = useState<PetitionCategory | null>(null);

  const [newCategory, setNewCategory] = useState({
    level: "type", code: "", name: "", parentCode: "", keywords: "",
  });

  /* ── API ── */
  const { data: categoriesResponse, isLoading } = useQuery<{ success: boolean; data: PetitionCategory[] }>({
    queryKey: ["/api/petition-categories"],
  });
  const categories = categoriesResponse?.data || [];

  const createMutation = useMutation({
    mutationFn: async (data: any) => (await apiRequest("POST", "/api/petition-categories", data)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/petition-categories"] });
      setShowAddDialog(false);
      setNewCategory({ level: "type", code: "", name: "", parentCode: "", keywords: "" });
      toast({ title: "분류 코드 추가 완료", description: "새 분류 코드가 추가되었습니다." });
    },
    onError: () => toast({ title: "추가 실패", description: "분류 코드 추가에 실패했습니다.", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) =>
      (await apiRequest("PATCH", `/api/petition-categories/${id}`, data)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/petition-categories"] });
      setEditingCategory(null);
      toast({ title: "수정 완료", description: "분류 코드가 수정되었습니다." });
    },
    onError: () => toast({ title: "수정 실패", description: "분류 코드 수정에 실패했습니다.", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/petition-categories/${id}`)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/petition-categories"] });
      toast({ title: "삭제 완료", description: "분류 코드가 삭제되었습니다." });
    },
    onError: () => toast({ title: "삭제 실패", description: "분류 코드 삭제에 실패했습니다.", variant: "destructive" }),
  });

  /* ── 필터 / 페이지 ── */
  const filtered = useMemo(() => categories.filter(cat => {
    const matchLevel  = filterLevel === "all" || cat.level === filterLevel;
    const q = searchTerm.toLowerCase();
    const matchSearch = !q ||
      cat.name?.toLowerCase().includes(q) ||
      cat.code?.toLowerCase().includes(q) ||
      cat.keywords?.some(k => k.toLowerCase().includes(q));
    return matchLevel && matchSearch;
  }), [categories, filterLevel, searchTerm]);

  const stats = useMemo(() => {
    const s: Record<string, number> = {};
    LEVELS.forEach(l => { s[l.value] = categories.filter(c => c.level === l.value).length; });
    return s;
  }, [categories]);

  const totalPages  = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageItems   = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageButtons = getPagination(currentPage, totalPages);

  useEffect(() => { if (currentPage > totalPages) setCurrentPage(1); }, [filtered.length, pageSize, totalPages]);

  const parentOptions = useMemo(() => {
    const map: Record<string, string> = { main: "type", sub: "main", detail: "sub" };
    const pl = map[newCategory.level];
    return pl ? categories.filter(c => c.level === pl) : [];
  }, [categories, newCategory.level]);

  const editParentOptions = useMemo(() => {
    if (!editingCategory) return [];
    const map: Record<string, string> = { main: "type", sub: "main", detail: "sub" };
    const pl = map[editingCategory.level];
    return pl ? categories.filter(c => c.level === pl) : [];
  }, [categories, editingCategory]);

  const getLevelLabel   = (level: string) => LEVELS.find(l => l.value === level)?.label || level;
  const getParentDisplay = (parentCode: string | null) => {
    if (!parentCode) return "-";
    const p = categories.find(c => c.code === parentCode);
    return p ? `${p.name} (${getLevelLabel(p.level)})` : parentCode;
  };

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    setSearchTerm(searchInput);
    setCurrentPage(1);
  };

  const handleSubmitNew = () => {
    if (!newCategory.code || !newCategory.name) {
      toast({ title: "입력 오류", description: "코드와 이름은 필수입니다.", variant: "destructive" });
      return;
    }
    createMutation.mutate({
      level: newCategory.level,
      code: newCategory.code,
      name: newCategory.name,
      parentCode: newCategory.parentCode || null,
      keywords: newCategory.keywords ? newCategory.keywords.split(",").map(k => k.trim()).filter(Boolean) : [],
    });
  };

  const handleUpdate = () => {
    if (!editingCategory) return;
    updateMutation.mutate({
      id: editingCategory.id,
      data: {
        level: editingCategory.level,
        code: editingCategory.code,
        name: editingCategory.name,
        parentCode: editingCategory.parentCode,
        keywords: editingCategory.keywords,
      },
    });
  };

  const levelOptions = [
    { label: "민원 분류", value: "all" },
    ...LEVELS.map(l => ({ label: l.label, value: l.value })),
  ];

  /* ════ RENDER ════ */
  return (
    <div style={{ fontFamily: FF }}>

      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4, fontFamily: FF }}>
            분류 코드 관리
          </div>
          <span style={{ fontSize: 13, color: "#6B7280", fontFamily: FF }}>
            민원 분류 체계(민원유형 → 대분류 → 중분류 → 소분류)를 관리합니다.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowAddDialog(true)}
          data-testid="button-add-category"
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            height: 40, padding: "0 18px", flexShrink: 0,
            backgroundColor: "#246BEB", color: "#fff",
            border: "none", borderRadius: 6,
            fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#246BEB")}
        >
          <Plus size={15} />
          분류 추가
        </button>
      </div>

      {/* ── 검색 카드 ── */}
      <form onSubmit={handleSearch}>
        <div style={{
          backgroundColor: "#fff",
          border: "1px solid #E5E7EB",
          borderRadius: 8,
          padding: "16px 24px",
          marginBottom: 20,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="분류명이나 분류코드 또는 키워드를 검색하세요"
              data-testid="input-category-search"
              style={{
                width: 360, flexShrink: 0, height: 40,
                padding: "0 14px", boxSizing: "border-box",
                border: "1px solid #D1D5DB", borderRadius: 6,
                fontSize: 14, color: "#374151", fontFamily: FF, outline: "none",
              }}
              onFocus={e => (e.currentTarget.style.borderColor = "#246BEB")}
              onBlur={e  => (e.currentTarget.style.borderColor = "#D1D5DB")}
            />
            <SelectDropdown
              value={filterLevel}
              options={levelOptions}
              onChange={v => { setFilterLevel(v); setCurrentPage(1); }}
              width={130}
            />
            <button
              type="submit"
              style={{
                height: 40, padding: "0 24px", flexShrink: 0,
                backgroundColor: "#246BEB", color: "#fff",
                border: "none", borderRadius: 6,
                fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF,
              }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#246BEB")}
            >
              검색
            </button>
          </div>
        </div>
      </form>

      {/* ── 테이블 외곽 카드 ── */}
      <div style={{
        backgroundColor: "#fff",
        border: "1px solid #E5E7EB",
        borderRadius: 8,
        padding: "24px",
      }}>

        {/* 총 N건 + 페이지당 */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          paddingBottom: 12,
        }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{filtered.length}</strong>건
            <span style={{ color: "#6B7280", marginLeft: 4 }}>
              (민원유형 {stats["type"] || 0}·대분류 {stats["main"] || 0}·중분류 {stats["sub"] || 0}·소분류 {stats["detail"] || 0})
            </span>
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

        {/* ── 테이블 ── */}
        <div style={{ overflowX: "auto" }}>
          <table style={{
            width: "100%",
            borderCollapse: "collapse",
            tableLayout: "fixed",
            backgroundColor: "transparent",
            fontFamily: FF,
          }}>
            <colgroup>
              <col style={{ width: "10%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "22%" }} />
              <col style={{ width: "27%" }} />
              <col style={{ width: "7%" }} />
            </colgroup>

            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                {["분류", "분류명", "분류코드", "상위 분류"].map(h => (
                  <th key={h} style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>
                    {h}
                  </th>
                ))}
                <th style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left", whiteSpace: "nowrap" }}>
                  키워드
                </th>
                <th style={{ padding: "12px 10px" }} />
              </tr>
            </thead>

            <tbody>
              {isLoading && (
                <tr>
                  <td colSpan={6} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                    로딩 중…
                  </td>
                </tr>
              )}

              {!isLoading && pageItems.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                    {searchTerm || filterLevel !== "all" ? "검색 결과가 없습니다." : "등록된 분류 코드가 없습니다."}
                  </td>
                </tr>
              )}

              {!isLoading && pageItems.map(cat => (
                <tr
                  key={cat.id}
                  style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                >
                  {/* 분류 */}
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151" }}>
                    {getLevelLabel(cat.level)}
                  </td>
                  {/* 분류명 */}
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#111827", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                    {cat.name}
                  </td>
                  {/* 분류코드 */}
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                    {cat.code}
                  </td>
                  {/* 상위 분류 */}
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#6B7280", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                    {getParentDisplay(cat.parentCode)}
                  </td>
                  {/* 키워드 */}
                  <td style={{ padding: "13px 10px", textAlign: "left" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {cat.keywords?.slice(0, KEYWORD_MAX).map((kw, idx) => (
                        <span key={idx} style={{
                          display: "inline-flex", alignItems: "center",
                          padding: "2px 8px", borderRadius: 12,
                          border: "1px solid #D1D5DB", backgroundColor: "#F9FAFB",
                          fontSize: 12, color: "#374151", fontFamily: FF, whiteSpace: "nowrap",
                        }}>
                          {kw}
                        </span>
                      ))}
                      {cat.keywords && cat.keywords.length > KEYWORD_MAX && (
                        <span style={{
                          display: "inline-flex", alignItems: "center",
                          padding: "2px 8px", borderRadius: 12,
                          border: "1px solid #D1D5DB", backgroundColor: "#F9FAFB",
                          fontSize: 12, color: "#6B7280", fontFamily: FF,
                        }}>
                          +{cat.keywords.length - KEYWORD_MAX}
                        </span>
                      )}
                    </div>
                  </td>
                  {/* 액션 */}
                  <td style={{ padding: "13px 8px", textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => setEditingCategory(cat)}
                        data-testid={`button-edit-${cat.id}`}
                        style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: "#6B7280", display: "flex", alignItems: "center" }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#246BEB")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => { if (confirm("이 분류 코드를 삭제하시겠습니까?")) deleteMutation.mutate(cat.id); }}
                        data-testid={`button-delete-${cat.id}`}
                        style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: "#6B7280", display: "flex", alignItems: "center" }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#DC2626")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── 페이지네이션 ── */}
        {totalPages > 1 && (
          <div style={{
            display: "flex", justifyContent: "center", alignItems: "center", gap: 4,
            padding: "16px 0 0",
            borderTop: "1px solid #F3F4F6",
            fontFamily: FF,
          }}>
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

      {/* ════ 추가 다이얼로그 ════ */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>새 분류 코드 추가</DialogTitle>
          </DialogHeader>
          <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block", fontFamily: FF }}>분류 레벨 *</label>
              <Select value={newCategory.level} onValueChange={v => setNewCategory({ ...newCategory, level: v, parentCode: "" })}>
                <SelectTrigger style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }} data-testid="select-new-level">
                  <SelectValue placeholder="선택" />
                </SelectTrigger>
                <SelectContent>
                  {LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block", fontFamily: FF }}>코드 *</label>
              <Input value={newCategory.code} onChange={e => setNewCategory({ ...newCategory, code: e.target.value })} placeholder="예: VOC_REQ" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} data-testid="input-new-code" />
            </div>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block", fontFamily: FF }}>이름 *</label>
              <Input value={newCategory.name} onChange={e => setNewCategory({ ...newCategory, name: e.target.value })} placeholder="예: 요청" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} data-testid="input-new-name" />
            </div>
            {newCategory.level !== "type" && (
              <div>
                <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block", fontFamily: FF }}>상위 분류</label>
                <Select value={newCategory.parentCode} onValueChange={v => setNewCategory({ ...newCategory, parentCode: v })}>
                  <SelectTrigger style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }} data-testid="select-parent">
                    <SelectValue placeholder="상위 분류 선택" />
                  </SelectTrigger>
                  <SelectContent>
                    {parentOptions.map(opt => <SelectItem key={opt.code} value={opt.code}>{opt.name} ({opt.code})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block", fontFamily: FF }}>키워드 (콤마로 구분)</label>
              <Input value={newCategory.keywords} onChange={e => setNewCategory({ ...newCategory, keywords: e.target.value })} placeholder="예: 예약, 좌석, 변경" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} data-testid="input-new-keywords" />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <button type="button" onClick={() => setShowAddDialog(false)} style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}>취소</button>
              <button type="button" onClick={handleSubmitNew} disabled={createMutation.isPending} data-testid="button-confirm-add" style={{ height: 36, padding: "0 18px", background: "#2563EB", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF }}>
                {createMutation.isPending ? "추가 중..." : "추가"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ════ 수정 다이얼로그 ════ */}
      <Dialog open={!!editingCategory} onOpenChange={open => { if (!open) setEditingCategory(null); }}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>분류 코드 수정</DialogTitle>
          </DialogHeader>
          {editingCategory && (
            <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
              <div>
                <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>분류 레벨</Label>
                <Select value={editingCategory.level} onValueChange={v => setEditingCategory({ ...editingCategory, level: v })}>
                  <SelectTrigger style={{ fontFamily: FF, fontSize: 14 }}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>코드</Label>
                <Input value={editingCategory.code} onChange={e => setEditingCategory({ ...editingCategory, code: e.target.value })} style={{ fontFamily: FF, fontSize: 14 }} />
              </div>
              <div>
                <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>이름</Label>
                <Input value={editingCategory.name} onChange={e => setEditingCategory({ ...editingCategory, name: e.target.value })} style={{ fontFamily: FF, fontSize: 14 }} />
              </div>
              {editingCategory.level !== "type" && (
                <div>
                  <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>상위 분류</Label>
                  <Select value={editingCategory.parentCode || ""} onValueChange={v => setEditingCategory({ ...editingCategory, parentCode: v || null })}>
                    <SelectTrigger style={{ fontFamily: FF, fontSize: 14 }}><SelectValue placeholder="상위 분류 선택" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">없음</SelectItem>
                      {editParentOptions.map(opt => <SelectItem key={opt.code} value={opt.code}>{opt.name} ({opt.code})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>키워드 (콤마로 구분)</Label>
                <Input
                  value={editingCategory.keywords?.join(", ") || ""}
                  onChange={e => setEditingCategory({ ...editingCategory, keywords: e.target.value.split(",").map(k => k.trim()).filter(Boolean) })}
                  style={{ fontFamily: FF, fontSize: 14 }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <Button variant="outline" onClick={() => setEditingCategory(null)} style={{ fontFamily: FF, fontSize: 14 }}>취소</Button>
                <Button onClick={handleUpdate} disabled={updateMutation.isPending} style={{ backgroundColor: "#2563EB", color: "#fff", fontFamily: FF, fontSize: 14, border: "none" }}>
                  {updateMutation.isPending ? "저장 중..." : "저장"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
