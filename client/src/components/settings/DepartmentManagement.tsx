import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import { ko } from "date-fns/locale";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { AlertCircle, ArrowLeftRight, CalendarDays } from "lucide-react";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const pageBtn = (active = false, disabled = false): React.CSSProperties => ({
  height: 32, minWidth: 32, padding: "0 10px", borderRadius: 6,
  fontSize: 14, fontWeight: active ? 600 : 400,
  color: active ? "#fff" : disabled ? "#D1D5DB" : "#374151",
  backgroundColor: active ? "#246BEB" : "transparent",
  border: `1px solid ${active ? "#246BEB" : "#E5E7EB"}`,
  cursor: disabled ? "not-allowed" : "pointer",
  fontFamily: FF, display: "inline-flex", alignItems: "center", justifyContent: "center",
  opacity: disabled ? 0.5 : 1, lineHeight: 1,
});

function getPagination(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const result: (number | "...")[] = [];
  let start = Math.max(1, current - 2);
  let end   = Math.min(total, start + 4);
  start = Math.max(1, end - 4);
  if (start > 1) { result.push(1); if (start > 2) result.push("..."); }
  for (let i = start; i <= end; i++) result.push(i);
  if (end < total) { if (end < total - 1) result.push("..."); result.push(total); }
  return result;
}

const departmentChangeSchema = z.object({
  oldDepartment: z.string().min(1, "이전 부서를 선택해주세요"),
  newDepartment: z.string().min(1, "새 부서명을 입력해주세요"),
  changeReason: z.string().optional(),
  effectiveDate: z.date().optional(),
});

interface DepartmentChangeHistory {
  id: string;
  oldDepartment: string;
  newDepartment: string;
  changedBy: string;
  changedByUsername: string;
  changeReason: string | null;
  effectiveDate?: string | null;
  status: "pending" | "completed" | "cancelled";
  affectedData: {
    petitions: number;
    users: number;
    approvalLines: number;
    responseTemplates: number;
    ragData: number;
    responseFeedback: number;
  };
  createdAt: string;
}

const STATUS_STYLE: Record<string, { bg: string; color: string; border: string; label: string }> = {
  completed: { bg: "#EFF6FF", color: "#1D4ED8", border: "#BFDBFE", label: "완료" },
  pending:   { bg: "#FEF9C3", color: "#92400E", border: "#FDE68A", label: "예약됨" },
  cancelled: { bg: "#FEF2F2", color: "#DC2626", border: "#FECACA", label: "취소됨" },
};

