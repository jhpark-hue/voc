import { useState } from "react";
import DeptCombobox from "@/components/DeptCombobox";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { Upload, FileText, AlertCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEPARTMENTS, CATEGORIES } from "@shared/constants";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

interface RagData {
  id: string;
  fileName: string;
  department: string;
  category: string;
  createdAt: string;
  fileSize: number | string;
}

export default function RagDataManagement() {
  const { toast } = useToast();
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [formData, setFormData] = useState({ department: "", category: "" });
  const [uploadError, setUploadError] = useState<string | null>(null);

  const { data: ragDataList, isLoading } = useQuery<RagData[]>({
    queryKey: ["/api/admin/rag"],
    select: (response: any) => response?.data || response || [],
  });

  const uploadMutation = useMutation({
    mutationFn: async (formDataToSend: FormData) => {
      const res = await fetch("/api/admin/rag/upload", { method: "POST", body: formDataToSend });
      if (!res.ok) { const error = await res.json(); throw new Error(error.message || "업로드 실패"); }
      return await res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/rag"] });
      toast({
        title: data.vectorSearchEnabled === false ? "파일 업로드 완료 (제한 모드)" : "파일 업로드 완료",
        description: data.vectorSearchEnabled === false
          ? "메타데이터는 저장되었으나, 벡터 검색 기능은 사용할 수 없습니다."
          : "RAG 데이터가 성공적으로 등록되었습니다.",
      });
      setShowAddForm(false);
      setSelectedFile(null);
      setFormData({ department: "", category: "" });
      setUploadError(null);
    },
    onError: (error: Error) => {
      setUploadError(error.message);
      toast({ title: "파일 업로드 실패", description: error.message, variant: "destructive" });
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setUploadError(null);
    if (!file) { setSelectedFile(null); return; }
    if (!/\.(pdf|csv|xlsx)$/i.test(file.name)) {
      setUploadError("PDF, CSV, XLSX 파일을 등록하세요. XLS는 XLSX로 변환하세요.");
      setSelectedFile(null);
      e.target.value = "";
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      toast({ title: "파일 선택 필요", description: "업로드할 PDF·CSV·XLSX 파일을 선택해주세요.", variant: "destructive" });
      return;
    }
    if (!formData.department || !formData.category) {
      toast({ title: "필수 정보 입력", description: "부서와 카테고리를 선택해주세요.", variant: "destructive" });
      return;
    }
    const fd = new FormData();
    fd.append("file", selectedFile);
    fd.append("department", formData.department);
    fd.append("category", formData.category);
    uploadMutation.mutate(fd);
  };

  const fmtSize = (bytes: number) => {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  };

  const closeAddForm = () => {
    setShowAddForm(false);
    setSelectedFile(null);
    setFormData({ department: "", category: "" });
    setUploadError(null);
  };

  return (
    <div style={{ fontFamily: FF }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>RAG 데이터 목록</div>
        <button
          onClick={() => setShowAddForm(true)}
          data-testid="button-add-rag"
          style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: "#16654E", border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF, display: "flex", alignItems: "center", gap: 6 }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.background = "#1A56D3")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = "#16654E")}
        >
          <Upload style={{ width: 15, height: 15 }} />
          데이터 추가
        </button>
      </div>

      <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
        <div style={{ paddingBottom: 12 }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            전체 <strong style={{ fontWeight: 700 }}>{ragDataList?.length ?? 0}</strong>건
          </span>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "30%" }} />
              <col style={{ width: "18%" }} />
              <col style={{ width: "18%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "20%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>파일명</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>부서</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>카테고리</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>파일 크기</th>
                <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: "center" }}>등록일</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>로딩 중…</td></tr>
              )}
              {!isLoading && (!ragDataList || ragDataList.length === 0) && (
                <tr><td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>등록된 RAG 데이터가 없습니다.</td></tr>
              )}
              {!isLoading && ragDataList && ragDataList.map(data => (
                <tr
                  key={data.id}
                  data-testid={`row-rag-${data.id}`}
                  style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                >
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#374151", textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                      <FileText style={{ width: 14, height: 14, color: "#16654E", flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{data.fileName}</span>
                    </div>
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, textAlign: "center" }}>
                    <span style={{ display: "inline-block", padding: "2px 10px", border: "1px solid #D1D5DB", borderRadius: 99, fontSize: 12, color: "#374151", fontWeight: 500 }}>{data.department}</span>
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, textAlign: "center" }}>
                    <span style={{ display: "inline-block", padding: "2px 10px", border: "1px solid #BFDBFE", borderRadius: 99, fontSize: 12, color: "#16654E", backgroundColor: "#EFF6FF", fontWeight: 500 }}>{data.category}</span>
                  </td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#6B7280", textAlign: "center" }}>{fmtSize(Number(data.fileSize))}</td>
                  <td style={{ padding: "12px 12px", fontSize: 14, color: "#6B7280", textAlign: "center" }}>{new Date(data.createdAt).toLocaleDateString("ko-KR")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── RAG 데이터 추가 다이얼로그 ── */}
      <Dialog open={showAddForm} onOpenChange={open => !open && closeAddForm()}>
        <DialogContent style={{ fontFamily: FF, maxWidth: 520, borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>RAG 데이터 추가</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>파일 (PDF · CSV · XLSX) *</label>
              <input
                id="file"
                type="file"
                accept=".pdf,.csv,.xlsx"
                onChange={handleFileChange}
                data-testid="input-file"
                style={{ fontSize: 14, color: "#374151", fontFamily: FF, padding: "6px 0" }}
              />
              <span style={{ fontSize: 12, color: "#9CA3AF" }}>PDF(50MB), CSV·XLSX(20MB)를 지원합니다. 표 파일은 첫 행에 중복 없는 열 이름, 둘째 행부터 내용을 작성하세요. XLSX는 표시된 모든 시트를 읽으며 수식은 저장된 계산값을 사용합니다. 이미지 PDF는 OCR이 필요합니다.</span>
              {selectedFile && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 6 }}>
                  <FileText style={{ width: 15, height: 15, color: "#16654E", flexShrink: 0 }} />
                  <span style={{ fontSize: 13, color: "#374151", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selectedFile.name}</span>
                  <span style={{ fontSize: 12, color: "#9CA3AF", whiteSpace: "nowrap" }}>({fmtSize(selectedFile.size)})</span>
                </div>
              )}
            </div>

            {uploadError && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 6 }}>
                <AlertCircle style={{ width: 15, height: 15, color: "#DC2626", flexShrink: 0 }} />
                <span style={{ fontSize: 13, color: "#DC2626" }}>{uploadError}</span>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>부서 *</label>
              <DeptCombobox
                value={formData.department}
                onChange={v => setFormData({ ...formData, department: v })}
                testId="select-department"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 14, fontWeight: 600, color: "#374151" }}>카테고리 *</label>
              <Select value={formData.category} onValueChange={v => setFormData({ ...formData, category: v })}>
                <SelectTrigger data-testid="select-category" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
                  <SelectValue placeholder="카테고리를 선택하세요" />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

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
                disabled={uploadMutation.isPending || !selectedFile}
                data-testid="button-submit-rag"
                style={{ height: 36, padding: "0 16px", fontSize: 14, fontWeight: 600, color: "#fff", background: uploadMutation.isPending || !selectedFile ? "#93C5FD" : "#16654E", border: "none", borderRadius: 6, cursor: uploadMutation.isPending || !selectedFile ? "not-allowed" : "pointer", fontFamily: FF }}
              >
                {uploadMutation.isPending ? "업로드 중..." : "데이터 등록"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
