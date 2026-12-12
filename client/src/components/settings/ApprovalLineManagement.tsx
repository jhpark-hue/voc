import { useState, useEffect } from "react";
import DeptCombobox from "@/components/DeptCombobox";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Plus, Pencil, Trash2 } from "lucide-react";
import type { ApprovalLine, User } from "@shared/schema";
import { DEPARTMENTS } from "@shared/constants";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const pageBtn = (active = false, disabled = false): React.CSSProperties => ({
  height: 32, minWidth: 32, padding: "0 10px", borderRadius: 6,
  fontSize: 14, fontWeight: active ? 600 : 400,
  color: active ? "#fff" : disabled ? "#D1D5DB" : "#374151",
  backgroundColor: active ? "#16654E" : "transparent",
  border: `1px solid ${active ? "#16654E" : "#E5E7EB"}`,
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

interface ApprovalLineManagementProps {
  currentUser?: User | null;
}

export default function ApprovalLineManagement({ currentUser }: ApprovalLineManagementProps) {
  const { toast } = useToast();

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingLine, setEditingLine]   = useState<ApprovalLine | null>(null);
  const [pageSize,    setPageSize]      = useState(20);
  const [currentPage, setCurrentPage]  = useState(1);
  const [formData, setFormData] = useState({
    department:      "",
    step1ApproverId: null as string | null,
    step2ApproverId: null as string | null,
    step3ApproverId: null as string | null,
  });

  const isDepartmentUser = currentUser?.role === "department";
  const userDepartment   = currentUser?.department;

  const { data: approvalLines = [], isLoading } = useQuery<ApprovalLine[]>({
    queryKey: ["/api/approval-lines"],
    enabled: !!currentUser,
  });

  const { data: users = [] } = useQuery<User[]>({
    queryKey: ["/api/users"],
    enabled: !!currentUser,
  });

  const approverUsers = users.filter(u => u.role === "approver");

  /* ── mutations ── */
  const createMutation = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/approval-lines", formData)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/approval-lines"] });
      toast({ title: "성공", description: "결재 라인이 생성되었습니다." });
      resetForm(); setIsDialogOpen(false);
    },
    onError: (e: any) => toast({ title: "생성 실패", description: e.message || "오류가 발생했습니다.", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingLine) return;
      return (await apiRequest("PATCH", `/api/approval-lines/${editingLine.id}`, formData)).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/approval-lines"] });
      toast({ title: "성공", description: "결재 라인이 수정되었습니다." });
      resetForm(); setIsDialogOpen(false);
    },
    onError: (e: any) => toast({ title: "수정 실패", description: e.message || "오류가 발생했습니다.", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/approval-lines/${id}`)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/approval-lines"] });
      toast({ title: "성공", description: "결재 라인이 삭제되었습니다." });
    },
    onError: () => toast({ title: "삭제 실패", description: "결재 라인 삭제 중 오류가 발생했습니다.", variant: "destructive" }),
  });

  /* ── helpers ── */
  const resetForm = () => {
    setFormData({
      department: isDepartmentUser && userDepartment ? userDepartment : "",
      step1ApproverId: null, step2ApproverId: null, step3ApproverId: null,
    });
    setEditingLine(null);
  };

  const openCreate = () => { resetForm(); setIsDialogOpen(true); };
  const openEdit   = (line: ApprovalLine) => {
    setEditingLine(line);
    setFormData({
      department:      line.department,
      step1ApproverId: line.step1ApproverId,
      step2ApproverId: line.step2ApproverId,
      step3ApproverId: line.step3ApproverId,
    });
    setIsDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!formData.department) {
      toast({ title: "입력 오류", description: "부서를 선택해주세요.", variant: "destructive" }); return;
    }
    editingLine ? updateMutation.mutate() : createMutation.mutate();
  };

  const getApproverName = (id: string | null) => {
    if (!id) return "-";
    return users.find(u => u.id === id)?.username ?? "-";
  };

  const availableDepartments = isDepartmentUser && userDepartment
    ? [userDepartment]
    : DEPARTMENTS.filter(d => !approvalLines.some(l => l.department === d) || d === editingLine?.department);

  const totalPages  = Math.max(1, Math.ceil(approvalLines.length / pageSize));
  const pageItems   = approvalLines.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageButtons = getPagination(currentPage, totalPages);

  useEffect(() => { if (currentPage > totalPages) setCurrentPage(1); }, [approvalLines.length, pageSize, totalPages]);

  /* ════ RENDER ════ */
  return (
    <div style={{ fontFamily: FF }}>

      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4, fontFamily: FF }}>
            부서별 결재 라인 관리
          </div>
          <span style={{ fontSize: 13, color: "#6B7280", fontFamily: FF }}>
            각 부서별 3단계 결재 라인을 설정합니다. 1차, 2차, 3차 승인자를 지정할 수 있습니다.
          </span>
        </div>
        <button
          type="button"
          onClick={openCreate}
          data-testid="button-add-approval-line"
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            height: 40, padding: "0 18px", flexShrink: 0,
            backgroundColor: "#16654E", color: "#fff",
            border: "none", borderRadius: 6,
            fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
        >
          <Plus size={15} />
          결재라인 추가
        </button>
      </div>

      {/* ── 테이블 카드 ── */}
      <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px" }}>

        {/* 총 건수 + 페이지당 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 12, borderBottom: "1px solid #F3F4F6" }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{approvalLines.length}</strong>건
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
            <select
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
              style={{ height: 32, padding: "0 8px", fontSize: 14, color: "#374151", border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", backgroundColor: "#fff", cursor: "pointer", fontFamily: FF }}
            >
              <option value={20}>20개</option>
              <option value={50}>50개</option>
              <option value={100}>100개</option>
            </select>
          </div>
        </div>

        {/* ── 테이블 ── */}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "20%" }} />
              <col style={{ width: "22%" }} />
              <col style={{ width: "22%" }} />
              <col style={{ width: "22%" }} />
              <col style={{ width: "14%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                {["부서", "1차 승인자", "2차 승인자", "3차 승인자"].map(h => (
                  <th key={h} style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center", whiteSpace: "nowrap" }}>
                    {h}
                  </th>
                ))}
                <th style={{ padding: "12px 10px" }} />
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr>
                  <td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                    로딩 중…
                  </td>
                </tr>
              )}
              {!isLoading && approvalLines.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                    등록된 결재 라인이 없습니다.
                  </td>
                </tr>
              )}
              {!isLoading && pageItems.map(line => (
                <tr
                  key={line.id}
                  data-testid={`approval-line-${line.id}`}
                  style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                >
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#111827", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                    {line.department}
                  </td>
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151" }} data-testid={`step1-${line.id}`}>
                    {getApproverName(line.step1ApproverId)}
                  </td>
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151" }} data-testid={`step2-${line.id}`}>
                    {getApproverName(line.step2ApproverId)}
                  </td>
                  <td style={{ padding: "13px 10px", textAlign: "center", fontSize: 14, color: "#374151" }} data-testid={`step3-${line.id}`}>
                    {getApproverName(line.step3ApproverId)}
                  </td>
                  <td style={{ padding: "13px 8px", textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => openEdit(line)}
                        data-testid={`button-edit-${line.id}`}
                        style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: "#6B7280", display: "flex", alignItems: "center" }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#16654E")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => { if (confirm("이 결재 라인을 삭제하시겠습니까?")) deleteMutation.mutate(line.id); }}
                        data-testid={`button-delete-${line.id}`}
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

        {/* 페이지네이션 */}
        {totalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 4, paddingTop: 16, borderTop: "1px solid #F3F4F6" }}>
            <button style={pageBtn(false, currentPage === 1)} disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))}>‹</button>
            {pageButtons.map((p, i) => (
              p === "..." ? (
                <span key={`e${i}`} style={{ padding: "0 6px", fontSize: 14, color: "#6B7280" }}>…</span>
              ) : (
                <button key={p} style={pageBtn(currentPage === p)} onClick={() => setCurrentPage(p as number)}>{p}</button>
              )
            ))}
            <button style={pageBtn(false, currentPage === totalPages)} disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}>›</button>
          </div>
        )}
      </div>

      {/* ════ 추가/수정 다이얼로그 ════ */}
      <Dialog open={isDialogOpen} onOpenChange={open => { if (!open) { resetForm(); setIsDialogOpen(false); } }}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }} data-testid="dialog-approval-line">
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>
              {editingLine ? "결재 라인 수정" : "결재 라인 추가"}
            </DialogTitle>
          </DialogHeader>

          <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            {/* 부서 */}
            <div>
              <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>부서 *</Label>
              <DeptCombobox
                value={formData.department}
                onChange={v => setFormData({ ...formData, department: v })}
                departments={availableDepartments}
                disabled={!!editingLine || isDepartmentUser}
                testId="select-department"
              />
              {isDepartmentUser && (
                <p style={{ fontSize: 12, color: "#6B7280", marginTop: 4, fontFamily: FF }}>
                  부서 담당자는 자신의 부서만 관리할 수 있습니다.
                </p>
              )}
            </div>

            {/* 1차 승인자 */}
            <div>
              <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>1차 승인자</Label>
              <Select value={formData.step1ApproverId || "none"} onValueChange={v => setFormData({ ...formData, step1ApproverId: v === "none" ? null : v })}>
                <SelectTrigger style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }} data-testid="select-step1">
                  <SelectValue placeholder="승인자 선택 (선택사항)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">없음</SelectItem>
                  {approverUsers.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.username} - {u.department || "부서 미지정"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 2차 승인자 */}
            <div>
              <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>2차 승인자</Label>
              <Select value={formData.step2ApproverId || "none"} onValueChange={v => setFormData({ ...formData, step2ApproverId: v === "none" ? null : v })}>
                <SelectTrigger style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }} data-testid="select-step2">
                  <SelectValue placeholder="승인자 선택 (선택사항)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">없음</SelectItem>
                  {approverUsers.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.username} - {u.department || "부서 미지정"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 3차 승인자 */}
            <div>
              <Label style={{ fontFamily: FF, fontSize: 14, marginBottom: 4, display: "block" }}>3차 승인자</Label>
              <Select value={formData.step3ApproverId || "none"} onValueChange={v => setFormData({ ...formData, step3ApproverId: v === "none" ? null : v })}>
                <SelectTrigger style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }} data-testid="select-step3">
                  <SelectValue placeholder="승인자 선택 (선택사항)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">없음</SelectItem>
                  {approverUsers.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.username} - {u.department || "부서 미지정"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {approverUsers.length === 0 && (
              <p style={{ fontSize: 13, color: "#92400E", backgroundColor: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 6, padding: "10px 14px", fontFamily: FF }}>
                ⚠️ 등록된 결재 승인자가 없습니다. 사용자 관리에서 "결재" 권한을 가진 사용자를 먼저 추가하세요.
              </p>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <Button
                variant="outline"
                onClick={() => { resetForm(); setIsDialogOpen(false); }}
                data-testid="button-cancel"
                style={{ fontFamily: FF, fontSize: 14 }}
              >
                취소
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending || !formData.department}
                data-testid="button-submit"
                style={{ backgroundColor: "#16654E", color: "#fff", fontFamily: FF, fontSize: 14, border: "none" }}
              >
                {editingLine ? "수정" : "추가"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
