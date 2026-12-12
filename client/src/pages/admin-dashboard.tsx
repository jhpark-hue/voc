import { useState, useEffect, lazy, Suspense, useRef, type ReactNode } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Brain, Database, Gauge, Plus, Settings, Trash2, ArrowLeft, Upload, FileText, Loader2, Network, AlertCircle, RefreshCw, Download, KeyRound, CheckCircle2, XCircle, Clock, Phone, Star, Layers, Hash, Edit, Save, Cpu, CalendarClock, Timer, Check, X, Mic, Volume2, ChevronDown, ChevronUp, Eye, EyeOff } from "lucide-react";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import type { LanguageModel, TrainingDataset, AnswerKey, License, AiccSetting, AiccStatistic } from "@shared/schema";
import { DB_TYPES } from "@shared/constants";
import { Link } from "wouter";
import Navigation from "@/components/Navigation";
import DepartmentMultiSelect from "@/components/DepartmentMultiSelect";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import { useAuth } from "@/contexts/AuthContext";
import "@/components/data-screens.css";
import { ExternalLlmDialog, TestSavedLlmButton } from "@/components/admin/external-llm-dialog";

const ResponseTemplateManagement = lazy(() => import("@/components/settings/ResponseTemplateManagement"));
const CategoryCodeManagement = lazy(() => import("@/components/category-code-management").then(m => ({ default: m.CategoryCodeManagement })));
const TrainingDashboard = lazy(() => import("@/components/TrainingDashboard"));

function AdminTabLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-12">
      <Loader2 className="w-6 h-6 animate-spin text-purple-500 mr-2" />
      <span className="text-gray-500">로딩 중...</span>
    </div>
  );
}

const SAT_FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