export default function DepartmentManagement() {
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [oldDeptSearch, setOldDeptSearch] = useState("");
  const [oldDeptOpen, setOldDeptOpen] = useState(false);
  const [histPageSize, setHistPageSize] = useState(20);
  const [histPage,     setHistPage]     = useState(1);

  const form = useForm<z.infer<typeof departmentChangeSchema>>({
    resolver: zodResolver(departmentChangeSchema),
    defaultValues: {
      oldDepartment: "",
      newDepartment: "",
      changeReason: "",
      effectiveDate: undefined,
    },
  });

  const { data: departmentsData } = useQuery<{ success: boolean; data: string[] }>({
    queryKey: ["/api/departments/list"],
  });

  const { data: historyData, isLoading: historyLoading } = useQuery<{
    success: boolean;
    data: DepartmentChangeHistory[];
  }>({
    queryKey: ["/api/departments/change-history"],
  });

  const changeDepartmentMutation = useMutation({
    mutationFn: async (data: z.infer<typeof departmentChangeSchema>) => {
      const response = await apiRequest("POST", "/api/departments/change", {
        oldDepartment: data.oldDepartment,
        newDepartment: data.newDepartment,
        changeReason: data.changeReason || "",
        effectiveDate: data.effectiveDate ? data.effectiveDate.toISOString() : undefined,
      });
      return await response.json() as {
        success: boolean;
        message: string;
        scheduled?: boolean;
        effectiveDate?: string;
        affectedData?: {
          petitions: number;
          users: number;
          approvalLines: number;
          responseTemplates: number;
          ragData: number;
          responseFeedback: number;
        };
      };
    },
    onSuccess: (data) => {
      toast({ title: "부서 변경 완료", description: data.message });
      queryClient.invalidateQueries({ queryKey: ["/api/departments/list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/departments/change-history"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      form.reset();
      setDialogOpen(false);
    },
    onError: (error: any) => {
      toast({ variant: "destructive", title: "부서 변경 실패", description: error.message || "부서 변경 중 오류가 발생했습니다." });
    },
  });

  const onSubmit = (data: z.infer<typeof departmentChangeSchema>) => {
    if (data.oldDepartment === data.newDepartment) {
      form.setError("newDepartment", { message: "이전 부서명과 새 부서명이 동일합니다." });
      return;
    }
    changeDepartmentMutation.mutate(data);
  };

  const closeDialog = () => { form.reset(); setDialogOpen(false); setOldDeptSearch(""); setOldDeptOpen(false); };

  const departments = departmentsData?.data || [];
  const history = historyData?.data || [];
  const effectiveDate = form.watch("effectiveDate");

  const histTotalPages  = Math.max(1, Math.ceil(history.length / histPageSize));
  const histPageItems   = history.slice((histPage - 1) * histPageSize, histPage * histPageSize);
  const histPageButtons = getPagination(histPage, histTotalPages);

  useEffect(() => { if (histPage > histTotalPages) setHistPage(1); }, [history.length, histPageSize, histTotalPages]);
  const errors = form.formState.errors;
  const filteredDepts = departments.filter(d => d.includes(oldDeptSearch));

  return (
    <div style={{ fontFamily: FF }}>

      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4, fontFamily: FF }}>
            부서변경 이력
          </div>
          <span style={{ fontSize: 13, color: "#6B7280", fontFamily: FF }}>
            부서명을 변경하면 관련된 민원, 사용자, 결재라인 데이터가 일괄 업데이트됩니다.
          </span>
        </div>
        <button
          onClick={() => setDialogOpen(true)}
          data-testid="button-change-department"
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
          <ArrowLeftRight style={{ width: 14, height: 14 }} />
          부서명 변경
        </button>
      </div>

      {/* ── 부서 변경 이력 카드 ── */}
      <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>

        {/* 총 건수 + 페이지당 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 12, borderBottom: "1px solid #F3F4F6" }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{history.length}</strong>건
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
            <select
              value={histPageSize}
              onChange={e => { setHistPageSize(Number(e.target.value)); setHistPage(1); }}
              style={{ height: 32, padding: "0 8px", fontSize: 14, color: "#374151", border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", backgroundColor: "#fff", cursor: "pointer", fontFamily: FF }}
            >
              <option value={20}>20개</option>
              <option value={50}>50개</option>
              <option value={100}>100개</option>
            </select>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "13%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "9%" }} />
              <col style={{ width: "16%" }} />
              <col style={{ width: "18%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                {["변경 일시", "적용 예정일", "상태", "이전 부서", "새 부서", "변경자", "변경 사유", "영향받은 데이터"].map(h => (
                  <th key={h} style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {historyLoading && (
                <tr>
                  <td colSpan={8} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>로딩 중…</td>
                </tr>
              )}
              {!historyLoading && history.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>부서 변경 이력이 없습니다</td>
                </tr>
              )}
              {!historyLoading && histPageItems.map(item => {
                const st = STATUS_STYLE[item.status] ?? STATUS_STYLE.cancelled;
                return (
                  <tr
                    key={item.id}
                    data-testid={`history-row-${item.id}`}
                    style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                  >
                    <td style={{ padding: "12px 10px", fontSize: 14, color: "#374151", textAlign: "center" }}>
                      {new Date(item.createdAt).toLocaleString("ko-KR")}
                    </td>
                    <td style={{ padding: "12px 10px", fontSize: 14, color: "#374151", textAlign: "center" }}>
                      {item.effectiveDate ? new Date(item.effectiveDate).toLocaleDateString("ko-KR") : "즉시"}
                    </td>
                    <td style={{ padding: "12px 10px", textAlign: "center" }}>
                      <span style={{ display: "inline-block", padding: "2px 10px", background: st.bg, color: st.color, border: `1px solid ${st.border}`, borderRadius: 99, fontSize: 12, fontWeight: 500 }}>
                        {st.label}
                      </span>
                    </td>
                    <td style={{ padding: "12px 10px", textAlign: "center" }}>
                      <span style={{ display: "inline-block", padding: "2px 10px", border: "1px solid #D1D5DB", borderRadius: 99, fontSize: 12, color: "#374151", fontWeight: 500 }}>{item.oldDepartment}</span>
                    </td>
                    <td style={{ padding: "12px 10px", textAlign: "center" }}>
                      <span style={{ display: "inline-block", padding: "2px 10px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 99, fontSize: 12, color: "#1D4ED8", fontWeight: 500 }}>{item.newDepartment}</span>
                    </td>
                    <td style={{ padding: "12px 10px", fontSize: 14, color: "#374151", textAlign: "center" }}>{item.changedByUsername}</td>
                    <td style={{ padding: "12px 10px", fontSize: 14, color: "#374151", textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.changeReason || "-"}
                    </td>
                    <td style={{ padding: "12px 10px", textAlign: "center" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
                        {item.affectedData.petitions > 0 && <span style={{ fontSize: 11, color: "#374151" }}>민원 {item.affectedData.petitions}건</span>}
                        {item.affectedData.users > 0 && <span style={{ fontSize: 11, color: "#374151" }}>사용자 {item.affectedData.users}명</span>}
                        {item.affectedData.approvalLines > 0 && <span style={{ fontSize: 11, color: "#374151" }}>결재라인 {item.affectedData.approvalLines}개</span>}
                        {item.affectedData.responseTemplates > 0 && <span style={{ fontSize: 11, color: "#374151" }}>템플릿 {item.affectedData.responseTemplates}개</span>}
                        {item.affectedData.ragData > 0 && <span style={{ fontSize: 11, color: "#374151" }}>RAG {item.affectedData.ragData}개</span>}
                        {item.affectedData.responseFeedback > 0 && <span style={{ fontSize: 11, color: "#374151" }}>피드백 {item.affectedData.responseFeedback}개</span>}
                        {item.status === "pending" && <span style={{ fontSize: 11, color: "#9CA3AF" }}>예약된 변경</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 페이지네이션 */}
        {histTotalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 4, paddingTop: 16, borderTop: "1px solid #F3F4F6" }}>
            <button style={pageBtn(false, histPage === 1)} disabled={histPage === 1} onClick={() => setHistPage(p => Math.max(1, p - 1))}>‹</button>
            {histPageButtons.map((p, i) => (
              p === "..." ? (
                <span key={`e${i}`} style={{ padding: "0 6px", fontSize: 14, color: "#6B7280" }}>…</span>
              ) : (
                <button key={p} style={pageBtn(histPage === p)} onClick={() => setHistPage(p as number)}>{p}</button>
              )
            ))}
            <button style={pageBtn(false, histPage === histTotalPages)} disabled={histPage === histTotalPages} onClick={() => setHistPage(p => Math.min(histTotalPages, p + 1))}>›</button>
          </div>
        )}
      </div>

      {/* ── 부서명 변경 다이얼로그 ── */}
      <Dialog open={dialogOpen} onOpenChange={open => !open && closeDialog()}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>부서명 변경</DialogTitle>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            {/* 이전 부서명 — 콤보박스 (라벨 좌측 / 입력 우측) */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", width: 108, flexShrink: 0, paddingTop: 10, lineHeight: "20px" }}>이전 부서명 *</label>
              <div style={{ flex: 1, position: "relative" }}>
                <input
                  value={oldDeptSearch}
                  onChange={e => {
                    setOldDeptSearch(e.target.value);
                    setOldDeptOpen(true);
                    form.setValue("oldDepartment", "", { shouldValidate: false });
                  }}
                  onClick={() => setOldDeptOpen(true)}
                  onFocus={e => { e.currentTarget.style.borderColor = "#2563EB"; }}
                  onBlur={e => { e.currentTarget.style.borderColor = errors.oldDepartment ? "#DC2626" : "#D1D5DB"; setTimeout(() => setOldDeptOpen(false), 150); }}
                  placeholder="부서를 검색 혹은 선택하세요"
                  data-testid="select-old-department"
                  autoComplete="off"
                  style={{ width: "100%", height: 40, padding: "0 14px", border: `1px solid ${errors.oldDepartment ? "#DC2626" : "#D1D5DB"}`, borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none", boxSizing: "border-box" }}
                />
                {oldDeptOpen && filteredDepts.length > 0 && (
                  <div style={{ position: "absolute", top: "calc(100% + 2px)", left: 0, right: 0, background: "#fff", border: "1px solid #E5E7EB", borderRadius: 6, boxShadow: "0 4px 12px rgba(0,0,0,0.10)", zIndex: 100, maxHeight: 200, overflowY: "auto" }}>
                    {filteredDepts.map(dept => (
                      <div
                        key={dept}
                        onMouseDown={() => {
                          form.setValue("oldDepartment", dept, { shouldValidate: true });
                          setOldDeptSearch(dept);
                          setOldDeptOpen(false);
                        }}
                        data-testid={`old-dept-${dept}`}
                        style={{ padding: "10px 14px", fontSize: 14, color: "#374151", cursor: "pointer", fontFamily: FF }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.background = "#F9FAFB")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = "transparent")}
                      >
                        {dept}
                      </div>
                    ))}
                  </div>
                )}
                {errors.oldDepartment && <span style={{ fontSize: 12, color: "#DC2626", display: "block", marginTop: 4 }}>{errors.oldDepartment.message}</span>}
              </div>
            </div>

            {/* 새 부서명 — 라벨 좌측 / 입력 우측 */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", width: 108, flexShrink: 0, paddingTop: 10, lineHeight: "20px" }}>새 부서명 *</label>
              <div style={{ flex: 1 }}>
                <input
                  {...form.register("newDepartment")}
                  data-testid="input-new-department"
                  placeholder="새 부서명을 입력하세요"
                  style={{ width: "100%", height: 40, padding: "0 14px", border: `1px solid ${errors.newDepartment ? "#DC2626" : "#D1D5DB"}`, borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none", boxSizing: "border-box" }}
                  onFocus={e => (e.currentTarget.style.borderColor = errors.newDepartment ? "#DC2626" : "#2563EB")}
                  onBlur={e => (e.currentTarget.style.borderColor = errors.newDepartment ? "#DC2626" : "#D1D5DB")}
                />
                {errors.newDepartment && <span style={{ fontSize: 12, color: "#DC2626", display: "block", marginTop: 4 }}>{errors.newDepartment.message}</span>}
              </div>
            </div>

            {/* 변경 사유 */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", width: 108, flexShrink: 0, paddingTop: 10, lineHeight: "20px" }}>변경 사유 (선택)</label>
              <div style={{ flex: 1 }}>
                <textarea
                  {...form.register("changeReason")}
                  data-testid="textarea-change-reason"
                  placeholder="부서명 변경 사유를 입력하세요"
                  rows={3}
                  style={{ display: "block", width: "100%", margin: 0, padding: "10px 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none", resize: "vertical", boxSizing: "border-box" }}
                  onFocus={e => (e.currentTarget.style.borderColor = "#2563EB")}
                  onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
                />
              </div>
            </div>

            {/* 적용 예정일 — 라벨 좌측 / 버튼 우측 */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", width: 108, flexShrink: 0, paddingTop: 10, lineHeight: "20px" }}>적용 예정일 (선택)</label>
              <div style={{ flex: 1 }}>
                <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      data-testid="button-select-date"
                      style={{ width: "100%", height: 40, padding: "0 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: effectiveDate ? "#374151" : "#9CA3AF", fontFamily: FF, background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", outline: "none", boxSizing: "border-box" }}
                    >
                      <span>{effectiveDate ? format(effectiveDate, "PPP", { locale: ko }) : "적용 날짜를 선택하세요(미선택 시 즉시 적용)"}</span>
                      <CalendarDays style={{ width: 16, height: 16, color: "#9CA3AF", flexShrink: 0 }} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent style={{ width: "auto", padding: 0 }} align="start">
                    <Calendar
                      mode="single"
                      selected={effectiveDate}
                      onSelect={date => { form.setValue("effectiveDate", date); setDatePickerOpen(false); }}
                      disabled={date => date < new Date(new Date().setHours(0, 0, 0, 0))}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {/* 주의사항 */}
            <div style={{ padding: "12px 14px", background: "#FFFBEB", border: "1px solid #FCD34D", borderRadius: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <AlertCircle style={{ width: 15, height: 15, color: "#D97706", flexShrink: 0 }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: "#92400E" }}>주의사항</span>
              </div>
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
                <li style={{ fontSize: 13, color: "#92400E", display: "flex", gap: 4 }}>
                  <span style={{ flexShrink: 0 }}>•</span>
                  <span>해당 부서의 모든 민원, 사용자 및 관련 설정(결재라인, 답변 템플릿, RAG 데이터)이 새 부서로 변경됩니다.</span>
                </li>
                <li style={{ fontSize: 13, color: "#92400E", display: "flex", gap: 4 }}>
                  <span style={{ flexShrink: 0 }}>•</span>
                  <span>변경 이력은 자동으로 기록되며 복구할 수 없습니다.</span>
                </li>
              </ul>
            </div>

            {/* 버튼 */}
            <div style={{ display: "flex", justifyContent: "center", paddingTop: 4 }}>
              <button
                type="submit"
                disabled={changeDepartmentMutation.isPending}
                data-testid="button-submit-change"
                style={{ height: 40, padding: "0 48px", fontSize: 14, fontWeight: 600, color: "#fff", background: changeDepartmentMutation.isPending ? "#93C5FD" : "#2563EB", border: "none", borderRadius: 6, cursor: changeDepartmentMutation.isPending ? "not-allowed" : "pointer", fontFamily: FF }}
                onMouseEnter={e => { if (!changeDepartmentMutation.isPending) (e.currentTarget as HTMLElement).style.background = "#1A56D3"; }}
                onMouseLeave={e => { if (!changeDepartmentMutation.isPending) (e.currentTarget as HTMLElement).style.background = "#2563EB"; }}
              >
                {changeDepartmentMutation.isPending ? "변경 중..." : "변경하기"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
