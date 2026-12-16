import { useState, useEffect } from "react";
import DepartmentMultiSelect from "@/components/DepartmentMultiSelect";
import DeptCombobox from "@/components/DeptCombobox";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Edit2, Trash2, Plus, Download, CheckCircle2, AlertCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { DEPARTMENTS, CATEGORIES } from "@shared/constants";
import type { ResponseTemplate } from "@shared/schema";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';
const PAGE_SIZES = [10, 20, 50, 100];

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

interface VocPreviewTemplate {
  inquiryContent: string;
  department: string;
  responseContent: string;
  category: string;
  keywords: string[];
  isNew: boolean;
}
interface VocPreviewResponse {
  templates: VocPreviewTemplate[];
  summary: { total: number; newTemplates: number; existingTemplates: number };
}
interface TemplateFormData {
  inquiryContent: string;
  department: string;
  responseContent: string;
  category: string;
  keywords: string;
}
const defaultFormData: TemplateFormData = { inquiryContent: "", department: "", responseContent: "", category: "", keywords: "" };

export default function ResponseTemplateManagement() {
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDepts, setSelectedDepts] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [vocDialogOpen, setVocDialogOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ResponseTemplate | null>(null);
  const [formData, setFormData] = useState<TemplateFormData>(defaultFormData);

  const { data: templates = [], isLoading } = useQuery<ResponseTemplate[]>({
    queryKey: ["/api/admin/response-templates"],
  });

  const { data: vocPreview, isLoading: isLoadingVocPreview, refetch: refetchVocPreview } = useQuery<VocPreviewResponse>({
    queryKey: ["/api/admin/response-templates/voc-preview"],
    enabled: vocDialogOpen,
  });

  const initVocMutation = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/admin/response-templates/init-voc")).json(),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/response-templates"] });
      toast({ title: "VOC 표준 템플릿 등록 완료", description: `${data.created}개 템플릿이 등록되었습니다.` });
      setVocDialogOpen(false);
    },
    onError: () => toast({ title: "등록 실패", variant: "destructive" }),
  });

  const createMutation = useMutation({
    mutationFn: async (data: TemplateFormData) => {
      const keywords = data.keywords.split(",").map(k => k.trim()).filter(Boolean);
      return (await apiRequest("POST", "/api/admin/response-templates", { ...data, keywords: keywords.length ? keywords : null })).json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/response-templates"] }); toast({ title: "템플릿 생성 완료" }); resetForm(); },
    onError: () => toast({ title: "생성 실패", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: TemplateFormData }) => {
      const keywords = data.keywords.split(",").map(k => k.trim()).filter(Boolean);
      return (await apiRequest("PATCH", `/api/admin/response-templates/${id}`, { ...data, keywords: keywords.length ? keywords : null })).json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/response-templates"] }); toast({ title: "템플릿 수정 완료" }); resetForm(); },
    onError: () => toast({ title: "수정 실패", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/admin/response-templates/${id}`)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/response-templates"] }); toast({ title: "삭제 완료" }); },
    onError: () => toast({ title: "삭제 실패", variant: "destructive" }),
  });

  const resetForm = () => { setFormData(defaultFormData); setEditingTemplate(null); setDialogOpen(false); };

  const handleEdit = (t: ResponseTemplate) => {
    setEditingTemplate(t);
    setFormData({ inquiryContent: t.inquiryContent, department: t.department, responseContent: t.responseContent, category: t.category, keywords: t.keywords?.join(", ") || "" });
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!formData.inquiryContent || !formData.department || !formData.responseContent || !formData.category) {
      toast({ title: "입력 오류", description: "모든 필수 항목을 입력해주세요.", variant: "destructive" });
      return;
    }
    if (editingTemplate) updateMutation.mutate({ id: editingTemplate.id, data: formData });
    else createMutation.mutate(formData);
  };

  const filtered = templates.filter(t => {
    const q = searchQuery.toLowerCase();
    const matchQ = !q || t.inquiryContent.toLowerCase().includes(q) || t.responseContent.toLowerCase().includes(q) || (t.keywords || []).some(k => k.toLowerCase().includes(q));
    const matchD = selectedDepts.size === 0 || selectedDepts.has(t.department ?? "");
    return matchQ && matchD;
  });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageButtons = getPagination(currentPage, totalPages);

  useEffect(() => { if (currentPage > totalPages) setCurrentPage(1); }, [totalCount, pageSize, totalPages]);

  const handleSearch = (e: React.FormEvent) => { e.preventDefault(); setSearchQuery(searchInput); setCurrentPage(1); };


  return (
    <div style={{ fontFamily: FF }}>
      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>부서별 답변 템플릿 관리</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={() => { setVocDialogOpen(true); refetchVocPreview(); }}
            data-testid="button-init-voc-templates"
            style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}
          >
            VOC 표준 템플릿 등록
          </button>
          <button
            onClick={() => { setEditingTemplate(null); setFormData(defaultFormData); setDialogOpen(true); }}
            data-testid="button-add-template"
            style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#2563EB", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF, display: "flex", alignItems: "center", gap: 6 }}
          >
            <Plus style={{ width: 15, height: 15 }} />
            템플릿 추가
          </button>
        </div>
      </div>

      {/* ── 검색 카드 ── */}
      <form onSubmit={handleSearch}>
        <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 24px", marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="민원유형 또는 키워드를 검색하세요"
              style={{ width: 360, flexShrink: 0, height: 40, padding: "0 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none", boxSizing: "border-box" }}
              onFocus={e => (e.currentTarget.style.borderColor = "#246BEB")}
              onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
            />
            <DepartmentMultiSelect selectedDepartments={selectedDepts} onChange={next => { setSelectedDepts(next); setCurrentPage(1); }} />
            <button
              type="submit"
              style={{ height: 40, padding: "0 24px", flexShrink: 0, backgroundColor: "#246BEB", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#246BEB")}
            >
              검색
            </button>
          </div>
        </div>
      </form>

      {/* ── 테이블 카드 ── */}
      <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
        {/* 총 N건 + 페이지당 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 12 }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{totalCount}</strong>건
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
            <select
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
              style={{ height: 32, padding: "0 8px", fontSize: 14, color: "#374151", border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", backgroundColor: "#fff", cursor: "pointer", fontFamily: FF }}
            >
              {PAGE_SIZES.map(n => <option key={n} value={n}>{n}개</option>)}
            </select>
          </div>
        </div>

        {/* 테이블 */}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "11%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "36%" }} />
              <col style={{ width: "25%" }} />
              <col style={{ width: "8%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>주관부서</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>민원유형</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "left" }}>답변 템플릿</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>키워드</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>로딩 중…</td></tr>
              )}
              {!isLoading && pageItems.length === 0 && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                  {searchQuery || selectedDepts.size > 0 ? "검색 결과가 없습니다." : "등록된 템플릿이 없습니다. 새 템플릿을 추가하세요."}
                </td></tr>
              )}
              {!isLoading && pageItems.map(t => (
                <tr
                  key={t.id}
                  data-testid={`template-row-${t.id}`}
                  style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                >
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#374151", textAlign: "center", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                    {t.department}
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#374151", textAlign: "center", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }} title={t.inquiryContent}>
                    {t.inquiryContent}
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#374151", textAlign: "left", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }} title={t.responseContent}>
                    {t.responseContent}
                  </td>
                  <td style={{ padding: "12px 12px", textAlign: "center" }}>
                    {t.keywords && t.keywords.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "nowrap", gap: 4, justifyContent: "center", overflow: "hidden" }}>
                        {t.keywords.slice(0, 3).map((kw, i) => (
                          <span key={i} style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", border: "1px solid #D1D5DB", borderRadius: 12, fontSize: 12, color: "#374151", backgroundColor: "#F9FAFB", whiteSpace: "nowrap" }}>{kw}</span>
                        ))}
                        {t.keywords.length > 3 && (
                          <span style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", border: "1px solid #D1D5DB", borderRadius: 12, fontSize: 12, color: "#6B7280", backgroundColor: "#F9FAFB" }}>+{t.keywords.length - 3}</span>
                        )}
                      </div>
                    ) : <span style={{ fontSize: 13, color: "#9CA3AF" }}>-</span>}
                  </td>
                  <td style={{ padding: "12px 8px", textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                      <button
                        onClick={() => handleEdit(t)}
                        data-testid={`button-edit-template-${t.id}`}
                        style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", border: "none", background: "none", cursor: "pointer", borderRadius: 4, color: "#6B7280" }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#2563EB")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                      >
                        <Edit2 style={{ width: 14, height: 14 }} />
                      </button>
                      <button
                        onClick={() => { if (confirm("이 템플릿을 삭제하시겠습니까?")) deleteMutation.mutate(t.id); }}
                        data-testid={`button-delete-template-${t.id}`}
                        style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", border: "none", background: "none", cursor: "pointer", borderRadius: 4, color: "#6B7280" }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#DC2626")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                      >
                        <Trash2 style={{ width: 14, height: 14 }} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 페이지네이션 */}
        {totalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 4, paddingTop: 16 }}>
            <button style={pageBtn(false, currentPage === 1)} disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))}>
              <ChevronLeft style={{ width: 14, height: 14 }} />
            </button>
            {pageButtons.map((p, i) => (
              p === "..." ? (
                <span key={`e${i}`} style={{ padding: "0 6px", fontSize: 14, color: "#6B7280" }}>…</span>
              ) : (
                <button key={p} style={pageBtn(currentPage === p)} onClick={() => setCurrentPage(p as number)}>{p}</button>
              )
            ))}
            <button style={pageBtn(false, currentPage === totalPages)} disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}>
              <ChevronRight style={{ width: 14, height: 14 }} />
            </button>
          </div>
        )}
      </div>

      {/* ── 추가/수정 다이얼로그 ── */}
      <Dialog open={dialogOpen} onOpenChange={open => { if (!open) resetForm(); setDialogOpen(open); }}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 640, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontSize: 19, fontWeight: 700, color: "#111827", fontFamily: FF }}>{editingTemplate ? "템플릿 수정" : "새 템플릿 추가"}</DialogTitle>
          </DialogHeader>
          <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block" }}>담당 부서 *</label>
                <DeptCombobox
                  value={formData.department}
                  onChange={v => setFormData({ ...formData, department: v })}
                  placeholder="부서를 검색 혹은 선택하세요."
                  testId="select-template-department"
                />
              </div>
              <div>
                <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block" }}>카테고리 *</label>
                <Select value={formData.category} onValueChange={v => setFormData({ ...formData, category: v })}>
                  <SelectTrigger data-testid="select-template-category" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue placeholder="카테고리 선택" /></SelectTrigger>
                  <SelectContent>{CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block" }}>민원 내용 유형 *</label>
              <Textarea placeholder="이 템플릿이 적용되는 민원 내용의 유형을 설명하세요." value={formData.inquiryContent} onChange={e => setFormData({ ...formData, inquiryContent: e.target.value })} rows={3} data-testid="textarea-template-inquiry" style={{ fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
            </div>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block" }}>답변 템플릿 내용 *</label>
              <Textarea placeholder="해당 민원 유형에 대한 표준 답변 내용을 입력하세요." value={formData.responseContent} onChange={e => setFormData({ ...formData, responseContent: e.target.value })} rows={6} data-testid="textarea-template-response" style={{ fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
            </div>
            <div>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 4, display: "block" }}>키워드 (쉼표로 구분)</label>
              <Input placeholder="예: 예약, 승차권, 열차시간" value={formData.keywords} onChange={e => setFormData({ ...formData, keywords: e.target.value })} data-testid="input-template-keywords" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <button onClick={resetForm} style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}>취소</button>
              <button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending} data-testid="button-save-template"
                style={{ height: 36, padding: "0 18px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#2563EB", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF }}>
                {createMutation.isPending || updateMutation.isPending ? "저장 중..." : "저장"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── VOC 미리보기 다이얼로그 ── */}
      <Dialog open={vocDialogOpen} onOpenChange={setVocDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[80vh]" style={{ borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}><Download className="h-5 w-5" />VOC 표준 답변 템플릿 일괄 등록</DialogTitle>
          </DialogHeader>
          <p style={{ fontSize: 13, color: "#6B7280", marginTop: -4, marginBottom: 4 }}>2025년 4월 영업기획처 고객의소리(VOC) 표준화 답변양식을 기반으로 한 템플릿을 일괄 등록합니다.</p>
          {isLoadingVocPreview ? (
            <div className="text-center py-8 text-gray-500">템플릿 정보를 불러오는 중...</div>
          ) : vocPreview ? (
            <div className="space-y-4">
              <Alert>
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>등록 예정 템플릿</AlertTitle>
                <AlertDescription>
                  총 {vocPreview.summary.total}개 중 <span className="font-semibold text-green-600">{vocPreview.summary.newTemplates}개</span>가 새로 등록되고, <span className="text-muted-foreground">{vocPreview.summary.existingTemplates}개</span>는 건너뜁니다.
                </AlertDescription>
              </Alert>
              <ScrollArea className="h-[400px] rounded-md border p-4">
                <div className="space-y-4">
                  {Object.entries(
                    vocPreview.templates.reduce((acc, t) => { if (!acc[t.department]) acc[t.department] = []; acc[t.department].push(t); return acc; }, {} as Record<string, VocPreviewTemplate[]>)
                  ).map(([dept, deptTemplates]) => (
                    <div key={dept} className="space-y-2">
                      <h4 className="font-semibold text-sm flex items-center gap-2">
                        <Badge variant="outline">{dept}</Badge>
                        <span className="text-muted-foreground">({deptTemplates.length}개)</span>
                      </h4>
                      <div className="grid gap-2 pl-4">
                        {deptTemplates.map((t, idx) => (
                          <div key={`${dept}-${idx}`} className={`flex items-center gap-2 text-sm p-2 rounded ${t.isNew ? "bg-green-50" : "bg-muted/50"}`}>
                            {t.isNew ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : <AlertCircle className="h-4 w-4 text-muted-foreground" />}
                            <Badge variant="secondary" className="text-xs">{t.category}</Badge>
                            <span className="truncate flex-1">{t.inquiryContent}</span>
                            {t.isNew ? <Badge className="bg-green-100 text-green-700 text-xs">새로 등록</Badge> : <Badge variant="outline" className="text-xs text-muted-foreground">등록됨</Badge>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          ) : null}
          <DialogFooter>
            <button onClick={() => setVocDialogOpen(false)} style={{ height: 36, padding: "0 16px", fontSize: 14, color: "#374151", background: "#fff", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}>취소</button>
            <button onClick={() => initVocMutation.mutate()} disabled={initVocMutation.isPending || !vocPreview || vocPreview.summary.newTemplates === 0} data-testid="button-confirm-voc-init"
              style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#2563EB", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF }}>
              {initVocMutation.isPending ? "등록 중..." : `${vocPreview?.summary.newTemplates || 0}개 템플릿 등록`}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