function SatisfactionStatisticsCard() {
  const [open, setOpen] = useState(false);
  const { data: stats, isLoading } = useQuery<{
    average: number;
    total: number;
    distribution: Record<string, number>;
  }>({
    queryKey: ["/api/satisfaction/statistics"],
  });

  const getBarColor = (score: string) => ({
    "5": "#16654E", "4": "#60A5FA", "3": "#D1D5DB", "2": "#FCA5A5", "1": "#EF4444"
  }[score] || "#D1D5DB");

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden", fontFamily: SAT_FF }}>
        <CollapsibleTrigger asChild>
          <button style={{
            width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left",
          }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>AI 답변 만족도 통계</span>
            {open ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
            <div style={{ fontSize: 13, color: "#6B7280", margin: "16px 0 20px" }}>완료된 민원에 대한 AI 답변 만족도 평가 결과입니다.</div>
            {isLoading ? (
              <div style={{ fontSize: 13, color: "#9CA3AF", textAlign: "center", padding: "24px 0" }}>통계를 불러오는 중...</div>
            ) : (!stats || stats.total === 0) ? (
              <div style={{ textAlign: "center", padding: "32px 0", color: "#9CA3AF" }}>
                <Star style={{ width: 44, height: 44, margin: "0 auto 12px", color: "#D1D5DB" }} />
                <div style={{ fontSize: 14, marginBottom: 4 }}>아직 만족도 평가 데이터가 없습니다.</div>
                <div style={{ fontSize: 13 }}>완료된 민원에서 만족도 평가가 제출되면 여기에 표시됩니다.</div>
              </div>
            ) : (
              <div style={{ display: "flex", border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>
                {/* 평균 만족도 */}
                <div style={{ flex: 1, padding: "20px 24px", textAlign: "center", borderRight: "1px solid #E5E7EB" }}>
                  <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 12 }}>평균 만족도</div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                    <Star style={{ width: 28, height: 28, fill: "#FBBF24", color: "#FBBF24" }} />
                    <span style={{ fontSize: 28, fontWeight: 700, color: "#111827" }}>{stats.average?.toFixed(1) || "0.0"}</span>
                    <span style={{ fontSize: 15, color: "#9CA3AF" }}>/5</span>
                  </div>
                </div>
                {/* 전체 평가수 */}
                <div style={{ flex: 1, padding: "20px 24px", textAlign: "center", borderRight: "1px solid #E5E7EB" }}>
                  <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 12 }}>전체 평가수</div>
                  <div style={{ fontSize: 28, fontWeight: 700, color: "#16654E" }}>{stats.total}건</div>
                </div>
                {/* 만족도 분포 */}
                <div style={{ flex: 2, padding: "16px 24px" }}>
                  <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 10 }}>만족도 분포</div>
                  {["5", "4", "3", "2", "1"].map((score) => {
                    const count = stats.distribution[score] || 0;
                    const pct = stats.total > 0 ? (count / stats.total) * 100 : 0;
                    return (
                      <div key={score} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
                        <span style={{ fontSize: 12, color: "#6B7280", width: 22, textAlign: "right", flexShrink: 0 }}>{score}점</span>
                        <div style={{ flex: 1, height: 13, background: "#F3F4F6", borderRadius: 7, overflow: "hidden" }}>
                          <div style={{ height: "100%", width: `${pct}%`, background: getBarColor(score), borderRadius: 7, transition: "width 0.3s" }} />
                        </div>
                        <span style={{ fontSize: 12, color: "#6B7280", width: 68, textAlign: "right", flexShrink: 0 }}>{count}건 ({Math.round(pct)}%)</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function VocEmbeddingTrainingCard() {
  const { toast } = useToast();
  const [vocOpen, setVocOpen] = useState(false);
  const [epochs, setEpochs] = useState(3);
  const [batchSize, setBatchSize] = useState(32);
  const [learningRate, setLearningRate] = useState(0.001);
  const [maxRecords, setMaxRecords] = useState(10000);
  const [trainingResult, setTrainingResult] = useState<any>(null);

  const { data: vocStats, isLoading: statsLoading, refetch: refetchStats } = useQuery<{
    success: boolean;
    available: boolean;
    fileSizeMB?: string;
    totalRecords?: number;
    vectorsInStore?: number;
    lastModified?: string;
  }>({
    queryKey: ["/api/admin/voc/embedding-stats"],
  });

  const trainMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/admin/voc/train-embedding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ epochs, batchSize, learningRate, maxRecords, warmupSteps: 100 })
      });
      if (!response.ok) throw new Error("Training failed");
      return response.json();
    },
    onSuccess: (data) => {
      setTrainingResult(data);
      refetchStats();
      toast({
        title: "VOC 임베딩 학습 완료",
        description: `${data.results?.trainingRecords || 0}개 레코드 학습 완료 (${data.results?.trainingTimeMs || 0}ms)`,
      });
    },
    onError: () => {
      toast({
        title: "학습 실패",
        description: "VOC 임베딩 모델 학습 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    }
  });

  return (
    <Collapsible open={vocOpen} onOpenChange={setVocOpen}>
      <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden", fontFamily: FF }}>
        <CollapsibleTrigger asChild>
          <button style={{
            width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left",
          }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>VOC 임베딩 모델 학습</span>
            {vocOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
            <div style={{ paddingTop: 20 }}>
              <div style={{ fontSize: 13, color: "#6B7280", lineHeight: 1.6, marginBottom: 20 }}>
                652,747개의 VOC 학습 데이터를 사용하여 임베딩 모델을 학습합니다.<br />
                Epoch, 배치 크기, 학습률을 설정할 수 있습니다.
              </div>

      {/* 통계 카드 영역 */}
      <div style={{ background: "#F9FAFB", borderRadius: 8, padding: 16, marginBottom: 20 }}>
        {statsLoading ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "16px 0" }}>
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12 }}>
            {/* 전체 레코드 */}
            <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 8 }}>전체 레코드</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: "#111827", letterSpacing: "-0.5px", lineHeight: 1 }}>
                {vocStats?.totalRecords?.toLocaleString() ?? "652,747"}
              </div>
            </div>
            {/* 파일 크기 */}
            <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 8 }}>파일 크기</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: "#111827", letterSpacing: "-0.5px", lineHeight: 1 }}>
                {vocStats?.fileSizeMB ?? "57.74"}MB
              </div>
            </div>
            {/* 벡터 저장소 */}
            <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 8 }}>벡터 저장소</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: "#10B981", letterSpacing: "-0.5px", lineHeight: 1 }}>
                {vocStats?.vectorsInStore?.toLocaleString() ?? "9,822"}
              </div>
            </div>
            {/* 최종 수정 */}
            <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 8 }}>최종 수정</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: "#111827", lineHeight: 1 }}>
                {vocStats?.lastModified ? new Date(vocStats.lastModified).toLocaleDateString('ko-KR') : '2025.12.21.'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 드롭다운 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12, marginBottom: 16 }}>
        <div>
          <div style={{ fontSize: 13, color: "#374151", marginBottom: 6, fontWeight: 500 }}>Epochs (학습 횟수)</div>
          <Select value={epochs.toString()} onValueChange={(v) => setEpochs(parseInt(v))}>
            <SelectTrigger id="epochs" data-testid="select-epochs" className="rounded-[6px]" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">1 (빠른 테스트)</SelectItem>
              <SelectItem value="3">3 (권장)</SelectItem>
              <SelectItem value="5">5 (정밀)</SelectItem>
              <SelectItem value="10">10 (고정밀)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <div style={{ fontSize: 13, color: "#374151", marginBottom: 6, fontWeight: 500 }}>Batch Size</div>
          <Select value={batchSize.toString()} onValueChange={(v) => setBatchSize(parseInt(v))}>
            <SelectTrigger id="batchSize" data-testid="select-batch-size" className="rounded-[6px]" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="16">16 (저메모리)</SelectItem>
              <SelectItem value="32">32 (권장)</SelectItem>
              <SelectItem value="64">64 (고성능)</SelectItem>
              <SelectItem value="128">128 (초고성능)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <div style={{ fontSize: 13, color: "#374151", marginBottom: 6, fontWeight: 500 }}>Learning Rate</div>
          <Select value={learningRate.toString()} onValueChange={(v) => setLearningRate(parseFloat(v))}>
            <SelectTrigger id="learningRate" data-testid="select-learning-rate" className="rounded-[6px]" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0.0001">0.0001 (안정)</SelectItem>
              <SelectItem value="0.001">0.001 (권장)</SelectItem>
              <SelectItem value="0.01">0.01 (빠름)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <div style={{ fontSize: 13, color: "#374151", marginBottom: 6, fontWeight: 500 }}>최대 레코드 수</div>
          <Select value={maxRecords.toString()} onValueChange={(v) => setMaxRecords(parseInt(v))}>
            <SelectTrigger id="maxRecords" data-testid="select-max-records" className="rounded-[6px]" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1000">1,000 (테스트)</SelectItem>
              <SelectItem value="5000">5,000</SelectItem>
              <SelectItem value="10000">10,000 (권장)</SelectItem>
              <SelectItem value="50000">50,000</SelectItem>
              <SelectItem value="100000">100,000 (대용량)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 학습 시작 버튼 */}
      <button
        onClick={() => trainMutation.mutate()}
        disabled={trainMutation.isPending || !vocStats?.available}
        data-testid="button-train-voc-embedding"
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
          padding: "11px 0", background: "#16654E", color: "#fff",
          border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer",
          fontFamily: FF,
          opacity: (trainMutation.isPending || !vocStats?.available) ? 0.6 : 1,
        }}
      >
        {trainMutation.isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            VOC 임베딩 학습 중...
          </>
        ) : (
          <>
            VOC 임베딩 학습 시작 (Epochs:{epochs}, Batch:{batchSize})
          </>
        )}
      </button>

        {trainingResult?.success && (
          <div className="p-4 bg-green-50 dark:bg-green-900/20 rounded-lg space-y-3">
            <h4 className="font-semibold text-green-900 dark:text-green-100 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              학습 완료
            </h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-gray-600 dark:text-gray-400">학습 레코드</p>
                <p className="font-semibold text-green-800 dark:text-green-200">
                  {trainingResult.results?.trainingRecords?.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-gray-600 dark:text-gray-400">처리 샘플</p>
                <p className="font-semibold text-green-800 dark:text-green-200">
                  {trainingResult.results?.processedSamples?.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-gray-600 dark:text-gray-400">생성 임베딩</p>
                <p className="font-semibold text-green-800 dark:text-green-200">
                  {trainingResult.results?.embeddingsGenerated?.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-gray-600 dark:text-gray-400">소요 시간</p>
                <p className="font-semibold text-green-800 dark:text-green-200">
                  {(trainingResult.results?.trainingTimeMs / 1000).toFixed(1)}초
                </p>
              </div>
            </div>

            {trainingResult.results?.departmentStats?.length > 0 && (
              <div className="mt-3">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">부서별 분포 (상위 5개)</p>
                <div className="flex flex-wrap gap-2">
                  {trainingResult.results.departmentStats.slice(0, 5).map((dept: any, idx: number) => (
                    <Badge key={idx} variant="outline" className="bg-white dark:bg-gray-800">
                      {dept.name}: {dept.count.toLocaleString()}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
            </div>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

interface IntegrationStatus {
  aicc: {
    realTimeChat: { enabled: boolean; status: string; activeSessions: number };
    stt: { enabled: boolean; status: string; modelPath: string };
    tts: { enabled: boolean; status: string; modelPath: string };
  };
  languageModels: {
    local: { available: boolean; enabled: boolean; name: string; priority: number };
    vllm: { available: boolean; enabled: boolean; name: string; host: string; model: string; note: string };
    ollama: { available: boolean; enabled: boolean; name: string; priority: number; host: string; model: string };
  };
  vectorDatabase: {
    type: string;
    connected: boolean;
    fallbackMode: boolean;
    vectorCount: number;
    collectionName: string;
    status: string;
  };
  pythonBridge: {
    running: boolean;
    requestCount: number;
    pendingRequests: number;
    restartAttempts: number;
    status: string;
  };
  timestamp: string;
}

function IntegrationMonitoringCard() {
  const { data: status, isLoading, refetch } = useQuery<IntegrationStatus>({
    queryKey: ["/api/admin/integration-status"],
    refetchInterval: 30000,
  });

  const activeBadge = { fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: "#D1FAE5", color: "#059669", border: "1px solid #6EE7B7" } as const;
  const inactiveBadge = { fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: "#F3F4F6", color: "#6B7280", border: "1px solid #E5E7EB" } as const;
  const fallbackBadge = { fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: "#FEF3C7", color: "#D97706", border: "1px solid #FDE68A" } as const;
  const errorBadge = { fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: "#FEE2E2", color: "#DC2626", border: "1px solid #FECACA" } as const;

  const mkStatusBadge = (on: boolean, labelOn: string, labelOff: string) => (
    <span style={on ? activeBadge : inactiveBadge}>{on ? labelOn : labelOff}</span>
  );
  const mkConnBadge = (s: string) => {
    if (s === "connected" || s === "running") return <span style={activeBadge}>{s === "running" ? "실행 중" : "연결됨"}</span>;
    if (s === "fallback") return <span style={fallbackBadge}>폴백 모드</span>;
    return <span style={errorBadge}>{s === "stopped" ? "중지됨" : "연결 끊김"}</span>;
  };

  const infoRow = (label: string, value: ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: "1px solid #F3F4F6" }}>
      <span style={{ fontSize: 13, color: "#6B7280" }}>{label}</span>
      <span style={{ fontSize: 13 }}>{value}</span>
    </div>
  );

  return (
    <div style={{ fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>연계 모니터링</div>
          <div style={{ fontSize: 13, color: "#6B7280" }}>AICC, 언어 모델, 벡터 DB, Python ML 브릿지의 실시간 연계 상태입니다.</div>
        </div>
        <button
          onClick={() => refetch()}
          data-testid="button-refresh-status"
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 16px", background: "#fff", color: "#374151", border: "1px solid #E5E7EB", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer", fontFamily: FF, flexShrink: 0, whiteSpace: "nowrap" }}
        >
          <RefreshCw style={{ width: 14, height: 14 }} />
          새로고침
        </button>
      </div>

      {isLoading ? (
        <div style={{ textAlign: "center", padding: "32px 0", color: "#6B7280", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Loader2 style={{ width: 16, height: 16 }} className="animate-spin" />상태를 불러오는 중...
        </div>
      ) : (
        <>
          {/* 4-컬럼 카드 그리드 */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 12 }}>

            {/* AICC */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                <Phone style={{ width: 16, height: 16, color: "#7C3AED" }} />
                <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>AICC</span>
                <span style={{ fontSize: 11, color: "#9CA3AF" }}>AI 콜센터</span>
              </div>
              {infoRow("실시간 채팅", mkStatusBadge(status?.aicc?.realTimeChat?.enabled || false, "활성", "비활성"))}
              {infoRow("STT (음성인식)", mkStatusBadge(status?.aicc?.stt?.enabled || false, "활성", "비활성"))}
              {infoRow("TTS (음성합성)", mkStatusBadge(status?.aicc?.tts?.enabled || false, "활성", "비활성"))}
              {(status?.aicc?.realTimeChat?.activeSessions ?? 0) > 0 && (
                <div style={{ marginTop: 10, fontSize: 12, color: "#7C3AED", fontWeight: 500 }}>
                  활성 세션 {status?.aicc?.realTimeChat?.activeSessions ?? 0}개
                </div>
              )}
            </div>

            {/* 언어 모델 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                <Brain style={{ width: 16, height: 16, color: "#16654E" }} />
                <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>언어 모델</span>
              </div>
              {infoRow(
                "vLLM",
                mkStatusBadge(status?.languageModels?.vllm?.enabled || false, "연결됨", "미설정")
              )}
              {infoRow(
                status?.languageModels?.ollama?.model
                  ? `Ollama (${status.languageModels.ollama.model.split(':')[0]})`
                  : "Ollama",
                mkStatusBadge(status?.languageModels?.ollama?.enabled || false, "활성", "비활성")
              )}
              {infoRow("VOC 유사도 폴백", <span style={activeBadge}>항상 활성</span>)}
            </div>

            {/* 벡터 DB */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                <Database style={{ width: 16, height: 16, color: "#10B981" }} />
                <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>벡터 DB</span>
                <span style={{ fontSize: 11, color: "#9CA3AF" }}>Milvus</span>
              </div>
              {infoRow("연결 상태", mkConnBadge(status?.vectorDatabase?.status || "disconnected"))}
              {infoRow("벡터 수", <span style={{ fontWeight: 600, color: "#111827" }}>{(status?.vectorDatabase?.vectorCount || 0).toLocaleString()}개</span>)}
              {infoRow("컬렉션", <span style={{ fontSize: 12, color: "#374151", maxWidth: 100, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "block" }}>{status?.vectorDatabase?.collectionName || "N/A"}</span>)}
            </div>

            {/* Python ML 브릿지 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                <Cpu style={{ width: 16, height: 16, color: "#F59E0B" }} />
                <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>Python ML 브릿지</span>
              </div>
              {infoRow("프로세스", mkConnBadge(status?.pythonBridge?.status || "stopped"))}
              {infoRow("총 요청", <span style={{ fontWeight: 600, color: "#111827" }}>{(status?.pythonBridge?.requestCount || 0).toLocaleString()}회</span>)}
              {infoRow("대기 중", <span style={{ color: "#374151" }}>{status?.pythonBridge?.pendingRequests || 0}개</span>)}
            </div>
          </div>

          {status?.timestamp && (
            <div style={{ fontSize: 11, color: "#9CA3AF", textAlign: "right" }}>
              마지막 업데이트: {new Date(status.timestamp).toLocaleString('ko-KR')}
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface DeadlineExtensionRequest {
  id: string;
  petitionId: string;
  petitionTitle?: string;
  petitionDepartment?: string;
  department: string;
  requestedBy: string;
  originalDeadline: string;
  requestedDeadline: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  approvedDeadline?: string;
  approvalComment?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

function DeadlineExtensionManagement() {
  const { toast } = useToast();
  const [modalRequest, setModalRequest] = useState<DeadlineExtensionRequest | null>(null);
  const [comment, setComment] = useState("");
  const [approvedDays, setApprovedDays] = useState(7);
  const [searchText, setSearchText] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [selectedDepts, setSelectedDepts] = useState<Set<string>>(new Set());
  const [filterStatus, setFilterStatus] = useState("전체");
  const [pageSize, setPageSize] = useState(20);
  const [statusOpen, setStatusOpen] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) setStatusOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const { data: extensions = [], isLoading } = useQuery<DeadlineExtensionRequest[]>({
    queryKey: ["/api/deadline-extensions"],
  });

  const approveMutation = useMutation({
    mutationFn: async (data: { id: string; approvedDeadline: string; comment: string }) => {
      return await apiRequest("POST", `/api/deadline-extensions/${data.id}/approve`, {
        approvedDeadline: data.approvedDeadline,
        comment: data.comment,
      });
    },
    onSuccess: () => {
      toast({ title: "승인 완료", description: "처리기한 연장이 승인되었습니다." });
      queryClient.invalidateQueries({ queryKey: ["/api/deadline-extensions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      setModalRequest(null);
      setComment("");
    },
    onError: () => {
      toast({ title: "오류", description: "처리 중 오류가 발생했습니다.", variant: "destructive" });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (data: { id: string; comment: string }) => {
      return await apiRequest("POST", `/api/deadline-extensions/${data.id}/reject`, { comment: data.comment });
    },
    onSuccess: () => {
      toast({ title: "반려 완료", description: "처리기한 연장이 반려되었습니다." });
      queryClient.invalidateQueries({ queryKey: ["/api/deadline-extensions"] });
      setModalRequest(null);
      setComment("");
    },
    onError: () => {
      toast({ title: "오류", description: "처리 중 오류가 발생했습니다.", variant: "destructive" });
    },
  });

  const fmtDate = (s: string) => {
    const d = new Date(s);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
  };

  const diffDays = (orig: string, req: string) => {
    const d = Math.round((new Date(req).getTime() - new Date(orig).getTime()) / (1000 * 60 * 60 * 24));
    return d > 0 ? `+${d}일` : `${d}일`;
  };

  const getApprovedDeadline = () => {
    if (!modalRequest) return new Date();
    const d = new Date(modalRequest.originalDeadline);
    d.setDate(d.getDate() + approvedDays);
    return d;
  };

  const statusLabel = (s: string) => s === "pending" ? "대기" : s === "approved" ? "승인" : "반려";
  const statusBadge = (s: string) => {
    if (s === "pending") return { border: "1px solid #D1D5DB", color: "#374151", bg: "#fff" };
    if (s === "approved") return { border: "1px solid #16654E", color: "#16654E", bg: "#EFF6FF" };
    return { border: "1px solid #DC2626", color: "#DC2626", bg: "#FEF2F2" };
  };

  const statusOptions = ["전체", "대기", "승인", "반려"];

  const filtered = extensions.filter(e => {
    const q = appliedSearch.toLowerCase();
    const matchSearch = !q || (e.petitionTitle || "").toLowerCase().includes(q) || (e.reason || "").toLowerCase().includes(q);
    const matchDept = selectedDepts.size === 0 || selectedDepts.has(e.department ?? "");
    const matchStatus = filterStatus === "전체" || statusLabel(e.status) === filterStatus;
    return matchSearch && matchDept && matchStatus;
  });
  const displayed = filtered.slice(0, pageSize);

  const DDown = ({ open, setOpen, refEl, value, options, onChange }: {
    open: boolean; setOpen: (b: boolean) => void; refEl: React.RefObject<HTMLDivElement>;
    value: string; options: string[]; onChange: (v: string) => void;
  }) => (
    <div ref={refEl} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen(!open)}
        style={{
          display: "inline-flex", alignItems: "center", gap: 6, height: 40, padding: "0 12px",
          fontSize: 14, fontWeight: 400, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6,
          backgroundColor: "#fff", color: "#374151", cursor: "pointer", minWidth: 110,
        }}
      >
        <span style={{ flex: 1, textAlign: "left" }}>{value}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
          <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, backgroundColor: "#fff",
          border: "1px solid #E5E7EB", borderRadius: 6, boxShadow: "0 4px 16px rgba(0,0,0,0.10)",
          zIndex: 500, minWidth: "100%", overflow: "hidden",
        }}>
          {options.map(opt => (
            <button key={opt} onClick={() => { onChange(opt); setOpen(false); }} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              width: "100%", padding: "9px 14px", fontSize: 13, fontFamily: FF,
              color: opt === value ? "#16654E" : "#111827", border: "none", cursor: "pointer",
              backgroundColor: opt === value ? "#EFF6FF" : "transparent", textAlign: "left",
            }}
              onMouseEnter={e => { if (opt !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.backgroundColor = opt === value ? "#EFF6FF" : "transparent"; }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div style={{ fontFamily: FF }}>
      {/* 페이지 헤더 */}
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: 17, fontWeight: 700, color: "#111827", margin: 0, marginBottom: 4 }}>기한연장 관리</h2>
        <p style={{ fontSize: 13, color: "#6B7280", margin: 0 }}>부서에서 요청한 처리기한을 검토하고 승인하거나 반려할 수 있습니다.</p>
      </div>

      {/* 검색 필터 바 */}
      <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "16px 24px", marginBottom: 20, backgroundColor: "#fff" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") setAppliedSearch(searchText); }}
            placeholder="접수번호나 민원 제목 또는 내용으로 검색하세요."
            style={{
              width: 360, flexShrink: 0, height: 40, padding: "0 14px", boxSizing: "border-box",
              fontSize: 14, fontFamily: FF, color: "#374151",
              border: "1px solid #D1D5DB", borderRadius: 6, outline: "none",
            }}
            onFocus={e => (e.currentTarget.style.borderColor = "#16654E")}
            onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
          />
          <DepartmentMultiSelect selectedDepartments={selectedDepts} onChange={next => setSelectedDepts(next)} />
          <DDown open={statusOpen} setOpen={setStatusOpen} refEl={statusRef} value={filterStatus === "전체" ? "전체 상태" : filterStatus} options={statusOptions.map(o => o === "전체" ? "전체 상태" : o)} onChange={v => setFilterStatus(v === "전체 상태" ? "전체" : v)} />
          <button
            onClick={() => setAppliedSearch(searchText)}
            style={{
              height: 40, padding: "0 24px", flexShrink: 0,
              fontSize: 14, fontFamily: FF, fontWeight: 600,
              border: "none", borderRadius: 6, backgroundColor: "#16654E", color: "#fff", cursor: "pointer",
            }}
            onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
            onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
          >
            검색
          </button>
        </div>
      </div>

      {/* 테이블 카드 */}
      <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: "24px" }}>
        {/* 총 N건 + 페이지당 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 12 }}>
          <span style={{ fontSize: 14, color: "#374151", fontFamily: FF }}>
            {isLoading ? "로딩 중..." : (<>전체 <strong style={{ fontWeight: 700 }}>{filtered.length}</strong>건</>)}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14, color: "#6B7280", fontFamily: FF }}>페이지당</span>
            <select
              value={pageSize}
              onChange={e => setPageSize(Number(e.target.value))}
              style={{
                height: 32, padding: "0 8px", fontSize: 14, color: "#374151",
                border: "1px solid #D1D5DB", borderRadius: 6, outline: "none",
                backgroundColor: "#fff", cursor: "pointer", fontFamily: FF,
              }}
            >
              {[10, 20, 50, 100].map(n => <option key={n} value={n}>{n}개</option>)}
            </select>
          </div>
        </div>

        {/* 테이블 */}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", backgroundColor: "transparent", fontFamily: FF }}>
            <colgroup>
              <col style={{ width: "8%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "25%" }} />
              <col style={{ width: "11%" }} />
              <col style={{ width: "11%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "24%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                {["상태", "주관부서", "민원제목", "기준 기한", "요청 기한", "연장", "연장 사유"].map(col => (
                  <th key={col} style={{
                    padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280",
                    textAlign: col === "민원제목" || col === "연장 사유" ? "left" : "center",
                    whiteSpace: "nowrap",
                  }}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} style={{ padding: "60px 0", textAlign: "center", color: "#9CA3AF", fontSize: 14 }}>
                    <Loader2 style={{ display: "inline", width: 20, height: 20, marginRight: 8 }} className="animate-spin" />
                    데이터를 불러오는 중...
                  </td>
                </tr>
              ) : displayed.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: "60px 0", textAlign: "center", color: "#9CA3AF", fontSize: 14 }}>
                    기한 연장 요청이 없습니다.
                  </td>
                </tr>
              ) : displayed.map((req, idx) => {
                const bs = statusBadge(req.status);
                return (
                  <tr
                    key={req.id}
                    onClick={() => { setModalRequest(req); setComment(""); setApprovedDays(7); }}
                    style={{
                      borderBottom: idx < displayed.length - 1 ? "1px solid #F3F4F6" : "none",
                      backgroundColor: "transparent",
                      cursor: "pointer",
                      transition: "background-color 0.1s",
                    }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                  >
                    <td style={{ padding: "13px 10px", textAlign: "center" }}>
                      <span style={{
                        display: "inline-block", padding: "3px 10px", fontSize: 12, fontWeight: 600,
                        border: bs.border, borderRadius: 4, color: bs.color, backgroundColor: bs.bg,
                      }}>
                        {statusLabel(req.status)}
                      </span>
                    </td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#374151", textAlign: "center", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{req.department}</td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#111827", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{req.petitionTitle || "제목 없음"}</td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#374151", textAlign: "center", whiteSpace: "nowrap" }}>{fmtDate(req.originalDeadline)}</td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#374151", textAlign: "center", whiteSpace: "nowrap" }}>{fmtDate(req.requestedDeadline)}</td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#16654E", fontWeight: 600, textAlign: "center", whiteSpace: "nowrap" }}>{diffDays(req.originalDeadline, req.requestedDeadline)}</td>
                    <td style={{ padding: "13px 10px", fontSize: 14, color: "#6B7280", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{req.reason}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 상세 모달 */}
      {modalRequest && (
        <div
          onClick={() => setModalRequest(null)}
          style={{
            position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.45)", zIndex: 1000,
            display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              backgroundColor: "#fff", borderRadius: 12, boxShadow: "0 20px 60px rgba(0,0,0,0.2)",
              width: "100%", maxWidth: 560, maxHeight: "90vh", overflow: "auto", fontFamily: FF,
            }}
          >
            {/* 모달 헤더 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "20px 24px", borderBottom: "1px solid #E5E7EB" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 16, fontWeight: 700, color: "#111827" }}>기한연장 요청 상세</span>
                {(() => { const bs = statusBadge(modalRequest.status); return (
                  <span style={{ padding: "3px 10px", fontSize: 12, fontWeight: 600, border: bs.border, borderRadius: 4, color: bs.color, backgroundColor: bs.bg }}>
                    {statusLabel(modalRequest.status)}
                  </span>
                ); })()}
              </div>
              <button
                onClick={() => setModalRequest(null)}
                style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", padding: 4 }}
              >
                <X size={20} />
              </button>
            </div>

            {/* 모달 바디 */}
            <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
              {/* 민원 정보 */}
              <div style={{ backgroundColor: "#F9FAFB", borderRadius: 8, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>{modalRequest.petitionTitle || "제목 없음"}</div>
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, color: "#6B7280" }}>주관부서: <strong style={{ color: "#374151" }}>{modalRequest.department}</strong></span>
                  <span style={{ fontSize: 13, color: "#6B7280" }}>요청자: <strong style={{ color: "#374151" }}>{modalRequest.requestedBy}</strong></span>
                  <span style={{ fontSize: 13, color: "#6B7280" }}>요청일: <strong style={{ color: "#374151" }}>{fmtDate(modalRequest.createdAt)}</strong></span>
                </div>
              </div>

              {/* 기한 정보 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                {[
                  { label: "기준 기한", value: fmtDate(modalRequest.originalDeadline), color: "#374151" },
                  { label: "요청 기한", value: fmtDate(modalRequest.requestedDeadline), color: "#F59E0B" },
                  { label: "연장 기간", value: diffDays(modalRequest.originalDeadline, modalRequest.requestedDeadline), color: "#16654E" },
                ].map(({ label, value, color }) => (
                  <div key={label} style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: "12px 14px", textAlign: "center" }}>
                    <div style={{ fontSize: 11, color: "#9CA3AF", marginBottom: 4 }}>{label}</div>
                    <div style={{ fontSize: 14, fontWeight: 700, color }}>{value}</div>
                  </div>
                ))}
              </div>

              {/* 연장 사유 */}
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>연장 사유</div>
                <div style={{ fontSize: 13, color: "#374151", backgroundColor: "#F9FAFB", borderRadius: 6, padding: "10px 14px", lineHeight: 1.6 }}>
                  {modalRequest.reason}
                </div>
              </div>

              {/* 기존 검토 의견 (승인/반려된 경우) */}
              {modalRequest.approvalComment && (
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>검토 의견</div>
                  <div style={{ fontSize: 13, color: "#374151", backgroundColor: "#F9FAFB", borderRadius: 6, padding: "10px 14px" }}>
                    {modalRequest.approvalComment}
                  </div>
                </div>
              )}

              {/* 승인 액션 (대기 상태에서만) */}
              {modalRequest.status === "pending" && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>연장 기간 (일)</div>
                      <select
                        value={approvedDays}
                        onChange={e => setApprovedDays(parseInt(e.target.value))}
                        style={{
                          width: "100%", height: 38, padding: "0 12px", fontSize: 13, fontFamily: FF,
                          border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff", color: "#111827",
                        }}
                      >
                        {[3, 5, 7, 10, 14].map(d => <option key={d} value={d}>{d}일</option>)}
                      </select>
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>승인 후 기한</div>
                      <div style={{ height: 38, display: "flex", alignItems: "center", fontSize: 14, fontWeight: 700, color: "#10B981" }}>
                        {fmtDate(getApprovedDeadline().toISOString())}
                      </div>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>검토 의견</div>
                    <textarea
                      value={comment}
                      onChange={e => setComment(e.target.value)}
                      placeholder="승인 또는 반려 사유를 입력하세요..."
                      style={{
                        width: "100%", minHeight: 80, padding: "10px 14px", fontSize: 13, fontFamily: FF,
                        border: "1px solid #D1D5DB", borderRadius: 6, resize: "vertical", outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </>
              )}
            </div>

            {/* 모달 푸터 */}
            <div style={{ padding: "16px 24px", borderTop: "1px solid #E5E7EB", display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setModalRequest(null)}
                style={{
                  height: 38, padding: "0 18px", fontSize: 13, fontFamily: FF, fontWeight: 500,
                  border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff",
                  color: "#374151", cursor: "pointer",
                }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
              >
                닫기
              </button>
              {modalRequest.status === "pending" && (
                <>
                  <button
                    onClick={() => rejectMutation.mutate({ id: modalRequest.id, comment })}
                    disabled={rejectMutation.isPending}
                    style={{
                      height: 38, padding: "0 18px", fontSize: 13, fontFamily: FF, fontWeight: 600,
                      border: "1px solid #DC2626", borderRadius: 6, backgroundColor: "#FEF2F2",
                      color: "#DC2626", cursor: "pointer",
                    }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#FEE2E2")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#FEF2F2")}
                  >
                    {rejectMutation.isPending ? "처리 중..." : "반려"}
                  </button>
                  <button
                    onClick={() => approveMutation.mutate({ id: modalRequest.id, approvedDeadline: getApprovedDeadline().toISOString(), comment })}
                    disabled={approveMutation.isPending}
                    style={{
                      height: 38, padding: "0 18px", fontSize: 13, fontFamily: FF, fontWeight: 600,
                      border: "none", borderRadius: 6, backgroundColor: "#16654E",
                      color: "#fff", cursor: "pointer",
                    }}
                    onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1D5FD4")}
                    onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
                  >
                    {approveMutation.isPending ? "처리 중..." : "승인"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface CsvPetitionItem {
  접수일자: string;
  민원제목: string;
  민원내용: string;
}

function CsvPetitionUpload() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ percentage: 0, stage: '', currentItem: undefined as number | undefined, totalItems: undefined as number | undefined });

  const { mutate: bulkCreate } = useMutation({
    mutationFn: async (petitions: CsvPetitionItem[]) => {
      return new Promise((resolve, reject) => {
        fetch('/api/petitions/bulk-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ petitions }),
        }).then(async (response) => {
          if (!response.ok) throw new Error('Network response was not ok');
          if (!response.body) throw new Error('Response body is null');
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const line of lines) {
                if (line.startsWith('data: ')) {
                  try {
                    const data = JSON.parse(line.slice(6));
                    if (data.type === 'progress') {
                      setUploadProgress({ percentage: 50 + Math.floor(data.percentage * 0.5), stage: data.stage, currentItem: data.current, totalItems: data.total });
                    } else if (data.type === 'complete') { resolve(data); return; }
                    else if (data.type === 'error') { reject(new Error(data.message)); return; }
                  } catch { /* ignore */ }
                }
              }
            }
          } catch (err) { reject(err); } finally { reader.releaseLock(); }
        }).catch(reject);
      });
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      setUploadProgress({ percentage: 100, stage: '신청 완료!', currentItem: undefined, totalItems: undefined });
      toast({ title: "민원 신청 완료", description: data.message || `${data.created}개의 민원이 저장되었습니다.` });
      setTimeout(() => { setIsProcessing(false); setUploadProgress({ percentage: 0, stage: '', currentItem: undefined, totalItems: undefined }); }, 2000);
    },
    onError: () => {
      toast({ title: "민원 신청 실패", description: "저장 중 오류가 발생했습니다.", variant: "destructive" });
      setIsProcessing(false);
      setUploadProgress({ percentage: 0, stage: '', currentItem: undefined, totalItems: undefined });
    },
  });

  // RFC 4180 준수 전체 텍스트 CSV 파서
  // - 따옴표 내 줄바꿈(multi-line 셀) 정상 처리
  // - "" 이스케이프 처리
  // - 콤마가 포함된 셀 정상 처리
  const parseCSVText = (text: string): string[][] => {
    const rows: string[][] = [];
    const fields: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        if (inQuotes && text[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        fields.push(current);
        current = '';
      } else if (ch === '\n' && !inQuotes) {
        fields.push(current);
        current = '';
        if (fields.some(f => f.trim() !== '')) {
          rows.push([...fields]);
        }
        fields.length = 0;
      } else {
        current += ch;
      }
    }
    // 마지막 행 처리 (파일 끝에 개행 없는 경우)
    fields.push(current);
    if (fields.some(f => f.trim() !== '')) {
      rows.push([...fields]);
    }
    return rows;
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    setUploadProgress({ percentage: 0, stage: '파일 읽기 중...', currentItem: undefined, totalItems: undefined });
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const arrayBuffer = e.target?.result as ArrayBuffer;
        let text = '';
        for (const enc of ['utf-8', 'euc-kr', 'windows-1252']) {
          try {
            const dec = new TextDecoder(enc, { fatal: true });
            const t = dec.decode(arrayBuffer);
            if (!t.includes('�') && t.length > 0) { text = t; break; }
          } catch { /* try next */ }
        }
        if (!text) text = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
        if (text.charCodeAt(0) === 0xFEFF) text = text.substring(1);
        // \r\n → \n 정규화 (parseCSVText 전에 수행)
        text = text.replace(/\0/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        setUploadProgress({ percentage: 30, stage: 'CSV 파싱 중...', currentItem: undefined, totalItems: undefined });

        // 전체 텍스트를 한번에 파싱 (따옴표 내 줄바꿈 정상 처리)
        const rows = parseCSVText(text.trim());
        if (rows.length === 0) throw new Error('유효한 데이터가 없습니다.');

        const firstRow = rows[0];
        const hasHeader = firstRow.some(v => v.includes('접수일자') || v.includes('민원제목'));
        const startIdx = hasHeader ? 1 : 0;

        const csvData: CsvPetitionItem[] = [];
        for (let i = startIdx; i < rows.length; i++) {
          const values = rows[i];
          if (values.length < 2) continue;
          // 민원내용 셀이 콤마를 포함해 여러 열로 파싱된 경우 재조합
          const 민원내용 = values.slice(2).join(',').trim();
          const item: CsvPetitionItem = {
            접수일자: values[0]?.trim() || new Date().toLocaleDateString('ko-KR'),
            민원제목: values[1]?.trim() || '',
            민원내용,
          };
          if (item.민원제목) csvData.push(item);
        }
        if (csvData.length === 0) throw new Error('유효한 데이터가 없습니다. 헤더(접수일자,민원제목,민원내용)를 확인해주세요.');
        setUploadProgress({ percentage: 50, stage: '저장 중...', currentItem: 0, totalItems: csvData.length });
        toast({ title: "CSV 파싱 완료", description: `${csvData.length}개 민원 파싱 완료. 저장 중...` });
        bulkCreate(csvData);
      } catch (error) {
        toast({ title: "CSV 오류", description: error instanceof Error ? error.message : "CSV 형식을 확인해주세요.", variant: "destructive" });
        setIsProcessing(false);
        setUploadProgress({ percentage: 0, stage: '', currentItem: undefined, totalItems: undefined });
      }
    };
    reader.onerror = () => {
      toast({ title: "파일 읽기 오류", description: "파일을 읽을 수 없습니다.", variant: "destructive" });
      setIsProcessing(false);
      setUploadProgress({ percentage: 0, stage: '', currentItem: undefined, totalItems: undefined });
    };
    reader.readAsArrayBuffer(file);
    if (event.target) event.target.value = '';
  };

  const handleDownloadTemplate = () => {
    const content = `접수일자,민원제목,민원내용\n2025-01-15,열차 예약 관련 문의,AI-PMP 열차 예약 시스템에서 오류가 발생합니다.\n2025-01-16,승차권 환불 요청,구매한 승차권을 환불하고 싶습니다.`;
    const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '민원_신청_템플릿.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({ title: "템플릿 다운로드 완료" });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      toast({ title: "파일 형식 오류", description: ".CSV 파일만 업로드 가능합니다.", variant: "destructive" });
      return;
    }
    const fakeEvent = { target: { files: [file], value: '' } } as unknown as React.ChangeEvent<HTMLInputElement>;
    handleFileUpload(fakeEvent);
  };

  return (
    <div style={{ fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 24 }}>
        <div>
          <h2 style={{ fontSize: 17, fontWeight: 700, color: "#111827", margin: 0, marginBottom: 4 }}>민원 CSV 업로드</h2>
          <p style={{ fontSize: 13, color: "#6B7280", margin: 0 }}>CSV 파일을 업로드해 민원을 일괄 등록할 수 있습니다.</p>
        </div>
        <button
          onClick={handleDownloadTemplate}
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            height: 36, padding: "0 14px", fontSize: 13, fontFamily: FF,
            border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff",
            color: "#374151", cursor: "pointer", whiteSpace: "nowrap",
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
        >
          <Download size={14} color="#6B7280" />
          CSV 템플릿 다운로드
        </button>
      </div>

      {/* 드래그앤드롭 영역 */}
      <div
        onClick={() => !isProcessing && fileInputRef.current?.click()}
        onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
        style={{
          border: `2px dashed ${isDragOver ? "#16654E" : "#D1D5DB"}`,
          borderRadius: 8,
          backgroundColor: isDragOver ? "#EFF6FF" : "#FAFAFA",
          padding: "52px 24px",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12,
          cursor: isProcessing ? "default" : "pointer",
          transition: "border-color 0.15s, background-color 0.15s",
          marginBottom: 20,
          minHeight: 220,
        }}
      >
        {/* 파일 아이콘 */}
        <div style={{ color: "#9CA3AF" }}>
          <FileText size={44} strokeWidth={1.2} />
        </div>

        {isProcessing && uploadProgress.stage ? (
          <div style={{ width: "100%", maxWidth: 360, textAlign: "center" }}>
            <p style={{ fontSize: 14, color: "#374151", marginBottom: 10 }}>{uploadProgress.stage}</p>
            <div style={{ backgroundColor: "#E5E7EB", borderRadius: 4, height: 6, width: "100%", overflow: "hidden", marginBottom: 6 }}>
              <div style={{ backgroundColor: "#16654E", height: "100%", width: `${uploadProgress.percentage}%`, transition: "width 0.3s" }} />
            </div>
            <p style={{ fontSize: 12, color: "#9CA3AF" }}>{uploadProgress.percentage}%{uploadProgress.currentItem !== undefined && uploadProgress.totalItems !== undefined ? ` · ${uploadProgress.currentItem} / ${uploadProgress.totalItems}건` : ''}</p>
          </div>
        ) : (
          <>
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: 15, fontWeight: 600, color: "#111827", margin: 0, marginBottom: 4 }}>파일을 드래그하거나 클릭해서 업로드하세요.</p>
              <p style={{ fontSize: 13, color: "#9CA3AF", margin: 0 }}>(.CSV 파일만 가능 / 최대 20MB)</p>
            </div>
            <button
              onClick={e => { e.stopPropagation(); if (!isProcessing) fileInputRef.current?.click(); }}
              disabled={isProcessing}
              style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                height: 38, padding: "0 20px", fontSize: 14, fontFamily: FF, fontWeight: 600,
                border: "none", borderRadius: 6, backgroundColor: "#16654E",
                color: "#fff", cursor: "pointer", marginTop: 4,
              }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1D5FD4")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
            >
              <Upload size={14} />
              파일 선택
            </button>
          </>
        )}
      </div>

      <input ref={fileInputRef} type="file" accept=".csv" onChange={handleFileUpload} className="hidden" />

      {/* CSV 형식 안내 */}
      <div style={{ display: "flex", gap: 8, padding: "14px 16px", backgroundColor: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 8 }}>
        <div style={{ flexShrink: 0, marginTop: 1 }}>
          <AlertCircle size={15} color="#6B7280" />
        </div>
        <div>
          <p style={{ fontSize: 13, fontWeight: 600, color: "#374151", margin: 0, marginBottom: 6 }}>CSV 형식 안내</p>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
            <li style={{ fontSize: 13, color: "#6B7280" }}>· 첫 번째 행은 헤더(접수일자, 민원제목, 민원내용)로 자동 감지</li>
            <li style={{ fontSize: 13, color: "#6B7280" }}>· 인코딩: UTF-8, EUC-KR, CP949 자동 감지</li>
            <li style={{ fontSize: 13, color: "#6B7280" }}>· 큰따옴표로 묶인 필드 내 쉼표 허용</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

/* ─────────────────────────────────────────────
   TrainingTabContent — AI/ML > 모델 학습 탭
───────────────────────────────────────────── */
function TrainingTabContent({ trainMutation, lstmTrainMutation, lstmGpuTrainMutation, lstmGpuStatus, trainingProgress, toast }: any) {
  const [processOpen, setProcessOpen] = useState(false);
  const [dockerOpen, setDockerOpen] = useState(true);
  const [modelTrainOpen, setModelTrainOpen] = useState(false);

  const stepCircle = (n: string) => (
    <span style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      width: 24, height: 24, borderRadius: "50%", background: "#16654E",
      color: "#fff", fontSize: 13, fontWeight: 700, flexShrink: 0,
    }}>{n}</span>
  );

  const tag = (label: string) => (
    <span style={{
      display: "inline-block", padding: "2px 8px", borderRadius: 4,
      background: "#F3F4F6", color: "#374151", fontSize: 11, fontWeight: 500, marginRight: 4,
    }}>{label}</span>
  );

  const fileChip = (name: string) => (
    <span style={{
      display: "inline-block", padding: "3px 10px", borderRadius: 4,
      background: "#1F2937", color: "#F9FAFB", fontSize: 12, fontFamily: "monospace", marginRight: 6,
    }}>{name}</span>
  );

  return (
    <div className="space-y-4" style={{ fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ marginBottom: 4 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>GPU 기반 딥러닝 모델 학습</div>
        <div style={{ fontSize: 13, color: "#6B7280" }}>LSTM과 KoBERT 모델을 GPU 환경에서 학습합니다.<br />수집된 학습 데이터를 내보내고 별도의 GPU 환경에서 학습할 수 있습니다.</div>
      </div>

      {/* ── 모델 학습 프로세스 아코디언 ── */}
      <Collapsible open={processOpen} onOpenChange={setProcessOpen}>
        <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden" }}>
          <CollapsibleTrigger asChild>
            <button style={{
              width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "14px 20px", background: "none", border: "none", cursor: "pointer",
              textAlign: "left",
            }}>
              <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>모델 학습 프로세스</span>
              {processOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div style={{ padding: "0 20px 20px", borderTop: "1px solid #F3F4F6" }}>

              {/* Step 1 */}
              <div style={{ paddingTop: 20 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {stepCircle("1")}
                    <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>학습 데이터 내보내기</span>
                  </div>
                  <button
                    data-testid="button-export-training"
                    onClick={async () => {
                      try {
                        const response = await fetch('/api/admin/export-training-data');
                        const blob = await response.blob();
                        const url = window.URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `training_data_${Date.now()}.json`;
                        document.body.appendChild(a); a.click(); document.body.removeChild(a);
                        window.URL.revokeObjectURL(url);
                        toast({ title: "내보내기 완료", description: "학습 데이터가 다운로드되었습니다." });
                      } catch {
                        toast({ title: "내보내기 실패", description: "학습 데이터 내보내기 중 오류가 발생했습니다.", variant: "destructive" });
                      }
                    }}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 6,
                      padding: "7px 14px", background: "#16654E", color: "#fff",
                      border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer",
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    학습 데이터 다운로드
                  </button>
                </div>
                <div style={{ paddingLeft: 34, fontSize: 15, color: "#6B7280" }}>
                  시스템에 수집된 민원 데이터와 피드백을 JSON 형식으로 내보냅니다.
                </div>
                <div style={{ paddingLeft: 34, marginTop: 6, fontSize: 13, color: "#9CA3AF", display: "flex", alignItems: "center", gap: 4 }}>
                  <AlertCircle className="h-3 w-3" />
                  JSON 파일에는 민원 내용(content), 부서(department) 필드가 포함됩니다.
                </div>
              </div>

              {/* Step 2 */}
              <div style={{ paddingTop: 20, marginTop: 20, borderTop: "1px solid #F3F4F6" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                  {stepCircle("2")}
                  <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>GPU 환경에서의 학습</span>
                </div>
                <div style={{ paddingLeft: 34 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
                    {/* LSTM 카드 */}
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: "#111827" }}>LSTM</span>
                        {tag("빠른 학습")}{tag("경량화")}
                      </div>
                      <div style={{ fontSize: 15, color: "#6B7280", lineHeight: 1.6 }}>
                        • 양방향 LSTM 기반 부서 분류 모델<br />
                        • 학습 파라미터: epochs=10, batch_size=16, lr=0.001
                      </div>
                    </div>
                    {/* KoBERT 카드 */}
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: "#111827" }}>KoBERT</span>
                        {tag("높은 정확도")}
                      </div>
                      <div style={{ fontSize: 15, color: "#6B7280", lineHeight: 1.6 }}>
                        • 한국어 BERT 기반 고성능 분류 모델<br />
                        • 학습 파라미터: epochs=5, batch_size=16, lr=0.00002
                      </div>
                    </div>
                  </div>

                  {/* Docker GPU 서브 아코디언 */}
                  <Collapsible open={dockerOpen} onOpenChange={setDockerOpen}>
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden", marginBottom: 10 }}>
                      <CollapsibleTrigger asChild>
                        <button style={{
                          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
                          padding: "10px 14px", background: "#F9FAFB", border: "none", cursor: "pointer",
                        }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>Docker GPU 환경 실행</span>
                          {dockerOpen ? <ChevronUp className="h-3.5 w-3.5 text-gray-500" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-500" />}
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div style={{ background: "#111827", color: "#F9FAFB", padding: 16, fontFamily: "monospace", fontSize: 12, lineHeight: 1.7, overflowX: "auto", position: "relative" }}>
                          <div style={{ color: "#9CA3AF" }}># Docker 이미지 빌드</div>
                          <div>cd server/ml</div>
                          <div>docker build -f Dockerfile.gpu -t acrm-gpu .</div>
                          <div style={{ marginTop: 8, color: "#9CA3AF" }}># LSTM 모델 학습</div>
                          <div>docker run --gpus all -v ./data:/data -v ./models:/models \</div>
                          <div style={{ paddingLeft: 16 }}>acrm-gpu bash train.sh /data/training_data.json lstm 10</div>
                          <div style={{ marginTop: 8, color: "#9CA3AF" }}># KoBERT 모델 학습</div>
                          <div>docker run --gpus all -v ./data:/data -v ./models:/models \</div>
                          <div style={{ paddingLeft: 16 }}>acrm-gpu bash train.sh /data/training_data.json kobert 5</div>
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>

                  <div style={{ fontSize: 15, color: "#6B7280", lineHeight: 1.7 }}>
                    GPU 요구사항: NVIDIA GPU · CUDA 11.8+ · 최소 8GB VRAM (KoBERT는 12GB 권장) · Docker with NVIDIA Container Toolkit
                  </div>
                  <div style={{ marginTop: 6, fontSize: 13, color: "#9CA3AF", display: "flex", alignItems: "center", gap: 4 }}>
                    <AlertCircle className="h-3 w-3" />
                    리소스 부족 시 batch_size를 줄이세요 (예: 8 또는 4).
                  </div>
                </div>
              </div>

              {/* Step 3 */}
              <div style={{ paddingTop: 20, marginTop: 20, borderTop: "1px solid #F3F4F6" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                  {stepCircle("3")}
                  <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>학습된 모델 통합</span>
                </div>
                <div style={{ paddingLeft: 34 }}>
                  <div style={{ marginBottom: 10, lineHeight: 2 }}>
                    {fileChip("lstm_best.pth")}
                    <span style={{ fontSize: 15, color: "#6B7280", marginRight: 12 }}>또는</span>
                    {fileChip("kobert_best.pth")}
                    <span style={{ fontSize: 15, color: "#6B7280" }}>최고 성능 모델</span>
                  </div>
                  <div style={{ marginBottom: 10, lineHeight: 2 }}>
                    {fileChip("label_encoder.json")}
                    <span style={{ fontSize: 15, color: "#6B7280" }}>부서 레이블 정보</span>
                  </div>
                  <div style={{ fontSize: 15, color: "#6B7280", marginTop: 8 }}>
                    학습된 모델을 시스템에 통합하려면 모델 관리 탭에서 새 모델을 등록하고 정확도 측정을 통해 성능을 검증하세요.
                  </div>
                  <div style={{ marginTop: 8, fontSize: 13, color: "#9CA3AF", display: "flex", alignItems: "center", gap: 4 }}>
                    <AlertCircle className="h-3 w-3" />
                    과적합 방지: 검증 정확도가 하락하면 에폭 수를 줄이거나 드롭아웃을 높이세요.
                  </div>
                </div>
              </div>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>

      {/* ── 모델 학습 섹션 (아코디언) ── */}
      <Collapsible open={modelTrainOpen} onOpenChange={setModelTrainOpen}>
        <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden" }}>
          <CollapsibleTrigger asChild>
            <button style={{
              width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left",
            }}>
              <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>모델 학습</span>
              {modelTrainOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
              <div style={{ paddingTop: 16 }}>
                <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>시스템에 수집된 민원 데이터로 AI 모델을 학습합니다.</div>
        <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
          <button
            data-testid="button-train-cpu"
            onClick={() => trainMutation.mutate()}
            disabled={trainMutation.isPending || trainingProgress.status === 'started' || trainingProgress.status === 'progress'}
            style={{
              flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              padding: "9px 0", background: "#16654E", color: "#fff",
              border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer",
              opacity: (trainMutation.isPending || trainingProgress.status === 'started' || trainingProgress.status === 'progress') ? 0.6 : 1,
            }}
          >
            {trainingProgress.status === 'started' || trainingProgress.status === 'progress' ? (
              <><Loader2 className="h-4 w-4 animate-spin" />임베딩 학습 중...</>
            ) : (
              <><Brain className="h-4 w-4" />GPU 임베딩 학습 시작</>
            )}
          </button>
          <button
            data-testid="button-train-lstm"
            onClick={() => lstmTrainMutation.mutate()}
            disabled={lstmTrainMutation.isPending}
            style={{
              flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              padding: "9px 0", background: "#16654E", color: "#fff",
              border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer",
              opacity: lstmTrainMutation.isPending ? 0.6 : 1,
            }}
          >
            {lstmTrainMutation.isPending ? (
              <><Loader2 className="h-4 w-4 animate-spin" />LSTM 학습 중...</>
            ) : (
              <><Cpu className="h-4 w-4" />LSTM 모델 학습 시작</>
            )}
          </button>
        </div>

        {/* LSTM 추론 테스트 */}
        <div style={{ background: "#F9FAFB", borderRadius: 8, padding: 16 }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 4 }}>LSTM 추론 테스트 (NVIDIA GPU)</div>
              <div style={{ fontSize: 12, color: "#6B7280" }}>학습된 LSTM 모델로 추론 테스트를 실행합니다. NVIDIA GPU가 있는 경우 CUDA를 통해 가속됩니다.</div>
            </div>
            <button
              data-testid="button-test-lstm-inference"
              onClick={() => lstmGpuTrainMutation.mutate()}
              disabled={lstmGpuStatus.loading || lstmGpuStatus.training || lstmGpuTrainMutation.isPending || !lstmGpuStatus.available}
              style={{
                flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 6,
                padding: "7px 14px", background: "#fff",
                border: "1px solid #E5E7EB", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer",
                color: "#374151", whiteSpace: "nowrap",
                opacity: (!lstmGpuStatus.available) ? 0.5 : 1,
              }}
            >
              {lstmGpuStatus.loading ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" />모델 확인 중...</>
              ) : lstmGpuStatus.training || lstmGpuTrainMutation.isPending ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" />추론 중...</>
              ) : !lstmGpuStatus.available ? (
                <><Cpu className="h-3.5 w-3.5" />LSTM 모델 학습(직류 등록)</>
              ) : (
                <><Cpu className="h-3.5 w-3.5" />LSTM 모델 학습(직류 등록)</>
              )}
            </button>
          </div>
          {lstmGpuStatus.gpu_accelerated && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#16654E" }}>✓ NVIDIA GPU 감지됨: {lstmGpuStatus.device}</div>
          )}
          {lstmGpuStatus.error && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#D97706" }}>⚠ {lstmGpuStatus.error}</div>
          )}
          {lstmGpuStatus.result && (
            <div style={{ marginTop: 10, padding: 12, background: "#F0FDF4", borderRadius: 6, fontSize: 12 }}>
              <div style={{ fontWeight: 600, color: "#166534", marginBottom: 4 }}>✓ LSTM 추론 결과</div>
              <div style={{ color: "#15803D" }}>추론 부서: <strong>{lstmGpuStatus.result.department}</strong></div>
              <div style={{ color: "#15803D" }}>신뢰도: {((lstmGpuStatus.result.confidence || 0) * 100).toFixed(1)}%</div>
            </div>
          )}
        </div>

        {/* 진행 상태 */}
        {(trainingProgress.status === 'started' || trainingProgress.status === 'progress') && (
          <div style={{ marginTop: 16, padding: 16, background: "#EFF6FF", borderRadius: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8, fontSize: 13, fontWeight: 600, color: "#104C3B" }}>
              <span>학습 진행 중</span><span>{trainingProgress.progress}%</span>
            </div>
            <Progress value={trainingProgress.progress} className="h-2" />
            <div style={{ marginTop: 6, fontSize: 12, color: "#16654E" }}>{trainingProgress.message}</div>
          </div>
        )}
        {trainingProgress.status === 'completed' && (
          <div style={{ marginTop: 16, padding: 16, background: "#F0FDF4", borderRadius: 8, fontSize: 13, color: "#166534", fontWeight: 600 }}>
            ✓ 학습 완료 — {trainingProgress.message}
          </div>
        )}
        {trainingProgress.status === 'failed' && (
          <div style={{ marginTop: 16, padding: 16, background: "#FEF2F2", borderRadius: 8, fontSize: 13, color: "#DC2626", fontWeight: 600 }}>
            ✗ 학습 실패 — {trainingProgress.message}
          </div>
        )}
              </div>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}

export default function AdminDashboard() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState("templates");
  const [mainTab, setMainTab] = useState<"petition-mgmt"|"aiml"|"system">("petition-mgmt");

  const TAB_GROUPS: Record<string, string[]> = {
    "petition-mgmt": ["templates","categories","deadlineExtensions","csvPetition"],
    "aiml": ["training","accuracy","data","models"],
    "system": ["license","integration","quality"],
  };

  const handleMainTab = (tab: "petition-mgmt"|"aiml"|"system") => {
    setMainTab(tab);
    setActiveTab(TAB_GROUPS[tab][0]);
  };

  // AICC queries (for inline AICC tab)
  const { data: aiccSettings = [], isLoading: aiccSettingsLoading } = useQuery<AiccSetting[]>({
    queryKey: ["/api/aicc/settings"],
  });
  const { data: aiccStatistics = [], isLoading: aiccStatsLoading } = useQuery<AiccStatistic[]>({
    queryKey: ["/api/aicc/statistics"],
  });
  const updateAiccSettingMutation = useMutation({
    mutationFn: async ({ id, isEnabled }: { id: string; isEnabled: string }) => {
      return await apiRequest("PATCH", `/api/aicc/settings/${id}`, { isEnabled });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/aicc/settings"] });
      toast({ title: "설정 변경 완료", description: "AICC 설정이 업데이트되었습니다." });
    },
  });
  const getAiccFeatureSetting = (featureName: string) => aiccSettings.find(s => s.featureName === featureName);
  const handleAiccToggle = (id: string, currentEnabled: string) => {
    updateAiccSettingMutation.mutate({ id, isEnabled: currentEnabled === "true" ? "false" : "true" });
  };
  const aiccTodayStats = aiccStatistics.find(s => s.date === new Date().toISOString().split("T")[0]);
  const [newModel, setNewModel] = useState({
    name: "",
    type: "ollama",
    modelPath: "",
    description: "",
    isActive: "true",
    priority: "primary",
    order: "1",
  });

  const [trainingFile, setTrainingFile] = useState<File | null>(null);
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const [parquetFile, setParquetFile] = useState<File | null>(null);
  const [uploadDataOpen, setUploadDataOpen] = useState(false);
  const [answerKeyOpen, setAnswerKeyOpen] = useState(false);
  const [vocImportOpen, setVocImportOpen] = useState(false);
  const [parquetImportState, setParquetImportState] = useState<{
    status: 'idle' | 'running' | 'done' | 'error';
    message: string;
    percent: number;
    imported: number;
    failed: number;
    total: number;
  }>({ status: 'idle', message: '', percent: 0, imported: 0, failed: 0, total: 0 });
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvImportState, setCsvImportState] = useState<{
    status: 'idle' | 'running' | 'done' | 'error';
    message: string;
    percent: number;
    imported: number;
    failed: number;
    total: number;
  }>({ status: 'idle', message: '', percent: 0, imported: 0, failed: 0, total: 0 });
  const [localVocImportState, setLocalVocImportState] = useState<{
    status: 'idle' | 'running' | 'done' | 'error';
    message: string;
    percent: number;
    imported: number;
    failed: number;
    total: number;
  }>({ status: 'idle', message: '', percent: 0, imported: 0, failed: 0, total: 0 });

  // ─── 영구 VOC 임포트 잡 (네비게이션 이탈 후 재연결) ───────────────────────
  const [vocImportJobId, setVocImportJobId] = useState<string | null>(() => {
    try { return localStorage.getItem('voc_import_job_id'); } catch { return null; }
  });
  const [vocImportJobState, setVocImportJobState] = useState<{
    status: 'idle' | 'running' | 'completed' | 'failed';
    stage: string;
    percentage: number;
    current: number;
    total: number;
    speed?: string;
    eta?: string;
    ragAdded?: number;
    result?: Record<string, any>;
    error?: string;
  }>({ status: 'idle', stage: '', percentage: 0, current: 0, total: 0 });

  const [showAddModelForm, setShowAddModelForm] = useState(false);
  const [showExternalLlmDialog, setShowExternalLlmDialog] = useState(false);
  
  const [trainingProgress, setTrainingProgress] = useState<{
    status: 'idle' | 'started' | 'progress' | 'completed' | 'failed';
    progress: number;
    message: string;
  }>({
    status: 'idle',
    progress: 0,
    message: ''
  });

  const [showAddIntegrationForm, setShowAddIntegrationForm] = useState(false);
  const [newIntegration, setNewIntegration] = useState({
    name: "",
    type: "api" as "api" | "database",
    config: {
      apiType: "rest",
      url: "",
      method: "GET",
      authType: "none",
      headers: {},
      dbType: "postgresql",
      host: "",
      port: "",
      database: "",
      username: "",
      password: "",
    },
  });

  const [licenseKey, setLicenseKey] = useState("");
  const [showLicenseKeys, setShowLicenseKeys] = useState<Record<string, boolean>>({});

  const { data: models, isLoading: modelsLoading } = useQuery<LanguageModel[]>({
    queryKey: ["/api/admin/language-models"],
  });

  const { data: trainingDatasets } = useQuery<TrainingDataset[]>({
    queryKey: ["/api/admin/training-datasets"],
  });

  const deleteTrainingDatasetMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest("DELETE", `/api/admin/training-datasets/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/training-datasets"] });
      toast({ title: "삭제 완료", description: "학습 데이터가 삭제되었습니다." });
    },
    onError: () => {
      toast({ title: "삭제 실패", description: "학습 데이터 삭제 중 오류가 발생했습니다.", variant: "destructive" });
    },
  });

  const { data: answerKeys } = useQuery<AnswerKey[]>({
    queryKey: ["/api/admin/answer-keys"],
  });

  const { data: accuracyHistory } = useQuery<{
    initialAccuracy: any;
    afterTrainingAccuracy: any;
    allHistory: any[];
  }>({
    queryKey: ["/api/admin/accuracy-history"],
  });

  const { data: integrationSettings, refetch: refetchIntegrations } = useQuery<any[]>({
    queryKey: ["/api/admin/integration-settings"],
  });

  const { data: trainingQuality, refetch: refetchQuality } = useQuery<any>({
    queryKey: ["/api/admin/training-data-quality"],
  });

  const [qualityAccordionOpen, setQualityAccordionOpen] = useState(false);
  const [outlierOpen, setOutlierOpen] = useState(false);

  const { data: activeLicense } = useQuery<any>({
    queryKey: ["/api/license/active"],
  });

  const { data: allLicenses } = useQuery<License[]>({
    queryKey: ["/api/licenses"],
  });

  const trainMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/train-embedding");
      return await res.json();
    },
    onSuccess: (data: any) => {
      toast({
        title: "학습 완료",
        description: `임베딩 모델 학습이 완료되었습니다. (${data.trainingTimeMs}ms)`,
      });
    },
    onError: () => {
      toast({
        title: "학습 실패",
        description: "임베딩 모델 학습 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const [lstmGpuStatus, setLstmGpuStatus] = useState<{
    available: boolean;
    gpu_accelerated: boolean;
    device: string;
    loading: boolean;
    training: boolean;
    result?: any;
    error?: string;
  }>({ available: false, gpu_accelerated: false, device: "CPU", loading: true, training: false });

  useEffect(() => {
    const checkLstmAvailability = async () => {
      try {
        const res = await apiRequest("GET", "/api/admin/lstm/available");
        const data = await res.json();
        setLstmGpuStatus(prev => ({
          ...prev,
          available: data.available || false,
          gpu_accelerated: data.gpu_accelerated || false,
          device: data.device || "CPU",
          loading: false,
        }));
      } catch (error) {
        setLstmGpuStatus(prev => ({ ...prev, loading: false }));
      }
    };
    checkLstmAvailability();
  }, []);

  const lstmGpuTrainMutation = useMutation({
    mutationFn: async () => {
      setLstmGpuStatus(prev => ({ ...prev, training: true, error: undefined }));
      const res = await apiRequest("POST", "/api/admin/lstm/predict", {
        text: "테스트 민원입니다. 열차 시간표를 알려주세요.",
        topK: 5,
        device: "AUTO"
      });
      return await res.json();
    },
    onSuccess: (data: any) => {
      setLstmGpuStatus(prev => ({ ...prev, training: false, result: data.data }));
      toast({
        title: "LSTM GPU 추론 완료",
        description: `추론 결과: ${data.data?.department || "N/A"} (신뢰도: ${((data.data?.confidence || 0) * 100).toFixed(1)}%)`,
      });
    },
    onError: (error: any) => {
      setLstmGpuStatus(prev => ({ ...prev, training: false, error: "LSTM 모델을 먼저 학습해주세요." }));
      toast({
        title: "LSTM GPU 추론 실패",
        description: "LSTM 모델이 준비되지 않았습니다. 먼저 모델을 학습해주세요.",
        variant: "destructive",
      });
    },
  });

  const lstmTrainMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/lstm/train");
      return await res.json();
    },
    onSuccess: (data: any) => {
      toast({
        title: "LSTM 학습 시작",
        description: data.message || "LSTM 모델 학습이 시작되었습니다.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "LSTM 학습 실패",
        description: "LSTM 모델 학습 시작에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  const measureAccuracyMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/measure-accuracy");
      return await res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/accuracy-history"] });
      toast({
        title: "측정 완료",
        description: `정확도 측정이 완료되었습니다. (전체: ${data.overallAccuracy?.toFixed(2) || 0}%)`,
      });
    },
    onError: (error: any) => {
      console.error("Accuracy measurement error:", error);
      toast({
        title: "측정 실패",
        description: "정확도 측정 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const createModelMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/language-models", newModel);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/language-models"] });
      toast({ title: "성공", description: "언어 모델이 추가되었습니다." });
      setNewModel({
        name: "",
        type: "embedding",
        modelPath: "",
        description: "",
        isActive: "true",
        priority: "primary",
        order: "1",
      });
    },
  });

  const updateModelMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: string }) => {
      const res = await apiRequest("PATCH", `/api/admin/language-models/${id}`, { isActive });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/language-models"] });
      toast({ title: "성공", description: "모델 설정이 업데이트되었습니다." });
    },
  });

  const deleteModelMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/admin/language-models/${id}`);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/language-models"] });
      toast({ title: "성공", description: "모델이 삭제되었습니다." });
    },
  });

  const uploadTrainingDataMutation = useMutation({
    mutationFn: async () => {
      if (!trainingFile) throw new Error("파일을 선택하세요");
      
      const formData = new FormData();
      formData.append('file', trainingFile);
      formData.append('name', trainingFile.name);
      
      const res = await fetch("/api/admin/training-data/upload", {
        method: "POST",
        body: formData,
        credentials: "include"
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "업로드 실패" }));
        throw new Error(err.message || "업로드 실패");
      }
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/training-datasets"] });
      toast({ 
        title: "업로드 완료", 
        description: `${data.dataset.recordCount}개의 레코드가 업로드되었습니다.` 
      });
      setTrainingFile(null);
    },
    onError: (error: Error) => {
      toast({
        title: "업로드 실패",
        description: error.message || "학습 데이터 업로드 중 오류가 발생했습니다.",
        variant: "destructive"
      });
    }
  });

  const handleParquetImport = async () => {
    if (!parquetFile) return;
    setParquetImportState({ status: 'running', message: '업로드 중...', percent: 0, imported: 0, failed: 0, total: 0 });

    const formData = new FormData();
    formData.append('file', parquetFile);

    try {
      const response = await fetch('/api/admin/rag/import-voc-parquet', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      });

      if (!response.ok) {
        const err = await response.json();
        setParquetImportState(prev => ({ ...prev, status: 'error', message: err.message || '서버 오류' }));
        return;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const event = JSON.parse(line.slice(6));
              if (event.type === 'status') {
                setParquetImportState(prev => ({ ...prev, message: event.message, total: event.total || 0 }));
              } else if (event.type === 'progress') {
                setParquetImportState(prev => ({ ...prev, percent: event.percent, message: `${event.processed.toLocaleString()} / ${event.total.toLocaleString()}건 처리 중...` }));
              } else if (event.type === 'complete') {
                setParquetImportState({ status: 'done', message: event.message, percent: 100, imported: event.imported, failed: event.failed, total: event.total });
                toast({ title: 'VOC 답변 데이터 임포트 완료', description: event.message });
              } else if (event.type === 'error') {
                setParquetImportState(prev => ({ ...prev, status: 'error', message: event.message }));
              }
            } catch {}
          }
        }
      }
    } catch (err: any) {
      setParquetImportState(prev => ({ ...prev, status: 'error', message: err?.message || '연결 오류' }));
    }
  };

  const handleCsvImport = async () => {
    if (!csvFile) return;
    setCsvImportState({ status: 'running', message: '업로드 중...', percent: 0, imported: 0, failed: 0, total: 0 });

    const formData = new FormData();
    formData.append('file', csvFile);

    try {
      const response = await fetch('/api/admin/rag/import-voc-csv', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      });

      if (!response.ok) {
        const err = await response.json();
        setCsvImportState(prev => ({ ...prev, status: 'error', message: err.message || '서버 오류' }));
        return;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const event = JSON.parse(line.slice(6));
              if (event.type === 'status') {
                setCsvImportState(prev => ({ ...prev, message: event.message, total: event.total || 0 }));
              } else if (event.type === 'progress') {
                setCsvImportState(prev => ({ ...prev, percent: event.percent, message: `${event.processed.toLocaleString()} / ${event.total.toLocaleString()}건 처리 중...` }));
              } else if (event.type === 'complete') {
                setCsvImportState({ status: 'done', message: event.message, percent: 100, imported: event.imported, failed: event.failed, total: event.total });
                toast({ title: 'VOC 답변 데이터(CSV) 임포트 완료', description: event.message });
              } else if (event.type === 'error') {
                setCsvImportState(prev => ({ ...prev, status: 'error', message: event.message }));
              }
            } catch {}
          }
        }
      }
    } catch (err: any) {
      setCsvImportState(prev => ({ ...prev, status: 'error', message: err?.message || '연결 오류' }));
    }
  };

  const handleLocalVocImport = async () => {
    setLocalVocImportState({ status: 'running', message: '서버 VOC 코퍼스 로딩 중...', percent: 0, imported: 0, failed: 0, total: 0 });
    try {
      const response = await fetch('/api/admin/rag/import-local-voc', {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        const err = await response.json();
        setLocalVocImportState(prev => ({ ...prev, status: 'error', message: err.message || '서버 오류' }));
        return;
      }
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const event = JSON.parse(line.slice(6));
              if (event.type === 'status') {
                setLocalVocImportState(prev => ({ ...prev, message: event.message, total: event.total || 0 }));
              } else if (event.type === 'progress') {
                setLocalVocImportState(prev => ({ ...prev, percent: event.percent, message: `${event.processed.toLocaleString()} / ${event.total.toLocaleString()}건 처리 중...` }));
              } else if (event.type === 'complete') {
                setLocalVocImportState({ status: 'done', message: event.message, percent: 100, imported: event.imported, failed: event.failed, total: event.total });
                toast({ title: '학습 데이터 RAG 등록 완료', description: event.message });
              } else if (event.type === 'error') {
                setLocalVocImportState(prev => ({ ...prev, status: 'error', message: event.message }));
              }
            } catch {}
          }
        }
      }
    } catch (err: any) {
      setLocalVocImportState(prev => ({ ...prev, status: 'error', message: err?.message || '연결 오류' }));
    }
  };

  const uploadAnswerKeyMutation = useMutation({
    mutationFn: async () => {
      if (!answerKeyFile) throw new Error("파일을 선택하세요");
      
      const formData = new FormData();
      formData.append('file', answerKeyFile);
      formData.append('name', answerKeyFile.name);
      
      const res = await fetch("/api/admin/answer-key/upload", {
        method: "POST",
        body: formData,
        credentials: "include"
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "업로드 실패" }));
        throw new Error(err.message || "업로드 실패");
      }
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/answer-keys"] });
      toast({ 
        title: "업로드 완료", 
        description: `${data.answerKey.recordCount}개의 레코드가 업로드되었습니다.` 
      });
      setAnswerKeyFile(null);
    },
    onError: (error: Error) => {
      toast({
        title: "업로드 실패",
        description: error.message || "정답지 업로드 중 오류가 발생했습니다.",
        variant: "destructive"
      });
    }
  });

  const evaluateAnswerKeyMutation = useMutation({
    mutationFn: async (answerKeyId: string) => {
      const res = await apiRequest("POST", "/api/admin/answer-key/evaluate", {
        answerKeyId
      });
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/answer-keys"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/accuracy-history"] });
      const typeLabel = data.measurementType === "initial" ? "초기" : "학습 후";
      toast({ 
        title: "평가 완료", 
        description: `${typeLabel} 정확도: ${data.overallAccuracy}%` 
      });
    },
    onError: () => {
      toast({
        title: "평가 실패",
        description: "정확도 평가 중 오류가 발생했습니다.",
        variant: "destructive"
      });
    }
  });

  const createIntegrationMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/integration-settings", newIntegration);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/integration-settings"] });
      toast({ title: "연계 설정 추가 완료" });
      setNewIntegration({
        name: "",
        type: "api",
        config: {
          apiType: "rest",
          url: "",
          method: "GET",
          authType: "none",
          headers: {},
          dbType: "postgresql",
          host: "",
          port: "",
          database: "",
          username: "",
          password: "",
        },
      });
      setShowAddIntegrationForm(false);
    },
    onError: () => {
      toast({
        title: "추가 실패",
        description: "연계 설정 추가 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const deleteIntegrationMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/admin/integration-settings/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/integration-settings"] });
      toast({ title: "연계 설정 삭제 완료" });
    },
    onError: () => {
      toast({
        title: "삭제 실패",
        description: "연계 설정 삭제 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const testIntegrationMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/integration-settings/${id}/test`);
      return await res.json();
    },
    onSuccess: (data) => {
      toast({
        title: data.success ? "연결 성공" : "연결 실패",
        description: data.message,
        variant: data.success ? "default" : "destructive",
      });
    },
    onError: () => {
      toast({
        title: "테스트 실패",
        description: "연계 테스트 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const activateLicenseMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/license/activate", { licenseKey });
      return await res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/license/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/licenses"] });
      toast({
        title: "라이선스 등록 완료",
        description: `${data.licenseType} 라이선스가 등록되었습니다.`,
      });
      setLicenseKey("");
    },
    onError: (error: any) => {
      toast({
        title: "등록 실패",
        description: error.message || "라이선스 등록 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  const deleteLicenseMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/licenses/${id}`);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/licenses"] });
      queryClient.invalidateQueries({ queryKey: ["/api/license/active"] });
      toast({ title: "라이선스 삭제 완료" });
    },
    onError: () => {
      toast({
        title: "삭제 실패",
        description: "라이선스 삭제 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  // ─── VOC 임포트 잡 SSE 구독 헬퍼 ──────────────────────────────────────────
  const subscribeVocImportJob = (jobId: string) => {
    const es = new EventSource(`/api/admin/voc/import/status/${jobId}`, { withCredentials: true });
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === 'progress') {
          setVocImportJobState({
            status: 'running',
            stage: data.stage || '처리 중...',
            percentage: data.percentage || 0,
            current: data.current || 0,
            total: data.total || 0,
            speed: data.speed,
            eta: data.eta,
            ragAdded: data.ragAdded,
          });
        } else if (data.type === 'complete') {
          setVocImportJobState({
            status: 'completed',
            stage: '완료',
            percentage: 100,
            current: data.result?.processedCount || 0,
            total: data.result?.totalRecords || 0,
            ragAdded: data.result?.ragAddedCount,
            result: data.result,
          });
          localStorage.removeItem('voc_import_job_id');
          setVocImportJobId(null);
          toast({ title: 'VOC 임포트 완료', description: data.result?.message as string || 'VOC 데이터 가져오기가 완료되었습니다.' });
          es.close();
        } else if (data.type === 'error') {
          setVocImportJobState(prev => ({ ...prev, status: 'failed', stage: data.message || '오류 발생' }));
          localStorage.removeItem('voc_import_job_id');
          setVocImportJobId(null);
          es.close();
        }
      } catch (_) {}
    };
    es.onerror = () => {
      // SSE 연결 오류 시 상태 유지 (잡은 서버에서 계속 실행 중)
      console.warn('[VOC Import] SSE 연결 끊김 - 잡은 서버에서 계속 처리 중');
      es.close();
    };
    return es;
  };

  // ─── 마운트 시 활성 잡 재연결 ───────────────────────────────────────────────
  useEffect(() => {
    if (!vocImportJobId) return;
    // 저장된 jobId로 SSE 재연결
    setVocImportJobState(prev => ({ ...prev, status: 'running', stage: '진행 중인 임포트 재연결 중...' }));
    const es = subscribeVocImportJob(vocImportJobId);
    return () => es.close();
  }, []); // 마운트 시 1회만

  // ─── VOC 임포트 시작 핸들러 ─────────────────────────────────────────────────
  const handleVocCsvDataImport = async () => {
    try {
      const res = await fetch('/api/admin/voc/import', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: '서버 오류' }));
        toast({ title: 'VOC 임포트 실패', description: err.message, variant: 'destructive' });
        return;
      }
      const data = await res.json();
      const { jobId } = data;
      if (!jobId) {
        toast({ title: 'VOC 임포트 실패', description: '잡 ID를 받지 못했습니다.', variant: 'destructive' });
        return;
      }
      // localStorage에 jobId 저장 (네비게이션 이탈 후 재연결 가능)
      localStorage.setItem('voc_import_job_id', jobId);
      setVocImportJobId(jobId);
      setVocImportJobState({ status: 'running', stage: '임포트 시작 중...', percentage: 0, current: 0, total: 0 });
      // SSE 구독
      subscribeVocImportJob(jobId);
    } catch (err: any) {
      toast({ title: 'VOC 임포트 실패', description: err?.message || '연결 오류', variant: 'destructive' });
    }
  };

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/training-progress`;
    
    const ws = new WebSocket(wsUrl);
    
    ws.onopen = () => {
      console.log('[WebSocket] Training progress connected');
    };
    
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        
        if (data.status === 'started') {
          setTrainingProgress({
            status: 'started',
            progress: data.progress || 0,
            message: data.message || '학습을 시작합니다...'
          });
        } else if (data.status === 'progress') {
          setTrainingProgress({
            status: 'progress',
            progress: data.progress || 0,
            message: data.message || '학습 중...'
          });
        } else if (data.status === 'completed') {
          setTrainingProgress({
            status: 'completed',
            progress: 100,
            message: data.message || '학습이 완료되었습니다.'
          });
          setTimeout(() => {
            setTrainingProgress({ status: 'idle', progress: 0, message: '' });
          }, 5000);
        } else if (data.status === 'failed') {
          setTrainingProgress({
            status: 'failed',
            progress: 0,
            message: data.message || '학습 중 오류가 발생했습니다.'
          });
          setTimeout(() => {
            setTrainingProgress({ status: 'idle', progress: 0, message: '' });
          }, 5000);
        }
      } catch (error) {
        console.error('[WebSocket] Error parsing message:', error);
      }
    };
    
    ws.onerror = (error) => {
      console.error('[WebSocket] Error:', error);
    };
    
    ws.onclose = () => {
      console.log('[WebSocket] Training progress disconnected');
    };
    
    return () => {
      ws.close();
    };
  }, []);

  return (
    <div className="min-h-screen bg-gov-background font-korean aat-data-screen aat-admin-screen">
      <Navigation />
      
      <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 24px" }}>
        <div className="aat-workspace-intro"><WorkspaceHeading title="관리자" description="민원 데이터와 AI 지원 기능, 시스템 운영을 관리하세요." eyebrow="ADMINISTRATION" /></div>
        {/* ── 상위 탭 네비게이션 ── */}
        <div className="aat-admin-main-tabs" role="navigation" aria-label="관리자 업무 영역">
          {([
            { key: "petition-mgmt", label: "민원관리" },
            { key: "aiml",          label: "AI/ML" },
            { key: "system",        label: "시스템" },
          ] as const).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => handleMainTab(key)}
              aria-current={mainTab === key ? "page" : undefined}
              style={{
                flex: 1,
                padding: "12px 0",
                fontSize: 17,
                fontWeight: mainTab === key ? 600 : 400,
                color: mainTab === key ? "#16654E" : "#6B7280",
                background: "none",
                border: "none",
                borderBottom: mainTab === key ? "2px solid #16654E" : "2px solid transparent",
                cursor: "pointer",
                transition: "all 0.15s",
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full" style={{ marginTop: 0 }}>
          {/* ── 하위 탭 ── */}
          <div style={{ borderBottom: "1px solid #F3F4F6", marginBottom: 16 }}>
            <TabsList className="aat-workspace-subnav h-auto bg-transparent p-0 gap-0 rounded-none">
              {mainTab === "petition-mgmt" && (<>
                <TabsTrigger value="templates"          data-testid="tab-templates"          className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">답변 템플릿 관리</TabsTrigger>
                <TabsTrigger value="categories"         data-testid="tab-categories"         className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">분류 코드 관리</TabsTrigger>
                <TabsTrigger value="deadlineExtensions"  data-testid="tab-deadlineExtensions"  className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">기한연장 관리</TabsTrigger>
                <TabsTrigger value="csvPetition"        data-testid="tab-csvPetition"        className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">민원 CSV 신청</TabsTrigger>
              </>)}
              {mainTab === "aiml" && (<>
                <TabsTrigger value="training"   data-testid="tab-training"   className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">모델 학습</TabsTrigger>
                <TabsTrigger value="accuracy"   data-testid="tab-accuracy"   className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">정확도 측정</TabsTrigger>
                <TabsTrigger value="data"       data-testid="tab-data"       className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">데이터 관리</TabsTrigger>
                <TabsTrigger value="models"     data-testid="tab-models"     className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">모델 관리</TabsTrigger>
              </>)}
              {mainTab === "system" && (<>
                <TabsTrigger value="license"     data-testid="tab-license"     className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">라이선스 관리</TabsTrigger>
                <TabsTrigger value="integration" data-testid="tab-integration" className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">연계 설정</TabsTrigger>
                <TabsTrigger value="quality"     data-testid="tab-quality"     className="text-sm px-4 py-3 rounded-none text-gray-500 data-[state=active]:text-blue-600 data-[state=active]:font-semibold data-[state=active]:shadow-none data-[state=active]:bg-transparent bg-transparent">데이터 품질</TabsTrigger>
              </>)}
            </TabsList>
          </div>

          <TabsContent value="training" className="space-y-4">
            {/* 학습 진행 대시보드 */}
            <Suspense fallback={<AdminTabLoadingFallback />}>
              <TrainingDashboard />
            </Suspense>
            {/* ── 학습 실행 컨트롤 ── */}
            <TrainingTabContent
              trainMutation={trainMutation}
              lstmTrainMutation={lstmTrainMutation}
              lstmGpuTrainMutation={lstmGpuTrainMutation}
              lstmGpuStatus={lstmGpuStatus}
              trainingProgress={trainingProgress}
              toast={toast}
            />
            <VocEmbeddingTrainingCard />
          </TabsContent>

          <TabsContent value="accuracy">
            <div style={{ fontFamily: FF }}>
              {/* 타이틀 행 */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 24 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 6 }}>부서 분류 정확도 측정</div>
                  <div style={{ fontSize: 13, color: "#6B7280" }}>
                    AI 부서 분류 시스템 정확도를 측정합니다. 평가 데이터는 데이터 관리에서 등록 후 측정해 주세요.
                  </div>
                </div>
                <button
                  onClick={() => measureAccuracyMutation.mutate()}
                  disabled={measureAccuracyMutation.isPending}
                  data-testid="button-measure"
                  style={{
                    flexShrink: 0, marginLeft: 24,
                    padding: "9px 18px", background: "#16654E", color: "#fff",
                    border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500,
                    cursor: measureAccuracyMutation.isPending ? "not-allowed" : "pointer",
                    opacity: measureAccuracyMutation.isPending ? 0.6 : 1,
                    fontFamily: FF, whiteSpace: "nowrap",
                    display: "flex", alignItems: "center", gap: 6,
                  }}
                >
                  {measureAccuracyMutation.isPending ? (
                    <><Loader2 className="h-4 w-4 animate-spin" />측정 중...</>
                  ) : "정확도 측정 시작"}
                </button>
              </div>

              {/* 정확도 카드 그리드 */}
              {accuracyHistory && (accuracyHistory.initialAccuracy || accuracyHistory.afterTrainingAccuracy) ? (
                <div style={{ display: "grid", gridTemplateColumns: accuracyHistory.afterTrainingAccuracy ? "repeat(2,1fr)" : "1fr", gap: 16 }}>
                  {/* 초기 정확도 카드 */}
                  {accuracyHistory.initialAccuracy && (
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                        <div style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>초기 정확도</div>
                        <div style={{
                          fontSize: 11, fontWeight: 600, color: "#16654E",
                          background: "#EFF6FF", border: "1px solid #BFDBFE",
                          borderRadius: 4, padding: "2px 8px",
                        }}>베이스라인</div>
                      </div>
                      <div style={{ fontSize: 32, fontWeight: 700, color: "#16654E", letterSpacing: "-0.5px", lineHeight: 1, marginBottom: 12 }}>
                        {parseFloat(accuracyHistory.initialAccuracy.overallAccuracy).toFixed(2)}%
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#6B7280" }}>
                        <span>{accuracyHistory.initialAccuracy.totalCorrect}/{accuracyHistory.initialAccuracy.totalPetitions}건 정확</span>
                        <span>마지막 측정일: {new Date(accuracyHistory.initialAccuracy.createdAt).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\.\s?/g, '.').replace(/\.$/, '')}</span>
                      </div>
                    </div>
                  )}
                  {/* 학습 후 정확도 카드 */}
                  {accuracyHistory.afterTrainingAccuracy && (
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                        <div style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>학습 후 정확도</div>
                        <div style={{
                          fontSize: 11, fontWeight: 600, color: "#059669",
                          background: "#ECFDF5", border: "1px solid #A7F3D0",
                          borderRadius: 4, padding: "2px 8px",
                        }}>최신</div>
                      </div>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
                        <div style={{ fontSize: 32, fontWeight: 700, color: "#059669", letterSpacing: "-0.5px", lineHeight: 1 }}>
                          {parseFloat(accuracyHistory.afterTrainingAccuracy.overallAccuracy).toFixed(2)}%
                        </div>
                        {accuracyHistory.initialAccuracy && (
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#059669" }}>
                            (+{(parseFloat(accuracyHistory.afterTrainingAccuracy.overallAccuracy) -
                               parseFloat(accuracyHistory.initialAccuracy.overallAccuracy)).toFixed(2)}%p)
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#6B7280" }}>
                        <span>{accuracyHistory.afterTrainingAccuracy.totalCorrect}/{accuracyHistory.afterTrainingAccuracy.totalPetitions}건 정확</span>
                        <span>마지막 측정일: {new Date(accuracyHistory.afterTrainingAccuracy.createdAt).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\.\s?/g, '.').replace(/\.$/, '')}</span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* 측정 데이터 없을 때 빈 카드 */
                <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                    <div style={{ fontSize: 13, color: "#6B7280", fontWeight: 500 }}>초기 정확도</div>
                    <div style={{
                      fontSize: 11, fontWeight: 600, color: "#16654E",
                      background: "#EFF6FF", border: "1px solid #BFDBFE",
                      borderRadius: 4, padding: "2px 8px",
                    }}>베이스라인</div>
                  </div>
                  <div style={{ fontSize: 32, fontWeight: 700, color: "#16654E", letterSpacing: "-0.5px", lineHeight: 1, marginBottom: 12 }}>
                    —
                  </div>
                  <div style={{ fontSize: 13, color: "#9CA3AF" }}>측정 데이터가 없습니다. 정확도 측정을 시작하세요.</div>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="data">
            <div style={{ fontFamily: FF }}>
              {/* 페이지 타이틀 */}
              <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 20 }}>데이터 관리</div>

              {/* ─── 학습 데이터 업로드 (아코디언) ─── */}
              <Collapsible open={uploadDataOpen} onOpenChange={setUploadDataOpen}>
                <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden", marginBottom: 16 }}>
                  <CollapsibleTrigger asChild>
                    <button style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                      <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>학습 데이터 업로드</span>
                      {uploadDataOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
                      <div style={{ paddingTop: 16 }}>
                        <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>CSV 또는 JSON 형식의 학습 데이터를 업로드합니다.</div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 20 }}>
                  {/* 왼쪽: 형식 안내 */}
                  <div style={{ background: "#EFF6FF", borderRadius: 8, padding: 16 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#104C3B", marginBottom: 10 }}>파일 형식 및 필수 필드</div>
                    <div style={{ fontSize: 13, color: "#1E40AF", lineHeight: 1.7, marginBottom: 10 }}>
                      <div><strong>CSV 형식:</strong> 민원제목명,민원내용,민원담당부서 (또는 title,content,department)</div>
                      <div><strong>JSON 형식:</strong> {"[{\"민원제목명\": \"제목\", \"민원내용\": \"내용\", \"민원담당부서\": \"영업기획처\"}]"}</div>
                    </div>
                    <div style={{ fontSize: 13, color: "#1E40AF", marginBottom: 10 }}>
                      <div style={{ fontWeight: 500, marginBottom: 4 }}>지원 필드명 (영문/한글 모두 가능):</div>
                      <ul style={{ paddingLeft: 16, lineHeight: 1.9, margin: 0 }}>
                        <li><strong>민원제목명</strong> (또는 title, 제목): 민원 제목 (필수)</li>
                        <li><strong>민원내용</strong> (또는 content, 내용): 민원 상세 내용 (선택)</li>
                        <li><strong>민원담당부서</strong> (또는 department, 부서): 담당 부서명 (필수)</li>
                      </ul>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        data-testid="button-download-training-csv"
                        onClick={() => {
                          const csv = "민원제목명,민원내용,민원담당부서\nAI-PMP 예약 관련 문의,열차 예약 시스템에서 오류가 발생합니다,영업기획처";
                          const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(blob);
                          link.download = '학습데이터_템플릿.csv';
                          link.click();
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 10px", border: "1px solid #93C5FD", borderRadius: 4, background: "#fff", color: "#104C3B", cursor: "pointer", fontFamily: FF }}
                      >
                        <Download className="h-3 w-3" /> CSV 템플릿 다운로드
                      </button>
                      <button
                        data-testid="button-download-training-json"
                        onClick={() => {
                          const json = [{ "민원제목명": "AI-PMP 예약 관련 문의", "민원내용": "열차 예약 시스템에서 오류가 발생합니다", "민원담당부서": "영업기획처" }];
                          const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(blob);
                          link.download = '학습데이터_템플릿.json';
                          link.click();
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 10px", border: "1px solid #93C5FD", borderRadius: 4, background: "#fff", color: "#104C3B", cursor: "pointer", fontFamily: FF }}
                      >
                        <Download className="h-3 w-3" /> JSON 템플릿 다운로드
                      </button>
                    </div>
                  </div>

                  {/* 오른쪽: 드래그 업로드 영역 */}
                  <div
                    style={{ border: "2px dashed #D1D5DB", borderRadius: 8, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, gap: 10, cursor: "pointer", background: "#FAFAFA" }}
                    onClick={() => document.getElementById('training-file-input')?.click()}
                  >
                    <FileText style={{ width: 36, height: 36, color: "#9CA3AF" }} />
                    <div style={{ fontSize: 13, color: "#6B7280", textAlign: "center", lineHeight: 1.6 }}>
                      파일을 드래그하거나 클릭에서 업로드하세요.<br />
                      <span style={{ fontSize: 12 }}>(.CSV 또는 JSON 파일 / 최대 100MB)</span>
                    </div>
                    {trainingFile && (
                      <div style={{ fontSize: 12, color: "#16654E", fontWeight: 500 }}>{trainingFile.name}</div>
                    )}
                    <input
                      id="training-file-input"
                      type="file"
                      accept=".csv,.json"
                      style={{ display: "none" }}
                      data-testid="input-training-file"
                      onChange={(e) => setTrainingFile(e.target.files?.[0] || null)}
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (trainingFile) {
                          uploadTrainingDataMutation.mutate();
                        } else {
                          document.getElementById('training-file-input')?.click();
                        }
                      }}
                      disabled={uploadTrainingDataMutation.isPending}
                      data-testid="button-upload-training"
                      style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 16px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: uploadTrainingDataMutation.isPending ? 0.6 : 1 }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadTrainingDataMutation.isPending ? "업로드 중..." : trainingFile ? "업로드 시작" : "파일 선택"}
                    </button>
                  </div>
                </div>

                {/* 업로드된 파일 테이블 */}
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 8 }}>업로드된 파일</div>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>파일명</th>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>데이터 수</th>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>업로드 일시</th>
                        <th style={{ width: 40 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {trainingDatasets && trainingDatasets.length > 0 ? trainingDatasets.map((dataset) => (
                        <tr key={dataset.id} style={{ borderBottom: "1px solid #F3F4F6" }} data-testid={`dataset-${dataset.id}`}>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#111827" }}>{dataset.name}</td>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#374151" }}>{dataset.recordCount?.toLocaleString()}건</td>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#6B7280" }}>{dataset.createdAt ? new Date(dataset.createdAt).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-'}</td>
                          <td style={{ padding: "10px 12px" }}>
                            <button
                              onClick={() => {
                                if (window.confirm(`"${dataset.name}" 학습 데이터를 삭제하시겠습니까?`)) {
                                  deleteTrainingDatasetMutation.mutate(dataset.id);
                                }
                              }}
                              disabled={deleteTrainingDatasetMutation.isPending}
                              style={{ background: "none", border: "none", cursor: "pointer", padding: 4, display: "flex", alignItems: "center" }}
                              title="삭제"
                            >
                              <Trash2 style={{ width: 15, height: 15, color: "#9CA3AF" }} />
                            </button>
                          </td>
                        </tr>
                      )) : (
                        <tr><td colSpan={4} style={{ padding: "16px 12px", fontSize: 13, color: "#9CA3AF", textAlign: "center" }}>업로드된 학습 데이터가 없습니다.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </div>
              </Collapsible>

              {/* ─── 정답지 업로드 (아코디언) ─── */}
              <Collapsible open={answerKeyOpen} onOpenChange={setAnswerKeyOpen}>
                <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden", marginBottom: 16 }}>
                  <CollapsibleTrigger asChild>
                    <button style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                      <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>정답지 업로드</span>
                      {answerKeyOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
                      <div style={{ paddingTop: 16 }}>
                        <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>정확도 평가를 위한 정답지를 업로드합니다.</div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 20 }}>
                  {/* 왼쪽: 형식 안내 */}
                  <div style={{ background: "#F0FDF4", borderRadius: 8, padding: 16 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#166534", marginBottom: 10 }}>파일 형식 및 필수 필드</div>
                    <div style={{ fontSize: 13, color: "#166534", lineHeight: 1.7, marginBottom: 10 }}>
                      <div><strong>CSV 형식:</strong> 민원번호,정답부서 (또는 petitionNumber,correctDepartment)</div>
                      <div><strong>JSON 형식:</strong> {"[{\"민원번호\": \"VOC-1523\", \"정답부서\": \"영업기획처\"}]"}</div>
                    </div>
                    <div style={{ fontSize: 13, color: "#166534", marginBottom: 10 }}>
                      <div style={{ fontWeight: 500, marginBottom: 4 }}>지원 필드명 (영문/한글 모두 가능):</div>
                      <ul style={{ paddingLeft: 16, lineHeight: 1.9, margin: 0 }}>
                        <li><strong>민원번호</strong> (또는 petitionNumber, 번호): 민원 번호 (예: VOC-1523)</li>
                        <li><strong>정답부서</strong> (또는 correctDepartment, 부서, 담당부서): 정답 부서명</li>
                      </ul>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        data-testid="button-download-answerkey-csv"
                        onClick={() => {
                          const csv = "민원번호,정답부서\nVOC-1523,영업기획처\nVOC-1524,고객경험처";
                          const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(blob);
                          link.download = '정답지_템플릿.csv';
                          link.click();
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 10px", border: "1px solid #86EFAC", borderRadius: 4, background: "#fff", color: "#166534", cursor: "pointer", fontFamily: FF }}
                      >
                        <Download className="h-3 w-3" /> CSV 템플릿 다운로드
                      </button>
                      <button
                        data-testid="button-download-answerkey-json"
                        onClick={() => {
                          const json = [{ "민원번호": "VOC-1523", "정답부서": "영업기획처" }];
                          const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(blob);
                          link.download = '정답지_템플릿.json';
                          link.click();
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 10px", border: "1px solid #86EFAC", borderRadius: 4, background: "#fff", color: "#166534", cursor: "pointer", fontFamily: FF }}
                      >
                        <Download className="h-3 w-3" /> JSON 템플릿 다운로드
                      </button>
                    </div>
                  </div>

                  {/* 오른쪽: 드래그 업로드 영역 */}
                  <div
                    style={{ border: "2px dashed #D1D5DB", borderRadius: 8, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, gap: 10, cursor: "pointer", background: "#FAFAFA" }}
                    onClick={() => document.getElementById('answerkey-file-input')?.click()}
                  >
                    <FileText style={{ width: 36, height: 36, color: "#9CA3AF" }} />
                    <div style={{ fontSize: 13, color: "#6B7280", textAlign: "center", lineHeight: 1.6 }}>
                      파일을 드래그하거나 클릭에서 업로드하세요.<br />
                      <span style={{ fontSize: 12 }}>(.CSV 또는 JSON 파일 / 최대 100MB)</span>
                    </div>
                    {answerKeyFile && (
                      <div style={{ fontSize: 12, color: "#16654E", fontWeight: 500 }}>{answerKeyFile.name}</div>
                    )}
                    <input
                      id="answerkey-file-input"
                      type="file"
                      accept=".csv,.json"
                      style={{ display: "none" }}
                      data-testid="input-answerkey-file"
                      onChange={(e) => setAnswerKeyFile(e.target.files?.[0] || null)}
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (answerKeyFile) {
                          uploadAnswerKeyMutation.mutate();
                        } else {
                          document.getElementById('answerkey-file-input')?.click();
                        }
                      }}
                      disabled={uploadAnswerKeyMutation.isPending}
                      data-testid="button-upload-answerkey"
                      style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 16px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: uploadAnswerKeyMutation.isPending ? 0.6 : 1 }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadAnswerKeyMutation.isPending ? "업로드 중..." : answerKeyFile ? "업로드 시작" : "파일 선택"}
                    </button>
                  </div>
                </div>

                {/* 업로드된 파일 테이블 */}
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 8 }}>업로드된 파일</div>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>파일명</th>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>데이터 수</th>
                        <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 13, color: "#6B7280", fontWeight: 500 }}>업로드 일시</th>
                        <th style={{ width: 40 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {answerKeys && answerKeys.length > 0 ? answerKeys.map((answerKey) => (
                        <tr key={answerKey.id} style={{ borderBottom: "1px solid #F3F4F6" }} data-testid={`answerkey-${answerKey.id}`}>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#111827" }}>{answerKey.name}</td>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#374151" }}>{answerKey.recordCount?.toLocaleString()}건</td>
                          <td style={{ padding: "10px 12px", fontSize: 13, color: "#6B7280" }}>{answerKey.createdAt ? new Date(answerKey.createdAt).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-'}</td>
                          <td style={{ padding: "10px 12px" }}>
                            <button onClick={() => evaluateAnswerKeyMutation.mutate(answerKey.id)} disabled={evaluateAnswerKeyMutation.isPending} data-testid={`button-evaluate-${answerKey.id}`} style={{ fontSize: 11, padding: "3px 8px", border: "1px solid #E5E7EB", borderRadius: 4, background: "#fff", color: "#374151", cursor: "pointer" }}>
                              {evaluateAnswerKeyMutation.isPending ? "평가 중..." : "정확도 평가"}
                            </button>
                          </td>
                        </tr>
                      )) : (
                        <tr><td colSpan={4} style={{ padding: "16px 12px", fontSize: 13, color: "#9CA3AF", textAlign: "center" }}>업로드된 정답지가 없습니다.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </div>
              </Collapsible>

              {/* ─── VOC 답변 데이터 임포트 (아코디언) ─── */}
              <Collapsible open={vocImportOpen} onOpenChange={setVocImportOpen}>
                <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden" }}>
                  <CollapsibleTrigger asChild>
                    <button style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                      <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>VOC 답변 데이터 임포트</span>
                      {vocImportOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
                      <div style={{ paddingTop: 16 }}>
                        <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>실제 민원 답변이 담긴 파일을 RAG 데이터로 등록합니다. LLM이 실제 답변 문장을 참고하여 응답을 생성합니다.</div>

                {/* 필수 항목 + 버튼 */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 24, alignItems: "start", marginBottom: 20 }}>
                  <div style={{ fontSize: 13, color: "#374151", lineHeight: 1.8 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>필수 항목 (Parquet · CSV 공통):</div>
                    <ul style={{ paddingLeft: 16, margin: 0 }}>
                      <li><strong>민원내용</strong>: 민원 질문 (임베딩 벡터 생성에 사용)</li>
                      <li><strong>회신내용</strong>: 실제 담당자 답변 (LLM 응답 생성 참고)</li>
                      <li>선택: 민원담당부서, 민원제목명, 민원유형대분류, 민원유형중분류</li>
                    </ul>
                    <div style={{ fontSize: 12, color: "#6B7280", marginTop: 8 }}>CSV 파일은 UTF-8, EUC-KR, CP949 인코딩 가능합니다.</div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 180 }}>
                    {/* Parquet 버튼 */}
                    <input id="parquet-file-input" type="file" accept=".parquet" style={{ display: "none" }}
                      onChange={(e) => { setParquetFile(e.target.files?.[0] || null); setParquetImportState({ status: 'idle', message: '', percent: 0, imported: 0, failed: 0, total: 0 }); }} />
                    <button
                      onClick={() => {
                        if (parquetFile) { handleParquetImport(); }
                        else { document.getElementById('parquet-file-input')?.click(); }
                      }}
                      disabled={parquetImportState.status === 'running'}
                      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "9px 14px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: parquetImportState.status === 'running' ? 0.6 : 1, whiteSpace: "nowrap" }}
                    >
                      {parquetImportState.status === 'running'
                        ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> 임포트 중...</>
                        : <><Upload className="h-3.5 w-3.5" /> {parquetFile ? `Parquet 등록: ${parquetFile.name.slice(0,10)}…` : "Parquet 데이터 RAG 등록"}</>}
                    </button>
                    {/* CSV 버튼 */}
                    <input id="csv-file-input" type="file" accept=".csv" style={{ display: "none" }}
                      onChange={(e) => { setCsvFile(e.target.files?.[0] || null); setCsvImportState({ status: 'idle', message: '', percent: 0, imported: 0, failed: 0, total: 0 }); }} />
                    <button
                      onClick={() => {
                        if (csvFile) { handleCsvImport(); }
                        else { document.getElementById('csv-file-input')?.click(); }
                      }}
                      disabled={csvImportState.status === 'running'}
                      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "9px 14px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: csvImportState.status === 'running' ? 0.6 : 1, whiteSpace: "nowrap" }}
                    >
                      {csvImportState.status === 'running'
                        ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> 임포트 중...</>
                        : <><Upload className="h-3.5 w-3.5" /> {csvFile ? `CSV 등록: ${csvFile.name.slice(0,10)}…` : "CSV 데이터 RAG 등록"}</>}
                    </button>
                    {/* 서버 CSV 비동기 임포트 버튼 (voc_data_output.csv) */}
                    <button
                      onClick={handleVocCsvDataImport}
                      disabled={vocImportJobState.status === 'running'}
                      title="data/voc_data_output.csv 파일을 서버에서 직접 읽어 백그라운드로 처리합니다"
                      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "9px 14px", background: "#059669", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: vocImportJobState.status === 'running' ? 0.6 : 1, whiteSpace: "nowrap" }}
                    >
                      {vocImportJobState.status === 'running'
                        ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> 백그라운드 처리 중...</>
                        : <><Upload className="h-3.5 w-3.5" /> 서버 CSV 가져오기</>}
                    </button>
                  </div>
                </div>

                {/* 진행 상태 표시 */}
                {(parquetImportState.status !== 'idle' || csvImportState.status !== 'idle' || vocImportJobState.status !== 'idle') && (
                  <div style={{ marginBottom: 16 }}>
                    {parquetImportState.status === 'running' && (
                      <div style={{ marginBottom: 8 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#6B7280", marginBottom: 4 }}>
                          <span>Parquet: {parquetImportState.message}</span><span>{parquetImportState.percent}%</span>
                        </div>
                        <div style={{ background: "#E5E7EB", borderRadius: 4, height: 6 }}>
                          <div style={{ background: "#16654E", height: 6, borderRadius: 4, width: `${parquetImportState.percent}%`, transition: "width 0.3s" }} />
                        </div>
                      </div>
                    )}
                    {parquetImportState.status === 'done' && (
                      <div style={{ padding: "8px 12px", background: "#F0FDF4", borderRadius: 6, fontSize: 12, color: "#166534", marginBottom: 8 }}>
                        ✅ Parquet 임포트 완료: 총 {parquetImportState.total.toLocaleString()}건 중 {parquetImportState.imported.toLocaleString()}건 등록
                      </div>
                    )}
                    {parquetImportState.status === 'error' && (
                      <div style={{ padding: "8px 12px", background: "#FEF2F2", borderRadius: 6, fontSize: 12, color: "#991B1B", marginBottom: 8 }}>오류: {parquetImportState.message}</div>
                    )}
                    {csvImportState.status === 'running' && (
                      <div style={{ marginBottom: 8 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#6B7280", marginBottom: 4 }}>
                          <span>CSV: {csvImportState.message}</span><span>{csvImportState.percent}%</span>
                        </div>
                        <div style={{ background: "#E5E7EB", borderRadius: 4, height: 6 }}>
                          <div style={{ background: "#16654E", height: 6, borderRadius: 4, width: `${csvImportState.percent}%`, transition: "width 0.3s" }} />
                        </div>
                      </div>
                    )}
                    {csvImportState.status === 'done' && (
                      <div style={{ padding: "8px 12px", background: "#F0FDF4", borderRadius: 6, fontSize: 12, color: "#166534", marginBottom: 8 }}>
                        ✅ CSV 임포트 완료: 총 {csvImportState.total.toLocaleString()}건 중 {csvImportState.imported.toLocaleString()}건 등록
                      </div>
                    )}
                    {csvImportState.status === 'error' && (
                      <div style={{ padding: "8px 12px", background: "#FEF2F2", borderRadius: 6, fontSize: 12, color: "#991B1B", marginBottom: 8 }}>오류: {csvImportState.message}</div>
                    )}

                    {/* ─── 영구 백그라운드 잡 진행 배너 ─── */}
                    {vocImportJobState.status === 'running' && (
                      <div style={{ padding: "12px 16px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 8, marginBottom: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                          <Loader2 className="h-4 w-4 animate-spin" style={{ color: "#16654E", flexShrink: 0 }} />
                          <span style={{ fontSize: 13, fontWeight: 600, color: "#1E40AF" }}>서버 CSV 백그라운드 처리 중...</span>
                          <span style={{ fontSize: 12, color: "#3B82F6", marginLeft: "auto" }}>
                            {vocImportJobState.current > 0 ? `${vocImportJobState.current.toLocaleString()} / ${vocImportJobState.total.toLocaleString()}건` : ''}
                            {vocImportJobState.eta ? ` · 예상 ${vocImportJobState.eta}` : ''}
                          </span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#3B82F6", marginBottom: 4 }}>
                          <span>{vocImportJobState.stage}</span>
                          <span>{vocImportJobState.percentage}%{vocImportJobState.speed ? ` · ${vocImportJobState.speed}` : ''}{vocImportJobState.ragAdded ? ` · RAG ${vocImportJobState.ragAdded.toLocaleString()}건` : ''}</span>
                        </div>
                        <div style={{ background: "#DBEAFE", borderRadius: 4, height: 8 }}>
                          <div style={{ background: "#16654E", height: 8, borderRadius: 4, width: `${vocImportJobState.percentage}%`, transition: "width 0.5s ease" }} />
                        </div>
                        <div style={{ fontSize: 11, color: "#6B7280", marginTop: 6 }}>다른 페이지로 이동해도 처리가 계속됩니다. 완료 시 알림이 표시됩니다.</div>
                      </div>
                    )}
                    {vocImportJobState.status === 'completed' && (
                      <div style={{ padding: "10px 14px", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: 8, fontSize: 13, color: "#166534", marginBottom: 8 }}>
                        ✅ 서버 CSV 임포트 완료 — {vocImportJobState.current.toLocaleString()}건 처리
                        {vocImportJobState.ragAdded ? `, RAG ${vocImportJobState.ragAdded.toLocaleString()}건 등록` : ''}
                      </div>
                    )}
                    {vocImportJobState.status === 'failed' && (
                      <div style={{ padding: "10px 14px", background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 8, fontSize: 13, color: "#991B1B", marginBottom: 8 }}>
                        ❌ 서버 CSV 임포트 오류: {vocImportJobState.stage}
                      </div>
                    )}
                  </div>
                )}

                {/* 사전 학습 데이터 RAG 등록 */}
                <div style={{ borderTop: "1px solid #E5E7EB", paddingTop: 16, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#111827", marginBottom: 4 }}>
                      사전 학습 데이터 RAG 등록 (32,366건)
                    </div>
                    <div style={{ fontSize: 13, color: "#6B7280", lineHeight: 1.6 }}>
                      서버에 저장된 AI-PMP VOC 학습 데이터(2024~2025년)를 RAG에 즉시 등록합니다.<br />
                      파일 업로드 없이 버튼 하나로 실행됩니다.
                    </div>
                    {localVocImportState.status === 'running' && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#6B7280", marginBottom: 4 }}>
                          <span>{localVocImportState.message}</span><span>{localVocImportState.percent}%</span>
                        </div>
                        <div style={{ background: "#E5E7EB", borderRadius: 4, height: 6, width: 300 }}>
                          <div style={{ background: "#16654E", height: 6, borderRadius: 4, width: `${localVocImportState.percent}%`, transition: "width 0.3s" }} />
                        </div>
                      </div>
                    )}
                    {localVocImportState.status === 'done' && (
                      <div style={{ marginTop: 8, padding: "6px 10px", background: "#F0FDF4", borderRadius: 6, fontSize: 12, color: "#166534" }}>
                        ✅ 등록 완료: 총 {localVocImportState.total.toLocaleString()}건 중 {localVocImportState.imported.toLocaleString()}건 등록
                      </div>
                    )}
                    {localVocImportState.status === 'error' && (
                      <div style={{ marginTop: 8, padding: "6px 10px", background: "#FEF2F2", borderRadius: 6, fontSize: 12, color: "#991B1B" }}>오류: {localVocImportState.message}</div>
                    )}
                  </div>
                  <button
                    onClick={handleLocalVocImport}
                    disabled={localVocImportState.status === 'running'}
                    style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 6, padding: "9px 14px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: FF, opacity: localVocImportState.status === 'running' ? 0.6 : 1, whiteSpace: "nowrap" }}
                  >
                    {localVocImportState.status === 'running'
                      ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> RAG 등록 중...</>
                      : <><Upload className="h-3.5 w-3.5" /> 사전 학습 데이터 RAG 등록 시작</>}
                  </button>
                </div>

                <div style={{ fontSize: 12, color: "#9CA3AF", marginTop: 16 }}>
                  ※ 임포트 후 AI 응답 생성 시 실제 답변 문장을 참고합니다. 대용량 파일은 수십 분이 소요될 수 있습니다.
                </div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </div>
              </Collapsible>
            </div>
          </TabsContent>

          <TabsContent value="models">
            {/* 모델 추가 모달 */}
            <Dialog open={showAddModelForm} onOpenChange={setShowAddModelForm}>
              <DialogContent style={{ maxWidth: 540, fontFamily: FF, borderRadius: 12, padding: "2rem" }}>
                <DialogHeader>
                  <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>새 언어 모델 추가</DialogTitle>
                </DialogHeader>
                <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>모델명</div>
                      <Input value={newModel.name} onChange={(e) => setNewModel({ ...newModel, name: e.target.value })} placeholder="multilingual-e5-small" data-testid="input-model-name" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                    </div>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>타입</div>
                      <Select value={newModel.type} onValueChange={(v) => setNewModel({ ...newModel, type: v })}>
                        <SelectTrigger data-testid="select-model-type" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ollama">Ollama LLM</SelectItem>
                          <SelectItem value="vllm">vLLM (OpenAI 호환)</SelectItem>
                          <SelectItem value="embedding">Embedding (임베딩)</SelectItem>
                          <SelectItem value="generation">Generation (텍스트 생성)</SelectItem>
                          <SelectItem value="local">Local LLM</SelectItem>
                          <SelectItem value="classification">Classification (분류)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>모델 경로</div>
                    <Input value={newModel.modelPath} onChange={(e) => setNewModel({ ...newModel, modelPath: e.target.value })} placeholder="Xenova/multilingual-e5-small" data-testid="input-model-path" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>설명</div>
                    <Textarea value={newModel.description} onChange={(e) => setNewModel({ ...newModel, description: e.target.value })} placeholder="모델에 대한 설명을 입력하세요" data-testid="textarea-model-description" rows={3} style={{ fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>우선순위</div>
                      <Select value={newModel.priority} onValueChange={(v) => setNewModel({ ...newModel, priority: v })}>
                        <SelectTrigger data-testid="select-model-priority" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="primary">주 모델</SelectItem>
                          <SelectItem value="secondary">보조 모델</SelectItem>
                          <SelectItem value="fallback">대체 모델</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6 }}>실행 순서</div>
                      <Input type="number" min="1" value={newModel.order} onChange={(e) => setNewModel({ ...newModel, order: e.target.value })} placeholder="1" data-testid="input-model-order" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                    </div>
                  </div>
                </div>
                <DialogFooter>
                  <button onClick={() => setShowAddModelForm(false)} style={{ padding: "8px 16px", border: "1px solid #E5E7EB", borderRadius: 6, fontSize: 14, background: "#fff", color: "#374151", cursor: "pointer", fontFamily: FF }}>취소</button>
                  <button
                    onClick={() => { createModelMutation.mutate(); setShowAddModelForm(false); }}
                    disabled={createModelMutation.isPending || !newModel.name || !newModel.modelPath}
                    data-testid="button-add-model"
                    style={{ padding: "8px 18px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF, opacity: (createModelMutation.isPending || !newModel.name || !newModel.modelPath) ? 0.6 : 1 }}
                  >
                    {createModelMutation.isPending ? "추가 중..." : "모델 추가"}
                  </button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <div style={{ fontFamily: FF }}>
              <ExternalLlmDialog open={showExternalLlmDialog} onOpenChange={setShowExternalLlmDialog} />
              {/* 헤더 */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>등록된 언어 모델</div>
                  <div style={{ fontSize: 13, color: "#6B7280" }}>시스템에 등록된 모든 언어 모델의 목록입니다.</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
                  <button
                    onClick={() => setShowExternalLlmDialog(true)}
                    data-testid="button-external-llm"
                    style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 14px", background: "#fff", color: "#374151", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer", fontFamily: FF, whiteSpace: "nowrap" }}
                  >
                    <Network className="h-4 w-4" /> 외부 LLM 연계
                  </button>
                  <button
                    onClick={() => setShowAddModelForm(true)}
                    data-testid="button-toggle-add-model"
                    style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 16px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: "pointer", fontFamily: FF, whiteSpace: "nowrap" }}
                  >
                    <Plus className="h-4 w-4" /> 모델 추가
                  </button>
                </div>
              </div>

              {/* 모델 카드 그리드 */}
              {modelsLoading ? (
                <div style={{ textAlign: "center", padding: "32px 0", color: "#6B7280", fontSize: 13 }}>로딩 중...</div>
              ) : models && models.length > 0 ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
                  {models.map((model) => {
                    const priorityInfo = (() => {
                      switch (model.priority) {
                        case 'primary': return { label: '주 모델', badgeBg: '#EFF6FF', badgeColor: '#104C3B', badgeBorder: '#BFDBFE' };
                        case 'secondary': return { label: '보조 모델', badgeBg: '#F3F4F6', badgeColor: '#6B7280', badgeBorder: '#E5E7EB' };
                        case 'fallback': return { label: '대체 모델', badgeBg: '#FFFBEB', badgeColor: '#D97706', badgeBorder: '#FDE68A' };
                        default: return { label: '일반 모델', badgeBg: '#F3F4F6', badgeColor: '#6B7280', badgeBorder: '#E5E7EB' };
                      }
                    })();
                    const typeLabel = model.type === 'embedding' ? '임베딩' : model.type === 'ollama' ? 'Ollama LLM' : model.type === 'vllm' ? 'vLLM' : model.type === 'generation' ? '텍스트 생성' : model.type === 'local' ? 'Local LLM' : '분류';
                    const isOllama = model.type === 'ollama' || model.type === 'vllm';
                    const cfg = (model.config as any) || {};
                    return (
                      <div key={model.id} data-testid={`model-${model.id}`}
                        style={{ border: "1px solid #E5E7EB", borderRadius: 8, padding: 20, background: "#fff", display: "flex", flexDirection: "column", gap: 10, position: "relative" }}
                      >
                        {/* 배지 + 토글 */}
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <div style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: priorityInfo.badgeBg, color: priorityInfo.badgeColor, border: `1px solid ${priorityInfo.badgeBorder}` }}>
                            {priorityInfo.label}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <Switch
                              id={`active-${model.id}`}
                              checked={model.isActive === "true"}
                              onCheckedChange={(checked) => updateModelMutation.mutate({ id: model.id, isActive: checked ? "true" : "false" })}
                              data-testid={`switch-active-${model.id}`}
                            />
                            <span style={{ fontSize: 12, fontWeight: 600, color: model.isActive === "true" ? "#16654E" : "#9CA3AF" }}>
                              {model.isActive === "true" ? "ON" : "OFF"}
                            </span>
                          </div>
                        </div>

                        {/* 모델명 */}
                        <div style={{ fontSize: 15, fontWeight: 700, color: "#111827", lineHeight: 1.3 }}>{model.name}</div>

                        {/* 태그 */}
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 11, padding: "2px 8px", border: "1px solid #E5E7EB", borderRadius: 4, color: "#6B7280", background: "#F9FAFB" }}>{typeLabel}</span>
                          {model.order && (
                            <span style={{ fontSize: 11, padding: "2px 8px", border: "1px solid #E5E7EB", borderRadius: 4, color: "#6B7280", background: "#F9FAFB" }}>순서 #{model.order}</span>
                          )}
                        </div>

                        {/* 정보 행 */}
                        <div style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 3 }}>
                          {isOllama ? (
                            <>
                              <div style={{ display: "flex", gap: 8 }}>
                                <span style={{ color: "#9CA3AF", minWidth: 40 }}>모델</span>
                                <span style={{ color: "#374151" }}>{model.modelPath}</span>
                              </div>
                              {cfg.host && (
                                <div style={{ display: "flex", gap: 8 }}>
                                  <span style={{ color: "#9CA3AF", minWidth: 40 }}>호스트</span>
                                  <span style={{ color: "#16654E" }}>{cfg.host}</span>
                                </div>
                              )}
                              {cfg.ramRequired && (
                                <div style={{ display: "flex", gap: 8 }}>
                                  <span style={{ color: "#9CA3AF", minWidth: 40 }}>필요 RAM</span>
                                  <span style={{ color: "#374151" }}>{cfg.ramRequired}{cfg.note ? ` · ${cfg.note}` : ''}</span>
                                </div>
                              )}
                            </>
                          ) : (
                            <div style={{ display: "flex", gap: 8 }}>
                              <span style={{ color: "#9CA3AF", minWidth: 40 }}>경로</span>
                              <span style={{ color: "#374151", wordBreak: "break-all" }}>{model.modelPath}</span>
                            </div>
                          )}
                        </div>

                        {/* 설명 */}
                        {model.description && (
                          <div style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.6, whiteSpace: "pre-line" }}>{model.description}</div>
                        )}

                        {/* 삭제 */}
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8, marginTop: 4 }}>
                          <TestSavedLlmButton modelId={model.id} />
                          <button
                            onClick={() => deleteModelMutation.mutate(model.id)}
                            data-testid={`button-delete-${model.id}`}
                            style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: "#D1D5DB" }}
                            title="삭제"
                          >
                            <Trash2 style={{ width: 15, height: 15 }} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ textAlign: "center", padding: "40px 0", color: "#9CA3AF", fontSize: 13 }}>등록된 모델이 없습니다.</div>
              )}
            </div>

            {/* 기존 Card 래퍼 — 더미 (이하 코드 삭제됨, 아래 닫는 태그와 맞추기 위함) */}
            <Card style={{ display: "none" }}>
              <CardHeader>
                <CardTitle>등록된 언어 모델</CardTitle>
                <CardDescription>시스템에 등록된 모든 언어 모델의 목록입니다.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {modelsLoading ? (
                  <p className="text-center text-gray-500">로딩 중...</p>
                ) : models && models.length > 0 ? (
                  <div className="space-y-3">
                    {models.map((model) => {
                      const getPriorityStyle = (priority: string) => {
                        switch(priority) {
                          case 'primary':
                            return {
                              border: 'border-l-4 border-blue-500',
                              bg: 'bg-blue-50 dark:bg-blue-950/30',
                              badge: 'bg-blue-600 text-white',
                              label: '주 모델'
                            };
                          case 'secondary':
                            return {
                              border: 'border-l-4 border-gray-400',
                              bg: 'bg-gray-50 dark:bg-gray-800',
                              badge: 'bg-gray-500 text-white',
                              label: '보조 모델'
                            };
                          case 'fallback':
                            return {
                              border: 'border-l-4 border-amber-500',
                              bg: 'bg-amber-50 dark:bg-amber-950/30',
                              badge: 'bg-amber-600 text-white',
                              label: '대체 모델'
                            };
                          default:
                            return {
                              border: 'border-l-4 border-gray-300',
                              bg: 'bg-gray-50 dark:bg-gray-800',
                              badge: 'bg-gray-400 text-white',
                              label: '일반 모델'
                            };
                        }
                      };
                      
                      const style = getPriorityStyle(model.priority || '');
                      
                      return (
                        <div
                          key={model.id}
                          className={`flex items-center justify-between p-4 rounded-lg ${style.border} ${style.bg}`}
                          data-testid={`model-${model.id}`}
                        >
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <h3 className="font-semibold text-gray-900 dark:text-gray-100">{model.name}</h3>
                              {model.priority && (
                                <span className={`text-xs font-medium px-2.5 py-0.5 rounded ${style.badge}`}>
                                  {style.label}
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-gray-600 dark:text-gray-400">
                              타입: {
                                model.type === 'embedding' ? '임베딩' :
                                model.type === 'generation' ? '텍스트 생성 (폴백)' :
                                model.type === 'ollama' ? 'Ollama LLM' :
                                model.type === 'vllm' ? 'vLLM (OpenAI 호환)' :
                                model.type === 'local' ? '로컬 LLM' :
                                '분류'
                              }
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">
                              {(model.type === 'ollama' || model.type === 'vllm' || model.type === 'local') ? '모델' : '경로'}: {model.modelPath}
                            </p>
                            {(model.type === 'ollama' || model.type === 'vllm') && (model.config as any)?.host && (
                              <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                                호스트: {(model.config as any).host}
                                {(model.type === 'vllm') && model.isActive !== 'true' && (
                                  <span className="ml-2 text-amber-600 dark:text-amber-400">(VLLM_HOST 환경변수 설정 필요)</span>
                                )}
                              </p>
                            )}
                            {(model.config as any)?.ramRequired && (
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                필요 RAM: {(model.config as any).ramRequired}
                                {(model.config as any)?.note && ` · ${(model.config as any).note}`}
                              </p>
                            )}
                            {model.description && (
                              <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
                                {model.description}
                              </p>
                            )}
                            {model.order && (
                              <div className="mt-2">
                                <span className="text-xs bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 px-2 py-1 rounded border border-gray-200 dark:border-gray-600">
                                  실행 순서: {model.order}
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="flex items-center gap-2">
                              <Label 
                                htmlFor={`active-${model.id}`} 
                                className={`text-sm ${model.isActive === "true" ? "text-foreground" : "text-muted-foreground"}`}
                              >
                                활성
                              </Label>
                              <Switch
                                id={`active-${model.id}`}
                                checked={model.isActive === "true"}
                                onCheckedChange={(checked) =>
                                  updateModelMutation.mutate({
                                    id: model.id,
                                    isActive: checked ? "true" : "false",
                                  })
                                }
                                data-testid={`switch-active-${model.id}`}
                              />
                            </div>
                            <Button
                              variant="destructive"
                              size="icon"
                              onClick={() => deleteModelMutation.mutate(model.id)}
                              data-testid={`button-delete-${model.id}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-center text-gray-500">등록된 모델이 없습니다.</p>
                )}

                <div className="border-t dark:border-gray-700 pt-4 mt-4">
                  <Button
                    onClick={() => setShowAddModelForm(!showAddModelForm)}
                    variant="outline"
                    className="w-full"
                    data-testid="button-toggle-add-model"
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    {showAddModelForm ? "모델 추가 취소" : "모델 추가"}
                  </Button>

                  {showAddModelForm && (
                    <div className="mt-4 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg space-y-4 border border-gray-200 dark:border-gray-700">
                      <h3 className="font-semibold text-lg">새 언어 모델 추가</h3>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="model-name">모델명</Label>
                          <Input
                            id="model-name"
                            value={newModel.name}
                            onChange={(e) => setNewModel({ ...newModel, name: e.target.value })}
                            placeholder="multilingual-e5-small"
                            data-testid="input-model-name"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="model-type">타입</Label>
                          <Select
                            value={newModel.type}
                            onValueChange={(value) => setNewModel({ ...newModel, type: value })}
                          >
                            <SelectTrigger data-testid="select-model-type">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ollama">Ollama LLM</SelectItem>
                              <SelectItem value="vllm">vLLM (OpenAI 호환)</SelectItem>
                              <SelectItem value="embedding">Embedding (임베딩)</SelectItem>
                              <SelectItem value="generation">Generation (텍스트 생성)</SelectItem>
                              <SelectItem value="local">Local LLM</SelectItem>
                              <SelectItem value="classification">Classification (분류)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="model-path">모델 경로</Label>
                        <Input
                          id="model-path"
                          value={newModel.modelPath}
                          onChange={(e) => setNewModel({ ...newModel, modelPath: e.target.value })}
                          placeholder="Xenova/multilingual-e5-small"
                          data-testid="input-model-path"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="model-description">설명</Label>
                        <Textarea
                          id="model-description"
                          value={newModel.description}
                          onChange={(e) => setNewModel({ ...newModel, description: e.target.value })}
                          placeholder="모델에 대한 설명을 입력하세요"
                          data-testid="textarea-model-description"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="model-priority">우선순위</Label>
                          <Select
                            value={newModel.priority}
                            onValueChange={(value) => setNewModel({ ...newModel, priority: value })}
                          >
                            <SelectTrigger data-testid="select-model-priority">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="primary">Primary (주 모델)</SelectItem>
                              <SelectItem value="secondary">Secondary (보조 모델)</SelectItem>
                              <SelectItem value="fallback">Fallback (대체 모델)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="model-order">실행 순서</Label>
                          <Input
                            id="model-order"
                            type="number"
                            min="1"
                            step="1"
                            value={newModel.order}
                            onChange={(e) => setNewModel({ ...newModel, order: e.target.value })}
                            placeholder="1"
                            data-testid="input-model-order"
                          />
                        </div>
                      </div>
                      <Button
                        onClick={() => {
                          createModelMutation.mutate();
                          setShowAddModelForm(false);
                        }}
                        disabled={createModelMutation.isPending || !newModel.name || !newModel.modelPath}
                        className="w-full"
                        data-testid="button-add-model"
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        {createModelMutation.isPending ? "추가 중..." : "모델 추가"}
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="templates" className="space-y-4">
            {activeTab === "templates" && (
              <Suspense fallback={<AdminTabLoadingFallback />}>
                <ResponseTemplateManagement />
              </Suspense>
            )}
          </TabsContent>

          <TabsContent value="categories" className="space-y-4">
            {activeTab === "categories" && (
              <Suspense fallback={<AdminTabLoadingFallback />}>
                <CategoryCodeManagement />
              </Suspense>
            )}
          </TabsContent>

          <TabsContent value="integration" className="space-y-4">
            <IntegrationMonitoringCard />
            
            {/* 외부 시스템 연계 설정 — Dialog + 테이블 */}
            <Dialog open={showAddIntegrationForm} onOpenChange={(open) => { if (!open) setShowAddIntegrationForm(false); }}>
              <DialogContent style={{ maxWidth: 560, fontFamily: FF, borderRadius: 12, padding: "2rem" }}>
                <DialogHeader>
                  <DialogTitle style={{ fontFamily: FF, fontSize: 19 }}>연계 설정 추가</DialogTitle>
                </DialogHeader>
                <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
                  {/* 연계 이름 */}
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>연계 이름</div>
                    <Input
                      value={newIntegration.name}
                      onChange={(e) => setNewIntegration({ ...newIntegration, name: e.target.value })}
                      placeholder="예: Metabase 민원 데이터"
                      data-testid="input-integration-name"
                      style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }}
                    />
                  </div>
                  {/* 연계 타입 */}
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>연계 타입</div>
                    <Select value={newIntegration.type} onValueChange={(value: "api" | "database") => setNewIntegration({ ...newIntegration, type: value })}>
                      <SelectTrigger data-testid="select-integration-type" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="api">API 연계 (Metabase, REST, GraphQL)</SelectItem>
                        <SelectItem value="database">데이터베이스 연계</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {/* API 설정 */}
                  {newIntegration.type === "api" ? (
                    <div style={{ background: "#F0F7FF", border: "1px solid #BFDBFE", borderRadius: 6, padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#104C3B", fontFamily: FF }}>API 연계 설정</div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>API 타입</div>
                          <Select value={newIntegration.config.apiType} onValueChange={(v) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, apiType: v } })}>
                            <SelectTrigger data-testid="select-api-type" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="rest">REST API</SelectItem>
                              <SelectItem value="graphql">GraphQL</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>HTTP 메서드</div>
                          <Select value={newIntegration.config.method} onValueChange={(v) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, method: v } })}>
                            <SelectTrigger data-testid="select-api-method" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="GET">GET</SelectItem>
                              <SelectItem value="POST">POST</SelectItem>
                              <SelectItem value="PUT">PUT</SelectItem>
                              <SelectItem value="DELETE">DELETE</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>API URL</div>
                        <Input value={newIntegration.config.url} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, url: e.target.value } })} placeholder="예: http://metabase.example.com/api/public/card/abc123" data-testid="input-api-url" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                        <div style={{ fontSize: 12, color: "#16654E", marginTop: 4, fontFamily: FF }}>Metabase 공유 링크: 설정 → 공유 및 임베딩 → 공개 링크에서 생성</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>인증 방식</div>
                        <Select value={newIntegration.config.authType} onValueChange={(v) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, authType: v } })}>
                          <SelectTrigger data-testid="select-auth-type" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">없음 (공개 API)</SelectItem>
                            <SelectItem value="bearer">Bearer Token</SelectItem>
                            <SelectItem value="apikey">API Key</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  ) : (
                    <div style={{ background: "#F0FDF4", border: "1px solid #A7F3D0", borderRadius: 6, padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "#065F46", fontFamily: FF }}>데이터베이스 연계 설정</div>
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>DB 타입</div>
                        <Select value={newIntegration.config.dbType} onValueChange={(v) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, dbType: v } })}>
                          <SelectTrigger data-testid="select-db-type" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff" }}><SelectValue /></SelectTrigger>
                          <SelectContent>{DB_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>호스트</div>
                          <Input value={newIntegration.config.host} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, host: e.target.value } })} placeholder="localhost" data-testid="input-db-host" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                        </div>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>포트</div>
                          <Input value={newIntegration.config.port} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, port: e.target.value } })} placeholder="5432" data-testid="input-db-port" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>데이터베이스명</div>
                        <Input value={newIntegration.config.database} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, database: e.target.value } })} placeholder="petition_db" data-testid="input-db-name" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>사용자명</div>
                          <Input value={newIntegration.config.username} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, username: e.target.value } })} placeholder="admin" data-testid="input-db-username" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                        </div>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#374151", marginBottom: 6, fontFamily: FF }}>비밀번호</div>
                          <Input type="password" value={newIntegration.config.password} onChange={(e) => setNewIntegration({ ...newIntegration, config: { ...newIntegration.config, password: e.target.value } })} placeholder="••••••••" data-testid="input-db-password" style={{ height: 40, fontSize: 14, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6 }} />
                        </div>
                      </div>
                    </div>
                  )}
                  {/* 버튼 */}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                    <button onClick={() => setShowAddIntegrationForm(false)} style={{ padding: "8px 16px", border: "1px solid #E5E7EB", borderRadius: 6, fontSize: 14, background: "#fff", color: "#374151", cursor: "pointer", fontFamily: FF }}>취소</button>
                    <button
                      onClick={() => { createIntegrationMutation.mutate(); setShowAddIntegrationForm(false); }}
                      disabled={createIntegrationMutation.isPending || !newIntegration.name}
                      data-testid="button-add-integration"
                      style={{ padding: "8px 18px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF, opacity: (createIntegrationMutation.isPending || !newIntegration.name) ? 0.6 : 1 }}
                    >
                      {createIntegrationMutation.isPending ? "추가 중..." : "연계 설정 추가"}
                    </button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            <div style={{ fontFamily: FF }}>
              {/* 헤더 */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 4 }}>외부 시스템 연계 설정</div>
                  <div style={{ fontSize: 13, color: "#6B7280" }}>외부 시스템(Metabase, API, 데이터베이스)과 연계하여 민원 데이터를 수집합니다.</div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddIntegrationForm(true)}
                  data-testid="button-toggle-add-integration"
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 40, padding: "0 18px", flexShrink: 0, backgroundColor: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF }}
                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
                >
                  <Plus style={{ width: 15, height: 15 }} />
                  연계 설정 추가
                </button>
              </div>

              {/* 테이블 카드 */}
              <div style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, padding: 24 }}>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: FF }}>
                    <colgroup>
                      <col style={{ width: "22%" }} />
                      <col style={{ width: "12%" }} />
                      <col style={{ width: "10%" }} />
                      <col style={{ width: "36%" }} />
                      <col style={{ width: "20%" }} />
                    </colgroup>
                    <thead>
                      <tr style={{ backgroundColor: "#F9FAFB", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}>
                        {["연계 이름", "타입", "상태", "설정 정보", ""].map((h, i) => (
                          <th key={i} style={{ padding: "12px 10px", fontSize: 14, fontWeight: 600, color: "#6B7280", textAlign: i < 4 ? "left" : "center", whiteSpace: "nowrap" }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(!integrationSettings || integrationSettings.length === 0) && (
                        <tr>
                          <td colSpan={5} style={{ padding: "60px 0", textAlign: "center", fontSize: 14, color: "#9CA3AF" }}>
                            등록된 연계 설정이 없습니다. 연계 설정 추가 버튼으로 새 연계를 등록하세요.
                          </td>
                        </tr>
                      )}
                      {integrationSettings && integrationSettings.map((setting: any) => {
                        const isAPI = setting.type === "api";
                        const cfg = setting.config || {};
                        const infoText = isAPI
                          ? (cfg.url ? `${(cfg.apiType || "REST").toUpperCase()} · ${cfg.url}` : "URL 미설정")
                          : (cfg.host ? `${(cfg.dbType || "DB").toUpperCase()} · ${cfg.host}:${cfg.port || "5432"} / ${cfg.database || "-"}` : "호스트 미설정");
                        return (
                          <tr
                            key={setting.id}
                            data-testid={`integration-${setting.id}`}
                            style={{ borderBottom: "1px solid #F3F4F6", backgroundColor: "transparent", transition: "background 0.1s" }}
                            onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                            onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
                          >
                            <td style={{ padding: "13px 10px" }}>
                              <div style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>{setting.name}</div>
                              {setting.description && <div style={{ fontSize: 12, color: "#9CA3AF", marginTop: 2 }}>{setting.description}</div>}
                            </td>
                            <td style={{ padding: "13px 10px" }}>
                              <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: isAPI ? "#EFF6FF" : "#F0FDF4", color: isAPI ? "#104C3B" : "#065F46", border: isAPI ? "1px solid #BFDBFE" : "1px solid #A7F3D0" }}>
                                {isAPI ? "API 연계" : "DB 연계"}
                              </span>
                            </td>
                            <td style={{ padding: "13px 10px" }}>
                              <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: setting.isActive === "true" ? "#D1FAE5" : "#F3F4F6", color: setting.isActive === "true" ? "#059669" : "#6B7280", border: setting.isActive === "true" ? "1px solid #6EE7B7" : "1px solid #E5E7EB" }}>
                                {setting.isActive === "true" ? "활성" : "비활성"}
                              </span>
                            </td>
                            <td style={{ padding: "13px 10px", fontSize: 13, color: "#6B7280", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 0 }}>
                              {infoText}
                            </td>
                            <td style={{ padding: "13px 8px", textAlign: "center" }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                                <button
                                  type="button"
                                  onClick={() => testIntegrationMutation.mutate(setting.id)}
                                  disabled={testIntegrationMutation.isPending}
                                  data-testid={`button-test-${setting.id}`}
                                  style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "5px 10px", fontSize: 12, fontWeight: 500, border: "1px solid #E5E7EB", borderRadius: 5, background: "#fff", color: "#374151", cursor: "pointer", fontFamily: FF }}
                                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.borderColor = "#16654E")}
                                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.borderColor = "#E5E7EB")}
                                >
                                  <Network style={{ width: 13, height: 13 }} />테스트
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteIntegrationMutation.mutate(setting.id)}
                                  data-testid={`button-delete-${setting.id}`}
                                  style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: "#6B7280", display: "flex", alignItems: "center" }}
                                  onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = "#DC2626")}
                                  onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = "#6B7280")}
                                >
                                  <Trash2 style={{ width: 15, height: 15 }} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="quality" className="space-y-4">
            {/* 페이지 헤더 */}
            <div style={{ fontFamily: FF }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: "#111827", marginBottom: 4 }}>학습 데이터 품질 관리</div>
              <div style={{ fontSize: 13, color: "#6B7280" }}>AI 모델 학습 데이터의 이상치를 자동 탐지하고 데이터 품질을 개선합니다.</div>
            </div>

            {/* 이상치 자동 탐지 카드 */}
            <Collapsible open={outlierOpen} onOpenChange={setOutlierOpen}>
              <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", overflow: "hidden", fontFamily: FF }}>
                <CollapsibleTrigger asChild>
                  <button style={{
                    width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
                    padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left",
                  }}>
                    <span style={{ fontSize: 16, fontWeight: 600, color: "#111827" }}>이상치 자동 탐지</span>
                    {outlierOpen ? <ChevronUp className="h-4 w-4 text-gray-500" /> : <ChevronDown className="h-4 w-4 text-gray-500" />}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div style={{ padding: "0 24px 24px", borderTop: "1px solid #F3F4F6" }}>
                    {/* 탐지 버튼 + 타임스탬프 */}
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginTop: 20, marginBottom: 20 }}>
                      <div style={{ fontSize: 12, color: "#9CA3AF" }}>
                        마지막 업데이트 {new Date().toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiRequest("POST", "/api/admin/detect-outliers");
                          const data = await res.json();
                          refetchQuality();
                          toast({ title: "이상치 탐지 완료", description: `${data.outliers?.length || 0}개의 이상치가 탐지되었습니다.` });
                        }}
                        data-testid="button-detect-outliers"
                        style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 40, padding: "0 18px", backgroundColor: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: FF, flexShrink: 0 }}
                        onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
                        onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#16654E")}
                      >
                        <AlertCircle style={{ width: 15, height: 15 }} />
                        이상치 자동 탐지
                      </button>
                    </div>

                    {/* 사용법 아코디언 */}
                    <div style={{ border: "1px solid #E5E7EB", borderRadius: 6, overflow: "hidden" }}>
                      <button
                        type="button"
                        onClick={() => setQualityAccordionOpen(!qualityAccordionOpen)}
                        style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", background: "#F9FAFB", border: "none", cursor: "pointer", fontFamily: FF, fontSize: 14, fontWeight: 500, color: "#374151" }}
                      >
                        <span>데이터 품질 이상치 탐지 사용법</span>
                        {qualityAccordionOpen
                          ? <ChevronUp style={{ width: 18, height: 18, color: "#6B7280" }} />
                          : <ChevronDown style={{ width: 18, height: 18, color: "#6B7280" }} />}
                      </button>
                      {qualityAccordionOpen && (
                        <div style={{ padding: "16px 20px 20px", borderTop: "1px solid #E5E7EB", background: "#F9FAFB" }}>
                          {/* 3단계 스텝 */}
                          <div style={{ position: "relative", display: "flex", marginBottom: 20 }}>
                            <div style={{ position: "absolute", top: 11, left: 11, right: "calc(33.33% - 11px)", height: 2, background: "#16654E", zIndex: 0 }} />
                            {([
                              { step: "1단계", title: "자동 이상치 탐지", items: ['아래 "이상치 자동 탐지" 버튼을 클릭합니다.', "시스템이 Z-score, 특수문자 비율, 반복 문자 패턴 등을 분석합니다.", '탐지된 이상치는 자동으로 "학습 제외" 상태로 표시됩니다.'] },
                              { step: "2단계", title: "데이터 품질 현황 확인", items: ["전체 피드백 수, 이상치 수, 승인/대기/거부 상태를 확인합니다.", "데이터 품질 점수(0~100점)를 확인합니다."] },
                              { step: "3단계", title: "수동 관리", items: ["개별 피드백의 이상치 여부를 수동으로 표시/해제할 수 있습니다.", "필요시 이상치를 완전히 삭제할 수 있습니다."] },
                            ] as const).map(({ step, title, items }) => (
                              <div key={step} style={{ flex: 1, position: "relative", zIndex: 1, display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                                <div style={{ width: 22, height: 22, borderRadius: "50%", background: "#16654E", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 8, flexShrink: 0 }}>
                                  <Check style={{ width: 13, height: 13, color: "#fff" }} />
                                </div>
                                <div style={{ fontSize: 12, color: "#9CA3AF", marginBottom: 2 }}>{step}</div>
                                <div style={{ fontSize: 14, fontWeight: 700, color: "#16654E", marginBottom: 8 }}>{title}</div>
                                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "#374151", lineHeight: 1.7, listStyleType: "disc" }}>
                                  {items.map((item, i) => <li key={i}>{item}</li>)}
                                </ul>
                              </div>
                            ))}
                          </div>
                          {/* 주의사항 */}
                          <div style={{ background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 6, padding: "12px 16px" }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "#92400E", marginBottom: 6 }}>⚠ 주의사항</div>
                            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "#92400E", lineHeight: 1.7, listStyleType: "disc" }}>
                              <li>이상치로 표시된 데이터는 자동으로 AI 학습에서 제외됩니다.</li>
                              <li>삭제된 데이터는 복구할 수 없으니 신중하게 처리하세요.</li>
                              <li>정기적으로 데이터 품질을 점검하여 학습 정확도를 유지하세요.</li>
                            </ul>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 전체 데이터 품질 현황 */}
                    <div style={{ marginTop: 24 }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: "#111827", marginBottom: 12 }}>전체 데이터 품질 현황</div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                        {([
                          { label: "전체 피드백", value: trainingQuality?.totalFeedbacks ?? 0, color: "#111827" },
                          { label: "이상치 수",   value: trainingQuality?.outlierCount    ?? 0, color: "#DC2626" },
                          { label: "품질 점수",   value: trainingQuality?.qualityScore    ?? 0, color: "#16654E" },
                        ] as const).map(({ label, value, color }) => (
                          <div key={label} style={{ background: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 8, padding: "20px 24px", textAlign: "center" }}>
                            <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 8 }}>{label}</div>
                            <div style={{ fontSize: 32, fontWeight: 700, color }}>{value}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 학습 검토 상태별 분포 */}
                    <div style={{ marginTop: 24 }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: "#111827", marginBottom: 12 }}>학습 검토 상태별 분포</div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                        {([
                          { label: "대기 중", value: trainingQuality?.pendingCount   ?? 0, color: "#111827" },
                          { label: "거부됨",  value: trainingQuality?.rejectedCount  ?? 0, color: "#DC2626" },
                          { label: "승인됨",  value: trainingQuality?.approvedCount  ?? 0, color: "#16654E" },
                        ] as const).map(({ label, value, color }) => (
                          <div key={label} style={{ background: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 8, padding: "20px 24px", textAlign: "center" }}>
                            <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 8 }}>{label}</div>
                            <div style={{ fontSize: 32, fontWeight: 700, color }}>{value}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>

            {/* AI 답변 만족도 통계 */}
            <SatisfactionStatisticsCard />
          </TabsContent>

          <TabsContent value="deadlineExtensions" className="space-y-4">
            <DeadlineExtensionManagement />
          </TabsContent>

          <TabsContent value="csvPetition" className="space-y-4">
            <CsvPetitionUpload />
          </TabsContent>

          <TabsContent value="license">
            {(() => {
              const maskKey = (key: string) => {
                if (!key || key.length <= 8) return key;
                const first = key.substring(0, 4);
                const last = key.slice(-4);
                return `${first}-****-****-****-${last}`;
              };
              const getLicenseStatus = (license: License) => {
                const now = new Date();
                const expired = license.expiresAt && new Date(license.expiresAt) < now;
                if (expired) return { label: "만료", bg: "#F3F4F6", color: "#6B7280", border: "#E5E7EB" };
                if (license.isActive === "true") return { label: "활성", bg: "#EFF6FF", color: "#104C3B", border: "#BFDBFE" };
                return { label: "비활성", bg: "#FFFBEB", color: "#D97706", border: "#FDE68A" };
              };
              const getLicenseTypeInfo = (type: string) => {
                if (type === "enterprise") return { label: "Enterprise (GPU)", bg: "#EFF6FF", color: "#104C3B" };
                if (type === "lite") return { label: "Lite (CPU)", bg: "#F3F4F6", color: "#6B7280" };
                return { label: "평가판", bg: "#FFFBEB", color: "#D97706" };
              };
              return (
                <div style={{ fontFamily: FF }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 20 }}>라이선스 관리</div>

                  {/* 통합 카드: 새 라이선스 등록 + 목록 */}
                  <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, background: "#fff", padding: 24 }}>
                    {/* 새 라이선스 등록 */}
                    <div style={{ fontSize: 16, fontWeight: 600, color: "#111827", marginBottom: 12 }}>새 라이선스 등록</div>
                    <div style={{ display: "flex", gap: 10, marginBottom: 28 }}>
                      <Input
                        id="license-key"
                        type="text"
                        placeholder="라이선스 키를 입력하세요"
                        value={licenseKey}
                        onChange={(e) => setLicenseKey(e.target.value)}
                        data-testid="input-license-key"
                        style={{ flex: 1, fontFamily: FF, fontSize: 14, borderRadius: 6, border: "1px solid #D1D5DB" }}
                      />
                      <button
                        onClick={() => activateLicenseMutation.mutate()}
                        disabled={!licenseKey || activateLicenseMutation.isPending}
                        data-testid="button-activate-license"
                        style={{ padding: "9px 18px", background: "#16654E", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 500, cursor: !licenseKey || activateLicenseMutation.isPending ? "not-allowed" : "pointer", opacity: !licenseKey || activateLicenseMutation.isPending ? 0.6 : 1, whiteSpace: "nowrap", fontFamily: FF, display: "flex", alignItems: "center", gap: 6 }}
                      >
                        {activateLicenseMutation.isPending ? <><Loader2 style={{ width: 14, height: 14 }} className="animate-spin" />등록 중...</> : "라이선스 등록"}
                      </button>
                    </div>

                    {/* 등록된 라이선스 목록 */}
                    <div style={{ fontSize: 16, fontWeight: 600, color: "#111827", marginBottom: 12 }}>등록된 라이선스 목록</div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                          {["상태", "라이선스 종류", "기관명", "만료일", "등록일", ""].map((h, i) => (
                            <th key={i} style={{ padding: "8px 12px", textAlign: "left", fontSize: 12, fontWeight: 600, color: "#6B7280" }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {allLicenses && allLicenses.length > 0 ? allLicenses.map((license) => {
                          const status = getLicenseStatus(license);
                          const typeInfo = getLicenseTypeInfo(license.licenseType);
                          const isActive = license.isActive === "true" && !(license.expiresAt && new Date(license.expiresAt) < new Date());
                          return (
                            <tr key={license.id}
                              data-testid={`license-item-${license.id}`}
                              style={{ borderBottom: "1px solid #F3F4F6", borderLeft: isActive ? "3px solid #16654E" : "3px solid transparent" }}
                            >
                              <td style={{ padding: "12px 12px" }}>
                                <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 8px", borderRadius: 4, background: status.bg, color: status.color, border: `1px solid ${status.border}` }}>
                                  {status.label}
                                </span>
                              </td>
                              <td style={{ padding: "12px 12px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 8px", borderRadius: 4, background: typeInfo.bg, color: typeInfo.color }}>{typeInfo.label}</span>
                                  <span style={{ fontFamily: "monospace", color: "#374151", fontSize: 12 }}>
                                    {showLicenseKeys[license.id] ? license.licenseKey : maskKey(license.licenseKey)}
                                  </span>
                                  <button
                                    onClick={() => setShowLicenseKeys(prev => ({ ...prev, [license.id]: !prev[license.id] }))}
                                    style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", padding: 2, display: "flex", alignItems: "center" }}
                                    title={showLicenseKeys[license.id] ? "숨기기" : "키 보기"}
                                  >
                                    {showLicenseKeys[license.id] ? <EyeOff style={{ width: 14, height: 14 }} /> : <Eye style={{ width: 14, height: 14 }} />}
                                  </button>
                                </div>
                              </td>
                              <td style={{ padding: "12px 12px", color: "#374151" }}>{license.organizationName || "-"}</td>
                              <td style={{ padding: "12px 12px", color: "#374151" }}>
                                {license.expiresAt ? new Date(license.expiresAt).toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\. /g, ".").replace(/\.$/, "") : "-"}
                              </td>
                              <td style={{ padding: "12px 12px", color: "#374151" }}>
                                {new Date(license.createdAt).toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\. /g, ".").replace(/\.$/, "")}
                              </td>
                              <td style={{ padding: "12px 12px", textAlign: "right" }}>
                                <button
                                  onClick={() => deleteLicenseMutation.mutate(license.id)}
                                  data-testid={`button-delete-license-${license.id}`}
                                  style={{ background: "none", border: "none", cursor: "pointer", color: "#D1D5DB", padding: 4 }}
                                >
                                  <Trash2 style={{ width: 15, height: 15 }} />
                                </button>
                              </td>
                            </tr>
                          );
                        }) : (
                          <tr>
                            <td colSpan={6} style={{ padding: "32px 0", textAlign: "center", color: "#9CA3AF", fontSize: 13 }}>
                              등록된 라이선스가 없습니다. 새 라이선스를 등록하세요.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </TabsContent>
        </Tabs>
      </div>
      <SiteFooter />
    </div>
  );
}
