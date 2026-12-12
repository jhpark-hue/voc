import { useState, useEffect, useRef } from "react";
import DepartmentMultiSelect from "@/components/DepartmentMultiSelect";
import DeptCombobox from "@/components/DeptCombobox";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { UserPlus, CheckCircle, XCircle, Trash2 } from "lucide-react";
import type { User } from "@shared/schema";
import { DEPARTMENTS } from "@shared/constants";
import { useAuth } from "@/contexts/AuthContext";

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

const ROLE_LABELS: Record<string, string> = {
  admin: "관리자",
  department: "부서 사용자",
  approver: "결재 승인자",
};


export default function UserManagement() {
  const { toast } = useToast();
  const { user: currentUser } = useAuth();

  const [searchInput, setSearchInput]   = useState("");
  const [searchQuery, setSearchQuery]   = useState("");
  const [selectedDepts, setSelectedDepts] = useState<Set<string>>(new Set());
  const [roleFilter,  setRoleFilter]    = useState("all");
  const [roleDropOpen, setRoleDropOpen] = useState(false);
  const roleDropRef = useRef<HTMLDivElement>(null);
  const [pageSize,    setPageSize]      = useState(20);
  const [currentPage, setCurrentPage]  = useState(1);

  const [showAddForm, setShowAddForm] = useState(false);
  const [formData, setFormData] = useState({
    username: "",
    password: "",
    role: "department" as "admin" | "department" | "approver",
    department: "",
  });
  const [usernameCheckResult, setUsernameCheckResult] = useState<"available" | "taken" | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editFormData, setEditFormData] = useState({
    password: "",
    role: "department" as "admin" | "department" | "approver",
    department: "",
  });

  const { data: users, isLoading } = useQuery<User[]>({
    queryKey: ["/api/users"],
    enabled: !!currentUser,
  });

  const checkUsernameMutation = useMutation({
    mutationFn: async (username: string) => {
      const res = await apiRequest("POST", "/api/users/check-username", { username });
      return await res.json();
    },
    onSuccess: (data) => setUsernameCheckResult(data.available ? "available" : "taken"),
  });

  const createUserMutation = useMutation({
    mutationFn: async (userData: typeof formData) => {
      const res = await apiRequest("POST", "/api/users", userData);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "사용자 추가 완료", description: "새 사용자가 성공적으로 추가되었습니다." });
      setShowAddForm(false);
      setFormData({ username: "", password: "", role: "department", department: "" });
      setUsernameCheckResult(null);
    },
    onError: () => toast({ title: "사용자 추가 실패", variant: "destructive" }),
  });

  const updateUserMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: typeof editFormData }) => {
      const res = await apiRequest("PATCH", `/api/users/${id}`, data);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "사용자 수정 완료" });
      setEditingUser(null);
      setEditFormData({ password: "", role: "department", department: "" });
    },
    onError: () => toast({ title: "사용자 수정 실패", variant: "destructive" }),
  });

  const toggleUserActiveMutation = useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("PATCH", `/api/users/${userId}/toggle-active`, {});
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "상태 변경 완료", description: data.message || "사용자 상태가 변경되었습니다." });
    },
    onError: () => toast({ title: "상태 변경 실패", variant: "destructive" }),
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("DELETE", `/api/users/${userId}`, {});
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "사용자 삭제 완료" });
    },
    onError: () => toast({ title: "사용자 삭제 실패", variant: "destructive" }),
  });

  const handleUsernameChange = (value: string) => {
    setFormData({ ...formData, username: value });
    setUsernameCheckResult(null);
    if (value.length >= 3) checkUsernameMutation.mutate(value);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (usernameCheckResult !== "available") {
      toast({ title: "아이디 확인 필요", description: "사용 가능한 아이디를 입력해주세요.", variant: "destructive" });
      return;
    }
    if ((formData.role === "department" || formData.role === "approver") && !formData.department) {
      toast({ title: "부서 선택 필요", description: "부서를 선택해주세요.", variant: "destructive" });
      return;
    }
    createUserMutation.mutate(formData);
  };

  const handleEditUser = (user: User) => {
    setEditingUser(user);
    setEditFormData({ password: "", role: user.role as "admin" | "department" | "approver", department: user.department || "" });
  };

  const handleUpdateUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    if ((editFormData.role === "department" || editFormData.role === "approver") && !editFormData.department) {
      toast({ title: "부서 선택 필요", description: "부서를 선택해주세요.", variant: "destructive" });
      return;
    }
    const updateData: any = { role: editFormData.role, department: editFormData.department || null };
    if (editFormData.password) updateData.password = editFormData.password;
    updateUserMutation.mutate({ id: editingUser.id, data: updateData });
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchQuery(searchInput);
  };

  const filtered = (users ?? []).filter(u => {
    const matchQ = !searchQuery || u.username.toLowerCase().includes(searchQuery.toLowerCase());
    const matchD = selectedDepts.size === 0 || selectedDepts.has(u.department ?? "");
    const matchR = roleFilter === "all" || u.role === roleFilter;
    return matchQ && matchD && matchR;
  });

  const totalPages  = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageItems   = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageButtons = getPagination(currentPage, totalPages);

  useEffect(() => { if (currentPage > totalPages) setCurrentPage(1); }, [filtered.length, pageSize, totalPages]);

  useEffect(() => {
    if (!roleDropOpen) return;
    const h = (e: MouseEvent) => {
      if (roleDropRef.current && !roleDropRef.current.contains(e.target as Node)) setRoleDropOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [roleDropOpen]);

  const closeAddForm = () => {
    setShowAddForm(false);
    setFormData({ username: "", password: "", role: "department", department: "" });
    setUsernameCheckResult(null);
  };

  return (
    <div style={{ fontFamily: FF }}>
      {/* ── 헤더 ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>사용자 관리</div>
        <button
          onClick={() => setShowAddForm(true)}
          data-testid="button-add-user"
          style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#16654E", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF, display: "flex", alignItems: "center", gap: 6 }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.background = "#1A56D3")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = "#16654E")}
        >
          <UserPlus style={{ width: 15, height: 15 }} />
          사용자 추가
        </button>
      </div>

      {/* ── 검색 카드 ── */}
      <form onSubmit={handleSearch}>
        <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 24px", marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="아이디로 검색하세요."
              style={{ width: 360, flexShrink: 0, height: 40, padding: "0 14px", boxSizing: "border-box", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none" }}
              onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
              onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
            />
            <DepartmentMultiSelect selectedDepartments={selectedDepts} onChange={next => setSelectedDepts(next)} />
            <div ref={roleDropRef} style={{ position: "relative", width: 130, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setRoleDropOpen(o => !o)}
                style={{
                  width: "100%", height: 40, padding: "0 12px",
                  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6,
                  border: "1px solid #D1D5DB", borderRadius: 6,
                  backgroundColor: "#fff", cursor: "pointer",
                  fontSize: 14, fontWeight: 400, color: "#374151", fontFamily: FF, outline: "none",
                }}
              >
                <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {roleFilter === "all" ? "전체 권한" : ROLE_LABELS[roleFilter] ?? roleFilter}
                </span>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, transform: roleDropOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
                  <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {roleDropOpen && (
                <div style={{
                  position: "absolute", top: "calc(100% + 4px)", left: 0, minWidth: "100%",
                  backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 6,
                  boxShadow: "0 4px 16px rgba(0,0,0,0.1)", zIndex: 500,
                  maxHeight: 260, overflowY: "auto",
                }}>
                  {[
                    { value: "all", label: "전체 권한" },
                    { value: "admin", label: "관리자" },
                    { value: "department", label: "부서 사용자" },
                    { value: "approver", label: "결재 승인자" },
                  ].map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => { setRoleFilter(opt.value); setRoleDropOpen(false); setCurrentPage(1); }}
                      style={{
                        display: "block", width: "100%", textAlign: "left", padding: "9px 14px",
                        fontSize: 14, fontFamily: FF, border: "none", cursor: "pointer",
                        color: roleFilter === opt.value ? "#16654E" : "#374151",
                        fontWeight: roleFilter === opt.value ? 600 : 400,
                        backgroundColor: roleFilter === opt.value ? "#EFF6FF" : "transparent",
                      }}
                      onMouseEnter={e => { if (roleFilter !== opt.value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.backgroundColor = roleFilter === opt.value ? "#EFF6FF" : "transparent"; }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="submit"
              style={{ height: 40, padding: "0 24px", flexShrink: 0, backgroundColor: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
            >
              검색
            </button>
          </div>
        </div>
      </form>

      {/* ── 테이블 카드 ── */}
      <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 12, borderBottom: "1px solid #F3F4F6" }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{filtered.length}</strong>건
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

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "22%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "28%" }} />
              <col style={{ width: "24%" }} />
              <col style={{ width: "6%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                <th style={{ padding: "12px 16px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>아이디</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>권한</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>부서</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>계정 활성화</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>로딩 중…</td></tr>
              )}
              {!isLoading && filtered.length === 0 && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                  {searchQuery || selectedDepts.size > 0 || roleFilter !== "all" ? "검색 결과가 없습니다." : "등록된 사용자가 없습니다."}
                </td></tr>
              )}
              {!isLoading && pageItems.map(user => {
                const isOn = user.isActive === "true";
                return (
                  <tr
                    key={user.id}
                    data-testid={`row-user-${user.id}`}
                    style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                  >
                    {/* 아이디 */}
                    <td style={{ padding: "14px 16px", fontSize: 14, color: "#374151", textAlign: "center" }}>
                      <button
                        onClick={() => handleEditUser(user)}
                        data-testid={`button-edit-${user.id}`}
                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#16654E", fontFamily: FF, padding: 0 }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.textDecoration = "underline")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.textDecoration = "none")}
                      >
                        {user.username}
                      </button>
                    </td>

                    {/* 권한 */}
                    <td style={{ padding: "14px 12px", fontSize: 14, textAlign: "center" }}>
                      <span style={{
                        display: "inline-flex", alignItems: "center", padding: "3px 10px",
                        borderRadius: 20, fontSize: 13, fontWeight: 400,
                        backgroundColor: "#fff",
                        color: "#374151",
                        border: "1px solid #D1D5DB",
                      }}>
                        {ROLE_LABELS[user.role] ?? user.role}
                      </span>
                    </td>

                    {/* 부서 */}
                    <td style={{ padding: "14px 12px", fontSize: 14, color: "#374151", textAlign: "center" }}>
                      {user.department || <span style={{ color: "#9CA3AF" }}>-</span>}
                    </td>

                    {/* 계정 활성화 — 스위치 + ON/OFF 텍스트 */}
                    <td style={{ padding: "14px 12px", textAlign: "center" }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <Switch
                          checked={isOn}
                          onCheckedChange={() => toggleUserActiveMutation.mutate(user.id)}
                          disabled={toggleUserActiveMutation.isPending}
                          data-testid={`switch-active-${user.id}`}
                        />
                        <span style={{
                          fontSize: 13, fontWeight: 600, fontFamily: FF,
                          color: isOn ? "#16654E" : "#9CA3AF",
                        }}>
                          {isOn ? "ON" : "OFF"}
                        </span>
                      </div>
                    </td>

                    {/* 삭제 */}
                    <td style={{ padding: "14px 12px", textAlign: "center" }}>
                      <button
                        onClick={() => { if (confirm(`'${user.username}' 사용자를 삭제하시겠습니까?`)) deleteUserMutation.mutate(user.id); }}
                        disabled={deleteUserMutation.isPending}
                        data-testid={`button-delete-${user.id}`}
                        style={{ width: 28, height: 28, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", background: "none", cursor: "pointer", borderRadius: 4, color: "#9CA3AF", padding: 0 }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#DC2626")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#9CA3AF")}
                      >
                        <Trash2 style={{ width: 15, height: 15 }} />
                      </button>
                    </td>
                  </tr>
                );
              })}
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

      {/* ── 사용자 추가 다이얼로그 ── */}
      <Dialog open={showAddForm} onOpenChange={open => !open && closeAddForm()}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>새 사용자 추가</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>아이디 *</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  value={formData.username}
                  onChange={e => handleUsernameChange(e.target.value)}
                  placeholder="아이디를 입력하세요 (3자 이상)"
                  required
                  minLength={3}
                  data-testid="input-username"
                  style={{ flex: 1, height: 40, padding: "0 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none" }}
                  onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                  onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
                />
                {usernameCheckResult === "available" && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#16A34A", border: "1px solid #BBF7D0", borderRadius: 6, padding: "2px 8px", background: "#F0FDF4" }}>
                    <CheckCircle style={{ width: 12, height: 12 }} />사용 가능
                  </span>
                )}
                {usernameCheckResult === "taken" && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#DC2626", border: "1px solid #FECACA", borderRadius: 6, padding: "2px 8px", background: "#FEF2F2" }}>
                    <XCircle style={{ width: 12, height: 12 }} />이미 사용 중
                  </span>
                )}
              </div>
              {checkUsernameMutation.isPending && <span style={{ fontSize: 12, color: "#9CA3AF" }}>중복 확인 중...</span>}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>비밀번호 *</label>
              <input
                type="password"
                value={formData.password}
                onChange={e => setFormData({ ...formData, password: e.target.value })}
                placeholder="비밀번호를 입력하세요"
                required
                minLength={4}
                data-testid="input-password"
                style={{ height: 40, padding: "0 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none" }}
                onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>권한 *</label>
              <Select value={formData.role} onValueChange={(v: "admin" | "department" | "approver") => setFormData({ ...formData, role: v })}>
                <SelectTrigger data-testid="select-role" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
                  <SelectValue placeholder="권한을 선택하세요" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">관리자</SelectItem>
                  <SelectItem value="department">부서 사용자</SelectItem>
                  <SelectItem value="approver">결재 승인자</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(formData.role === "department" || formData.role === "approver") && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>부서 *</label>
                <DeptCombobox
                  value={formData.department}
                  onChange={v => setFormData({ ...formData, department: v })}
                  testId="select-department"
                />
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <button
                type="button"
                onClick={closeAddForm}
                data-testid="button-cancel"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}
              >
                취소
              </button>
              <button
                type="submit"
                disabled={createUserMutation.isPending || usernameCheckResult !== "available"}
                data-testid="button-submit-user"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: createUserMutation.isPending || usernameCheckResult !== "available" ? "#93C5FD" : "#16654E", border: "none", borderRadius: 6, cursor: createUserMutation.isPending || usernameCheckResult !== "available" ? "not-allowed" : "pointer", fontFamily: FF }}
              >
                {createUserMutation.isPending ? "추가 중..." : "사용자 추가"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── 수정 다이얼로그 ── */}
      <Dialog open={!!editingUser} onOpenChange={open => !open && setEditingUser(null)}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>사용자 정보 수정</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleUpdateUser} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", fontFamily: FF }}>비밀번호 (변경 시에만 입력)</label>
              <input
                type="password"
                value={editFormData.password}
                onChange={e => setEditFormData({ ...editFormData, password: e.target.value })}
                placeholder="새 비밀번호"
                data-testid="input-edit-password"
                style={{ height: 40, padding: "0 14px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, color: "#374151", fontFamily: FF, outline: "none" }}
                onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", fontFamily: FF }}>권한</label>
              <Select value={editFormData.role} onValueChange={(v: "admin" | "department" | "approver") => setEditFormData({ ...editFormData, role: v })}>
                <SelectTrigger data-testid="select-edit-role" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
                  <SelectValue placeholder="권한을 선택하세요" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">관리자</SelectItem>
                  <SelectItem value="department">부서 사용자</SelectItem>
                  <SelectItem value="approver">결재 승인자</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(editFormData.role === "department" || editFormData.role === "approver") && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 14, fontWeight: 600, color: "#374151", fontFamily: FF }}>부서</label>
                <DeptCombobox
                  value={editFormData.department}
                  onChange={v => setEditFormData({ ...editFormData, department: v })}
                  testId="select-edit-department"
                />
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                data-testid="button-cancel-edit"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}
              >
                취소
              </button>
              <button
                type="submit"
                disabled={updateUserMutation.isPending}
                data-testid="button-submit-edit"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: updateUserMutation.isPending ? "#93C5FD" : "#16654E", border: "none", borderRadius: 6, cursor: updateUserMutation.isPending ? "not-allowed" : "pointer", fontFamily: FF }}
              >
                {updateUserMutation.isPending ? "수정 중..." : "수정 완료"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
