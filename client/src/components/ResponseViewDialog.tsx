import { useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FileText, CheckCircle, Calendar, Building2 } from "lucide-react";
interface ResponseData {
  id: string;
  petitionId: string;
  content: string;
  tone: string;
  length: string;
  createdAt: string;
}

interface PetitionData {
  id: string;
  petitionNumber: string;
  title: string;
  department: string;
  createdAt: Date | string;
  approvalStatus?: string | null;
}

interface ResponseViewDialogProps {
  petition: PetitionData | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ResponseViewDialog({ 
  petition, 
  open, 
  onOpenChange 
}: ResponseViewDialogProps) {
  const { data: response, isLoading } = useQuery<ResponseData>({
    queryKey: ["/api/petitions", petition?.id, "response"],
    enabled: open && !!petition?.id,
  });

  if (!petition) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh]" style={{ borderRadius: 12, padding: "2rem" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}>
            <FileText className="h-5 w-5 text-blue-600" />
            답변 내용 확인
          </DialogTitle>
        </DialogHeader>
        <p style={{ fontSize: 13, color: "#6B7280", marginTop: -4, marginBottom: 4 }}>민원번호: {petition.petitionNumber} - {petition.title}</p>

        <div className="space-y-4">
          <Card className="bg-gray-50 dark:bg-gray-800">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-gray-500" />
                  <span className="text-sm font-medium">담당부서</span>
                </div>
                <Badge className="bg-green-100 text-green-800">
                  {petition.department}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="flex items-center gap-4 text-sm text-gray-600">
                <div className="flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  <span>접수일: {new Date(petition.createdAt).toLocaleDateString('ko-KR')}</span>
                </div>
                <div className="flex items-center gap-1">
                  <CheckCircle className="h-3 w-3 text-green-600" />
                  <span>결재 완료</span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <FileText className="h-4 w-4 text-blue-600" />
                답변 내용
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px] pr-4">
                {isLoading ? (
                  <div className="flex items-center justify-center h-32">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
                  </div>
                ) : response?.content ? (
                  <div className="whitespace-pre-wrap text-sm leading-relaxed">
                    {response.content}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500">
                    <FileText className="h-12 w-12 mx-auto mb-3 text-gray-300" />
                    <p>저장된 답변이 없습니다.</p>
                  </div>
                )}
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
      </DialogContent>
    </Dialog>
  );
}
