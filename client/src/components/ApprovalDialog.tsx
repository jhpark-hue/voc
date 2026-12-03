import { useState, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { SignatureCanvas } from "./SignatureCanvas";
import {
  CheckCircle,
  XCircle,
  PenTool,
  Shield,
  Clock,
  FileCheck,
  AlertTriangle,
  Lock,
  Loader2,
} from "lucide-react";
import type { Petition, User, ApprovalHistory } from "@shared/schema";

interface ApprovalDialogProps {
  petition: Petition;
  currentUser: User;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApprovalComplete?: () => void;
}

interface ApprovalStatusData {
  currentStep: number;
  currentApproverId: string | null;
  status: string;
}

export function ApprovalDialog({
  petition,
  currentUser,
  open,
  onOpenChange,
  onApprovalComplete,
}: ApprovalDialogProps) {
  const { toast } = useToast();
  const [decision, setDecision] = useState<"approved" | "rejected">("approved");
  const [comment, setComment] = useState("");
  const [signatureData, setSignatureData] = useState<string | null>(null);
  const [signatureMode, setSignatureMode] = useState<"draw" | "saved">("saved");

  const { data: userSignature } = useQuery<{ signatureData: string | null }>({
    queryKey: ["/api/users", currentUser.id, "signature"],
    enabled: open && !!currentUser.id,
  });

  const { data: approvalHistory = [] } = useQuery<ApprovalHistory[]>({
    queryKey: ["/api/petitions", petition.id, "approval-history"],
    enabled: open,
  });

  const approvalStatus: ApprovalStatusData = (() => {
    try {
      if (!petition.approvalStatus) {
        return { currentStep: 1, currentApproverId: null, status: "pending" };
      }
      
      const statusStr = petition.approvalStatus;
      
      if (statusStr.startsWith("{")) {
        return JSON.parse(statusStr);
      }
      
      const stepMap: Record<string, number> = {
        "pending": 1,
        "step1": 2,
        "step2": 3,
        "step3": 3,
        "completed": 3,
        "rejected": 0,
      };
      
      return { 
        currentStep: stepMap[statusStr] || 1, 
        currentApproverId: null, 
        status: statusStr 
      };
    } catch {
      return { currentStep: 1, currentApproverId: null, status: "pending" };
    }
  })();

  const currentStep = approvalStatus.currentStep || 1;
  const totalSteps = 3;
  const isTerminalState = ["completed", "rejected"].includes(approvalStatus.status || "");
  const canApprove = (currentUser.role === "approver" || currentUser.role === "admin") && !isTerminalState;
  const isCurrentApprover = canApprove;

  useEffect(() => {
    if (userSignature?.signatureData && signatureMode === "saved") {
      setSignatureData(userSignature.signatureData);
    }
  }, [userSignature, signatureMode]);

  const approvalMutation = useMutation({
    mutationFn: async () => {
      if (!signatureData) {
        throw new Error("서명이 필요합니다.");
      }

      const approvalStep = `step${currentStep}`;
      const payload = {
        action: decision,
        approvalStep,
        comment: comment || "",
      };

      return await apiRequest("POST", `/api/petitions/${petition.id}/approve`, payload);
    },
    onSuccess: () => {
      toast({
        title: decision === "approved" ? "결재 승인" : "결재 반려",
        description: `${currentStep}단계 결재가 ${decision === "approved" ? "승인" : "반려"}되었습니다.`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", petition.id, "approval-history"] });
      onOpenChange(false);
      onApprovalComplete?.();
      setComment("");
      setSignatureData(null);
    },
    onError: (error: Error) => {
      toast({
        title: "오류",
        description: error.message || "결재 처리 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const handleSignatureSave = (data: string) => {
    setSignatureData(data);
  };

  const formatTimestamp = (timestamp: Date | string) => {
    return new Date(timestamp).toLocaleString("ko-KR", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" style={{ borderRadius: 12, padding: "2rem" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}>
            <FileCheck className="h-5 w-5 text-blue-600" />
            전자 결재
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">민원 정보</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">민원번호:</span>
                <span className="font-medium">#{petition.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">민원제목:</span>
                <span className="font-medium">{petition.title}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">담당부서:</span>
                <Badge variant="outline">{petition.department}</Badge>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">현재 결재 단계:</span>
                <Badge className="bg-blue-100 text-blue-800">
                  {currentStep} / {totalSteps} 단계
                </Badge>
              </div>
            </CardContent>
          </Card>

          {approvalHistory.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  결재 이력
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {approvalHistory.map((history) => (
                    <div
                      key={history.id}
                      className={`flex items-start gap-3 p-3 rounded-lg ${
                        history.action === "approved"
                          ? "bg-green-50 dark:bg-green-900/20"
                          : "bg-red-50 dark:bg-red-900/20"
                      }`}
                      data-testid={`approval-history-${history.id}`}
                    >
                      {history.action === "approved" ? (
                        <CheckCircle className="h-5 w-5 text-green-600 mt-0.5" />
                      ) : (
                        <XCircle className="h-5 w-5 text-red-600 mt-0.5" />
                      )}
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">
                            {history.approvalStep} {history.action === "approved" ? "승인" : "반려"}
                          </span>
                          <Badge variant="outline" className="text-xs">
                            {history.approverName || `결재자 #${history.approverId}`}
                          </Badge>
                        </div>
                        {history.comment && (
                          <p className="text-sm text-gray-600 mt-1">{history.comment}</p>
                        )}
                        <div className="flex items-center gap-2 text-xs text-gray-400 mt-1">
                          <Lock className="h-3 w-3" />
                          <span>{formatTimestamp(history.approvedAt)}</span>
                          {history.signatureSnapshot && (
                            <Badge variant="outline" className="text-xs bg-green-50 text-green-700">
                              서명 확인됨
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {isTerminalState ? (
            <Card className={`border-2 ${approvalStatus.status === "rejected" ? "border-red-200 bg-red-50 dark:bg-red-900/20" : "border-green-200 bg-green-50 dark:bg-green-900/20"}`}>
              <CardContent className="pt-6">
                <div className={`flex items-center gap-3 ${approvalStatus.status === "rejected" ? "text-red-800 dark:text-red-200" : "text-green-800 dark:text-green-200"}`}>
                  {approvalStatus.status === "rejected" ? (
                    <XCircle className="h-5 w-5" />
                  ) : (
                    <CheckCircle className="h-5 w-5" />
                  )}
                  <span>
                    {approvalStatus.status === "rejected" 
                      ? "이 민원은 반려 처리되었습니다." 
                      : "이 민원의 결재가 완료되었습니다."}
                  </span>
                </div>
              </CardContent>
            </Card>
          ) : !isCurrentApprover ? (
            <Card className="border-amber-200 bg-amber-50 dark:bg-amber-900/20">
              <CardContent className="pt-6">
                <div className="flex items-center gap-3 text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="h-5 w-5" />
                  <span>현재 결재 권한이 없습니다. 결재 순서를 확인해주세요.</span>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium">결재 결정</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <RadioGroup
                    value={decision}
                    onValueChange={(v) => setDecision(v as "approved" | "rejected")}
                    className="flex gap-4"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="approved" id="approve" data-testid="radio-approve" />
                      <Label htmlFor="approve" className="flex items-center gap-1 cursor-pointer">
                        <CheckCircle className="h-4 w-4 text-green-600" />
                        승인
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="rejected" id="reject" data-testid="radio-reject" />
                      <Label htmlFor="reject" className="flex items-center gap-1 cursor-pointer">
                        <XCircle className="h-4 w-4 text-red-600" />
                        반려
                      </Label>
                    </div>
                  </RadioGroup>

                  <div>
                    <Label>결재 의견</Label>
                    <Textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="결재 의견을 입력하세요..."
                      className="mt-2"
                      data-testid="textarea-approval-comment"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium flex items-center gap-2">
                    <PenTool className="h-4 w-4" />
                    전자 서명
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <RadioGroup
                    value={signatureMode}
                    onValueChange={(v) => {
                      setSignatureMode(v as "draw" | "saved");
                      if (v === "saved" && userSignature?.signatureData) {
                        setSignatureData(userSignature.signatureData);
                      } else if (v === "draw") {
                        setSignatureData(null);
                      }
                    }}
                    className="flex gap-4"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="saved" id="saved-sig" data-testid="radio-saved-sig" />
                      <Label htmlFor="saved-sig" className="cursor-pointer">등록된 서명 사용</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="draw" id="draw-sig" data-testid="radio-draw-sig" />
                      <Label htmlFor="draw-sig" className="cursor-pointer">직접 서명</Label>
                    </div>
                  </RadioGroup>

                  {signatureMode === "saved" ? (
                    userSignature?.signatureData ? (
                      <div className="border rounded-lg p-4 bg-gray-50 dark:bg-gray-800">
                        <img
                          src={userSignature.signatureData}
                          alt="등록된 서명"
                          className="max-h-24 mx-auto"
                        />
                        <p className="text-center text-xs text-gray-500 mt-2">
                          등록된 서명이 사용됩니다
                        </p>
                      </div>
                    ) : (
                      <div className="border rounded-lg p-4 bg-amber-50 text-amber-800 text-center">
                        <AlertTriangle className="h-8 w-8 mx-auto mb-2" />
                        <p>등록된 서명이 없습니다.</p>
                        <p className="text-sm mt-1">관리자 설정에서 서명을 등록해주세요.</p>
                      </div>
                    )
                  ) : (
                    <SignatureCanvas
                      onSave={(data) => handleSignatureSave(data)}
                      width={500}
                      height={150}
                    />
                  )}

                  <div className="flex items-center gap-2 text-xs text-gray-500 bg-gray-100 dark:bg-gray-800 p-3 rounded-lg">
                    <Shield className="h-4 w-4" />
                    <span>
                      결재 시 서명, 타임스탬프 및 결재자 정보가 암호화되어 저장됩니다.
                    </span>
                  </div>
                </CardContent>
              </Card>

              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  data-testid="btn-cancel-approval"
                >
                  취소
                </Button>
                <Button
                  onClick={() => approvalMutation.mutate()}
                  disabled={!signatureData || approvalMutation.isPending}
                  className={
                    decision === "approved"
                      ? "bg-green-600 hover:bg-green-700"
                      : "bg-red-600 hover:bg-red-700"
                  }
                  data-testid="btn-submit-approval"
                >
                  {approvalMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      처리 중...
                    </>
                  ) : (
                    <>
                      {decision === "approved" ? (
                        <CheckCircle className="h-4 w-4 mr-2" />
                      ) : (
                        <XCircle className="h-4 w-4 mr-2" />
                      )}
                      {decision === "approved" ? "승인" : "반려"}
                    </>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
