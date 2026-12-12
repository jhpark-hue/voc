import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Plus, Trash2, RefreshCw, Phone, CheckCircle2, XCircle } from "lucide-react";
import type { CallCenterIntegration } from "@shared/schema";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const inputStyle: React.CSSProperties = {
  height: 40, width: "100%", padding: "0 14px",
  border: "1px solid #D1D5DB", borderRadius: 6,
  fontSize: 14, color: "#374151", fontFamily: FF, outline: "none",
  boxSizing: "border-box",
};

export default function CallCenterManagement() {
  const { toast } = useToast();
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  const { data: integrations = [], isLoading } = useQuery<CallCenterIntegration[]>({
    queryKey: ["/api/call-center/integrations"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiRequest("POST", "/api/call-center/integrations", data);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/call-center/integrations"] });
      setIsAddDialogOpen(false);
      toast({ title: "연동 추가 완료", description: "콜센터 연동이 성공적으로 추가되었습니다." });
    },
    onError: () => {
      toast({ title: "연동 추가 실패", description: "콜센터 연동 추가에 실패했습니다.", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/call-center/integrations/${id}`, {});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/call-center/integrations"] });
      toast({ title: "연동 삭제 완료", description: "콜센터 연동이 삭제되었습니다." });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/call-center/integrations/${id}/sync`, {});
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/call-center/integrations"] });
      toast({ title: "동기화 시작", description: "콜센터 데이터 동기화가 시작되었습니다." });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: string }) => {
      const res = await apiRequest("PATCH", `/api/call-center/integrations/${id}`, { isActive });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/call-center/integrations"] });
    },
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    createMutation.mutate({
      providerName: fd.get("providerName"),
      apiEndpoint: fd.get("apiEndpoint"),
      apiKey: fd.get("apiKey"),
      apiSecret: fd.get("apiSecret") || null,
      syncInterval: fd.get("syncInterval") || "5",
    });
  };

  const statusBadge = (status: string | null) => {
    if (status === "success")
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 10px", border: "1px solid #BBF7D0", borderRadius: 99, fontSize: 12, color: "#16A34A", backgroundColor: "#F0FDF4", fontWeight: 500 }}>
          <CheckCircle2 style={{ width: 11, height: 11 }} />성공
        </span>
      );
    if (status === "failed")
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 10px", border: "1px solid #FECACA", borderRadius: 99, fontSize: 12, color: "#DC2626", backgroundColor: "#FEF2F2", fontWeight: 500 }}>
          <XCircle style={{ width: 11, height: 11 }} />실패
        </span>
      );
    return (
      <span style={{ display: "inline-block", padding: "2px 10px", border: "1px solid #D1D5DB", borderRadius: 99, fontSize: 12, color: "#6B7280", fontWeight: 500 }}>대기중</span>
    );
  };

  return (
    <div style={{ fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>콜센터 연동</div>
        <button
          onClick={() => setIsAddDialogOpen(true)}
          data-testid="button-add-integration"
          style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#16654E", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF, display: "flex", alignItems: "center", gap: 6 }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.background = "#1A56D3")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = "#16654E")}
        >
          <Plus style={{ width: 15, height: 15 }} />
          연동 추가
        </button>
      </div>

      {/* 테이블 카드 */}
      <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
        <div style={{ paddingBottom: 12 }}>
          <span style={{ fontSize: 14, color: "#374151" }}>
            전체 <strong style={{ fontWeight: 700 }}>{integrations.length}</strong>건
          </span>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "16%" }} />
              <col style={{ width: "22%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "18%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "12%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>시스템 이름</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>API 엔드포인트</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>동기화 간격</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>상태</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>마지막 동기화</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>활성화</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>작업</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={7} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>로딩 중…</td></tr>
              )}
              {!isLoading && integrations.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ padding: "60px 0", textAlign: "center" }} data-testid="card-empty-state">
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                      <Phone style={{ width: 40, height: 40, color: "#D1D5DB" }} />
                      <div style={{ fontSize: 15, fontWeight: 600, color: "#374151" }}>연동된 콜센터가 없습니다</div>
                      <div style={{ fontSize: 13, color: "#9CA3AF" }}>콜센터 시스템을 연동하여 통화 기록을 자동으로 가져올 수 있습니다.</div>
                    </div>
                  </td>
                </tr>
              )}
              {!isLoading && integrations.map(integration => (
                <tr
                  key={integration.id}
                  data-testid={`row-integration-${integration.id}`}
                  style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                >
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#111827", fontWeight: 600, textAlign: "center" }} data-testid={`text-name-${integration.id}`}>
                    {integration.providerName}
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#6B7280", textAlign: "center", wordBreak: "break-all" }} data-testid={`text-endpoint-${integration.id}`}>
                    {integration.apiEndpoint}
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#374151", textAlign: "center" }} data-testid={`text-interval-${integration.id}`}>
                    {integration.syncInterval}분
                  </td>
                  <td style={{ padding: "12px 12px", textAlign: "center" }}>
                    <span data-testid={`badge-status-${integration.id}`}>
                      {statusBadge(integration.lastSyncStatus)}
                    </span>
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#6B7280", textAlign: "center" }} data-testid={`text-last-sync-${integration.id}`}>
                    {integration.lastSyncAt ? new Date(integration.lastSyncAt).toLocaleString("ko-KR") : "없음"}
                  </td>
                  <td style={{ padding: "12px 12px", textAlign: "center" }}>
                    <Switch
                      checked={integration.isActive === "true"}
                      onCheckedChange={checked => toggleActiveMutation.mutate({ id: integration.id, isActive: checked ? "true" : "false" })}
                      data-testid={`switch-active-${integration.id}`}
                    />
                  </td>
                  <td style={{ padding: "12px 12px", textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                      <button
                        onClick={() => syncMutation.mutate(integration.id)}
                        disabled={integration.isActive !== "true"}
                        data-testid={`button-sync-${integration.id}`}
                        title="동기화"
                        style={{ height: 32, width: 32, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: integration.isActive !== "true" ? "not-allowed" : "pointer", opacity: integration.isActive !== "true" ? 0.4 : 1, color: "#374151" }}
                        onMouseEnter={e => { if (integration.isActive === "true") (e.currentTarget as HTMLElement).style.background = "#F3F4F6"; }}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = "#fff")}
                      >
                        <RefreshCw style={{ width: 14, height: 14 }} />
                      </button>
                      <button
                        onClick={() => deleteMutation.mutate(integration.id)}
                        data-testid={`button-delete-${integration.id}`}
                        title="삭제"
                        style={{ height: 32, width: 32, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid #D1D5DB", borderRadius: 6, background: "#fff", cursor: "pointer", color: "#6B7280" }}
                        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "#FEF2F2"; (e.currentTarget as HTMLElement).style.borderColor = "#FECACA"; (e.currentTarget as HTMLElement).style.color = "#DC2626"; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = "#fff"; (e.currentTarget as HTMLElement).style.borderColor = "#D1D5DB"; (e.currentTarget as HTMLElement).style.color = "#6B7280"; }}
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
      </div>

      {/* 연동 추가 다이얼로그 */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent data-testid="dialog-add-integration" style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>콜센터 연동 추가</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            {[
              { id: "providerName", label: "시스템 이름", type: "text", placeholder: "예: Avaya, Genesys, Custom", required: true },
              { id: "apiEndpoint", label: "API 엔드포인트", type: "url", placeholder: "https://api.example.com", required: true },
              { id: "apiKey", label: "API 키", type: "password", placeholder: "API 인증 키", required: true },
              { id: "apiSecret", label: "API 시크릿 (선택사항)", type: "password", placeholder: "API 시크릿", required: false },
            ].map(f => (
              <div key={f.id} style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label htmlFor={f.id} style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>{f.label}</label>
                <input
                  id={f.id}
                  name={f.id}
                  type={f.type}
                  placeholder={f.placeholder}
                  required={f.required}
                  data-testid={`input-${f.id.replace(/([A-Z])/g, "-$1").toLowerCase()}`}
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                  onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
                />
              </div>
            ))}
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <label htmlFor="syncInterval" style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>동기화 간격 (분)</label>
              <input
                id="syncInterval"
                name="syncInterval"
                type="number"
                min="1"
                defaultValue="5"
                data-testid="input-sync-interval"
                style={{ ...inputStyle, width: 120 }}
                onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => setIsAddDialogOpen(false)}
                data-testid="button-cancel"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", fontFamily: FF }}
              >
                취소
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                data-testid="button-submit"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: createMutation.isPending ? "#93C5FD" : "#16654E", border: "none", borderRadius: 6, cursor: createMutation.isPending ? "not-allowed" : "pointer", fontFamily: FF }}
              >
                {createMutation.isPending ? "추가 중..." : "추가"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
