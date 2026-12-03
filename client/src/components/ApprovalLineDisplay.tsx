import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { CheckCircle2, Clock, XCircle, User, ArrowRight } from "lucide-react";
import type { ApprovalLine, User as UserType } from "@shared/schema";

interface ApprovalLineDisplayProps {
  department: string;
  currentApprovalStatus?: string;
}

export function ApprovalLineDisplay({ department, currentApprovalStatus }: ApprovalLineDisplayProps) {
  const { data: approvalLine, isLoading: lineLoading } = useQuery<ApprovalLine>({
    queryKey: ["/api/approval-lines/department", department],
    enabled: !!department,
  });

  const { data: users } = useQuery<UserType[]>({
    queryKey: ["/api/users"],
  });

  if (lineLoading) {
    return (
      <Card className="bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-200 mb-4">
        <CardContent className="p-4">
          <div className="flex items-center justify-center">
            <Clock className="w-4 h-4 mr-2 animate-spin text-blue-600" />
            <span className="text-sm text-blue-600">결재 라인 로딩 중...</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!approvalLine) {
    return (
      <Card className="bg-gray-50 border-gray-200 mb-4">
        <CardContent className="p-4">
          <div className="flex items-center justify-center text-gray-500">
            <span className="text-sm">이 부서에 설정된 결재 라인이 없습니다.</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const getApproverName = (approverId: string | null) => {
    if (!approverId) return null;
    const approver = users?.find(u => u.id === approverId);
    return approver?.username || "알 수 없음";
  };

  const getStepStatus = (step: number) => {
    if (!currentApprovalStatus) return "pending";
    
    const statusMap: Record<string, number> = {
      "pending": 0,
      "step1": 1,
      "step2": 2,
      "step3": 3,
      "completed": 4,
      "rejected": -1,
    };
    
    const currentStep = statusMap[currentApprovalStatus] || 0;
    
    if (currentApprovalStatus === "rejected") return "rejected";
    if (step < currentStep) return "approved";
    if (step === currentStep) return "current";
    return "pending";
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "approved":
        return <CheckCircle2 className="w-5 h-5 text-green-600" />;
      case "current":
        return <Clock className="w-5 h-5 text-blue-600 animate-pulse" />;
      case "rejected":
        return <XCircle className="w-5 h-5 text-red-600" />;
      default:
        return <Clock className="w-5 h-5 text-gray-400" />;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "approved":
        return <Badge className="bg-green-100 text-green-800">승인됨</Badge>;
      case "current":
        return <Badge className="bg-blue-100 text-blue-800">대기 중</Badge>;
      case "rejected":
        return <Badge className="bg-red-100 text-red-800">반려</Badge>;
      default:
        return <Badge className="bg-gray-100 text-gray-600">미도달</Badge>;
    }
  };

  const approvers = [
    { step: 1, id: approvalLine.step1ApproverId, label: "1차 결재" },
    { step: 2, id: approvalLine.step2ApproverId, label: "2차 결재" },
    { step: 3, id: approvalLine.step3ApproverId, label: "3차 결재" },
  ].filter(a => a.id);

  if (approvers.length === 0) {
    return (
      <Card className="bg-gray-50 border-gray-200 mb-4">
        <CardContent className="p-4">
          <div className="flex items-center justify-center text-gray-500">
            <span className="text-sm">결재자가 지정되지 않았습니다.</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-200 mb-4" data-testid="card-approval-line">
      <CardHeader className="pb-2 pt-4 px-4">
        <CardTitle className="text-sm font-semibold text-blue-900 flex items-center">
          <User className="w-4 h-4 mr-2" />
          결재 라인 ({department})
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {approvers.map((approver, index) => {
            const status = getStepStatus(approver.step);
            const approverName = getApproverName(approver.id);
            
            return (
              <div key={approver.step} className="flex items-center gap-2">
                <div className="flex flex-col items-center p-3 bg-white rounded-lg border border-blue-100 min-w-[100px]">
                  <div className="flex items-center gap-2 mb-1">
                    {getStatusIcon(status)}
                    <span className="text-xs font-medium text-blue-800">{approver.label}</span>
                  </div>
                  <span className="text-sm font-semibold text-gray-900" data-testid={`text-approver-${approver.step}`}>
                    {approverName}
                  </span>
                  <div className="mt-1">
                    {getStatusBadge(status)}
                  </div>
                </div>
                {index < approvers.length - 1 && (
                  <ArrowRight className="w-5 h-5 text-blue-400 flex-shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
