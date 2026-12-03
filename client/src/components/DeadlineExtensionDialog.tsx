import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Calendar, Clock, AlertCircle, CheckCircle, XCircle, History } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { format, addDays, differenceInDays } from "date-fns";
import { ko } from "date-fns/locale";

interface Petition {
  id: string;
  petitionNumber: string;
  title: string;
  department: string;
  status: string;
  dueDate: string | Date | null;
  deadlineExtensionStatus: string | null;
  createdAt: string | Date;
}

interface DeadlineExtension {
  id: string;
  petitionId: string;
  department: string;
  requestedBy: string;
  originalDeadline: string;
  requestedDeadline: string;
  approvedDeadline: string | null;
  reason: string;
  status: string;
  approvedBy: string | null;
  approvalComment: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DeadlineExtensionDialogProps {
  petition: Petition;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

export function DeadlineExtensionDialog({ 
  petition, 
  open, 
  onOpenChange,
  onSuccess 
}: DeadlineExtensionDialogProps) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [requestedDays, setRequestedDays] = useState(7);

  const originalDeadline = petition.dueDate 
    ? new Date(petition.dueDate)
    : addDays(new Date(petition.createdAt), 7);

  const requestedDeadline = addDays(originalDeadline, requestedDays);

  const { data: extensionHistory = [] } = useQuery<DeadlineExtension[]>({
    queryKey: ["/api/petitions", petition.id, "deadline-extensions"],
    enabled: open,
  });

  const requestExtensionMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("POST", "/api/deadline-extensions", {
        petitionId: petition.id,
        requestedDeadline: requestedDeadline.toISOString(),
        reason,
      });
    },
    onSuccess: () => {
      toast({
        title: "요청 완료",
        description: "처리기한 연장 요청이 제출되었습니다. 관리자 승인을 기다려주세요.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/deadline-extensions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", petition.id, "deadline-extensions"] });
      setReason("");
      setRequestedDays(7);
      onOpenChange(false);
      onSuccess?.();
    },
    onError: () => {
      toast({
        title: "요청 실패",
        description: "처리기한 연장 요청에 실패했습니다. 다시 시도해주세요.",
        variant: "destructive",
      });
    },
  });

  const handleSubmit = () => {
    if (!reason.trim()) {
      toast({
        title: "사유 입력 필요",
        description: "연장 사유를 입력해주세요.",
        variant: "destructive",
      });
      return;
    }

    if (requestedDays < 1) {
      toast({
        title: "연장 일수 오류",
        description: "최소 1일 이상 연장해야 합니다.",
        variant: "destructive",
      });
      return;
    }

    requestExtensionMutation.mutate();
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending":
        return <Badge variant="secondary" className="flex items-center gap-1"><Clock className="h-3 w-3" /> 대기중</Badge>;
      case "approved":
        return <Badge className="bg-green-500 flex items-center gap-1"><CheckCircle className="h-3 w-3" /> 승인됨</Badge>;
      case "rejected":
        return <Badge variant="destructive" className="flex items-center gap-1"><XCircle className="h-3 w-3" /> 반려됨</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const hasPendingRequest = petition.deadlineExtensionStatus === "requested";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" style={{ borderRadius: 12, padding: "2rem" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}>
            <Calendar className="h-5 w-5" />
            처리기한 연장 요청
          </DialogTitle>
        </DialogHeader>
        <p style={{ fontSize: 13, color: "#6B7280", marginTop: -4, marginBottom: 4 }}>민원 번호: {petition.petitionNumber}</p>

        <div className="space-y-4 py-4">
          {hasPendingRequest && (
            <div className="flex items-center gap-2 p-3 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg">
              <AlertCircle className="h-5 w-5 text-yellow-600" />
              <span className="text-sm text-yellow-700 dark:text-yellow-400">
                이미 처리기한 연장 요청이 대기 중입니다.
              </span>
            </div>
          )}

          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-muted-foreground text-sm">현재 처리기한</Label>
                <p className="font-medium">
                  {format(originalDeadline, "yyyy년 M월 d일", { locale: ko })}
                </p>
              </div>
              <div>
                <Label className="text-muted-foreground text-sm">요청 처리기한</Label>
                <p className="font-medium text-primary">
                  {format(requestedDeadline, "yyyy년 M월 d일", { locale: ko })}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="extension-days">연장 일수</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="extension-days"
                  type="number"
                  min="1"
                  max="30"
                  value={requestedDays}
                  onChange={(e) => setRequestedDays(parseInt(e.target.value) || 1)}
                  className="w-24"
                  disabled={hasPendingRequest}
                  data-testid="input-extension-days"
                />
                <span className="text-sm text-muted-foreground">일</span>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="extension-reason">연장 사유 *</Label>
              <Textarea
                id="extension-reason"
                placeholder="처리기한 연장이 필요한 사유를 상세히 입력해주세요."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={4}
                disabled={hasPendingRequest}
                data-testid="input-extension-reason"
              />
            </div>
          </div>

          {extensionHistory.length > 0 && (
            <div className="space-y-2 pt-4 border-t">
              <Label className="flex items-center gap-2">
                <History className="h-4 w-4" />
                연장 요청 이력
              </Label>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {extensionHistory.map((ext) => (
                  <div 
                    key={ext.id} 
                    className="p-3 bg-muted/50 rounded-lg text-sm"
                    data-testid={`extension-history-${ext.id}`}
                  >
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-muted-foreground">
                        {format(new Date(ext.createdAt), "yyyy.MM.dd HH:mm")}
                      </span>
                      {getStatusBadge(ext.status)}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {format(new Date(ext.originalDeadline), "M/d")} → {format(new Date(ext.requestedDeadline), "M/d")}
                      {ext.approvedDeadline && ` (승인: ${format(new Date(ext.approvedDeadline), "M/d")})`}
                    </p>
                    <p className="mt-1 line-clamp-2">{ext.reason}</p>
                    {ext.approvalComment && (
                      <p className="mt-1 text-xs text-muted-foreground italic">
                        관리자: {ext.approvalComment}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            data-testid="btn-cancel-extension"
          >
            취소
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={hasPendingRequest || requestExtensionMutation.isPending}
            data-testid="btn-submit-extension"
          >
            {requestExtensionMutation.isPending ? "요청 중..." : "연장 요청"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface AdminDeadlineApprovalDialogProps {
  extension: DeadlineExtension;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

export function AdminDeadlineApprovalDialog({
  extension,
  open,
  onOpenChange,
  onSuccess,
}: AdminDeadlineApprovalDialogProps) {
  const { toast } = useToast();
  const [comment, setComment] = useState("");
  const [approvedDays, setApprovedDays] = useState(
    differenceInDays(new Date(extension.requestedDeadline), new Date(extension.originalDeadline))
  );

  const approvedDeadline = addDays(new Date(extension.originalDeadline), approvedDays);

  const approveMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("POST", `/api/deadline-extensions/${extension.id}/approve`, {
        approvedDeadline: approvedDeadline.toISOString(),
        comment,
      });
    },
    onSuccess: () => {
      toast({
        title: "승인 완료",
        description: "처리기한 연장이 승인되었습니다.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/deadline-extensions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      onOpenChange(false);
      onSuccess?.();
    },
    onError: () => {
      toast({
        title: "승인 실패",
        description: "처리에 실패했습니다. 다시 시도해주세요.",
        variant: "destructive",
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("POST", `/api/deadline-extensions/${extension.id}/reject`, { comment });
    },
    onSuccess: () => {
      toast({
        title: "반려 완료",
        description: "처리기한 연장이 반려되었습니다.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/deadline-extensions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      onOpenChange(false);
      onSuccess?.();
    },
    onError: () => {
      toast({
        title: "반려 실패",
        description: "처리에 실패했습니다. 다시 시도해주세요.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" style={{ borderRadius: 12, padding: "2rem" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}>
            <Calendar className="h-5 w-5" />
            처리기한 연장 승인/반려
          </DialogTitle>
        </DialogHeader>
        <p style={{ fontSize: 13, color: "#6B7280", marginTop: -4, marginBottom: 4 }}>부서: {extension.department}</p>

        <div className="space-y-4 py-4">
          <div className="p-4 bg-muted/50 rounded-lg space-y-2">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-muted-foreground text-sm">기존 처리기한</Label>
                <p className="font-medium">
                  {format(new Date(extension.originalDeadline), "yyyy년 M월 d일", { locale: ko })}
                </p>
              </div>
              <div>
                <Label className="text-muted-foreground text-sm">요청 처리기한</Label>
                <p className="font-medium text-primary">
                  {format(new Date(extension.requestedDeadline), "yyyy년 M월 d일", { locale: ko })}
                </p>
              </div>
            </div>
            <div>
              <Label className="text-muted-foreground text-sm">연장 사유</Label>
              <p className="mt-1">{extension.reason}</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="approved-days">승인 연장 일수</Label>
            <div className="flex items-center gap-2">
              <Input
                id="approved-days"
                type="number"
                min="1"
                max="30"
                value={approvedDays}
                onChange={(e) => setApprovedDays(parseInt(e.target.value) || 1)}
                className="w-24"
                data-testid="input-approved-days"
              />
              <span className="text-sm text-muted-foreground">일</span>
              <span className="text-sm text-muted-foreground ml-2">
                → {format(approvedDeadline, "yyyy년 M월 d일", { locale: ko })}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="approval-comment">코멘트</Label>
            <Textarea
              id="approval-comment"
              placeholder="승인/반려 사유를 입력해주세요 (선택사항)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              data-testid="input-approval-comment"
            />
          </div>
        </div>

        <DialogFooter className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            data-testid="btn-cancel-approval"
          >
            취소
          </Button>
          <Button
            variant="destructive"
            onClick={() => rejectMutation.mutate()}
            disabled={rejectMutation.isPending || approveMutation.isPending}
            data-testid="btn-reject-extension"
          >
            {rejectMutation.isPending ? "처리 중..." : "반려"}
          </Button>
          <Button
            onClick={() => approveMutation.mutate()}
            disabled={approveMutation.isPending || rejectMutation.isPending}
            data-testid="btn-approve-extension"
          >
            {approveMutation.isPending ? "처리 중..." : "승인"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
