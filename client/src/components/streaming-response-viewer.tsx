import { useState, useCallback, useRef, useEffect } from "react";
import { Sparkles, Brain, Database, FileText, Loader2, CheckCircle2, AlertCircle, Zap } from "lucide-react";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

interface StreamingPhase {
  phase: string;
  message: string;
  progress: number;
  similarCount?: number;
}

interface TokenEvent {
  token: string;
  accumulated: string;
  tokenIndex: number;
  totalTokens: number;
  progress: number;
}

interface CompleteEvent {
  phase: string;
  message: string;
  progress: number;
  response: any;
  analysis: any;
  totalTokens: number;
}

interface StreamingResponseViewerProps {
  petitionId: string;
  tone?: string;
  length?: string;
  onComplete?: (response: any) => void;
  onError?: (error: string) => void;
}

export function StreamingResponseViewer({
  petitionId,
  tone = "formal",
  length = "medium",
  onComplete,
  onError
}: StreamingResponseViewerProps) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentPhase, setCurrentPhase] = useState<StreamingPhase | null>(null);
  const [streamedText, setStreamedText] = useState("");
  const [progress, setProgress] = useState(0);
  const [tokenCount, setTokenCount] = useState({ current: 0, total: 0 });
  const [phases, setPhases] = useState<StreamingPhase[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isComplete, setIsComplete] = useState(false);
  const [tokensPerSecond, setTokensPerSecond] = useState(0);
  const [completedPhases, setCompletedPhases] = useState<Set<string>>(new Set());
  const startTimeRef = useRef<number>(0);

  const startStreaming = useCallback(async () => {
    setIsStreaming(true);
    setError(null);
    setIsComplete(false);
    setStreamedText("");
    setProgress(0);
    setTokenCount({ current: 0, total: 0 });
    setPhases([]);
    setCurrentPhase(null);
    setCompletedPhases(new Set());
    setTokensPerSecond(0);
    startTimeRef.current = Date.now();

    try {
      const response = await fetch(`/api/petitions/${petitionId}/generate-response-stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ tone, length }),
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error('Failed to start streaming');
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      if (!reader) {
        throw new Error('No response body');
      }

      while (true) {
        const { done, value } = await reader.read();
        
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            const eventType = line.slice(7).trim();
            continue;
          }
          
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              
              if (data.phase) {
                const prevPhase = currentPhase?.phase;
                setCurrentPhase(data);
                setProgress(data.progress);
                
                // Mark previous phase as completed
                if (prevPhase && prevPhase !== data.phase) {
                  setCompletedPhases(prev => new Set(Array.from(prev).concat(prevPhase)));
                }
                
                if (data.phase !== 'complete') {
                  setPhases(prev => {
                    // Avoid duplicates
                    if (prev.some(p => p.phase === data.phase)) return prev;
                    return [...prev, data];
                  });
                }
                
                if (data.phase === 'complete') {
                  // Mark all phases as completed
                  setCompletedPhases(new Set(['analysis', 'context', 'template', 'template_done', 'generating', 'saving']));
                  setIsComplete(true);
                  setIsStreaming(false);
                  onComplete?.(data.response);
                }
              }
              
              if (data.tokenIndex !== undefined) {
                setStreamedText(data.accumulated);
                setTokenCount({ current: data.tokenIndex, total: data.totalTokens });
                setProgress(data.progress);
                
                const elapsed = (Date.now() - startTimeRef.current) / 1000;
                if (elapsed > 0) {
                  setTokensPerSecond(Math.round(data.tokenIndex / elapsed));
                }
              }
              
              if (data.message === '답변 생성에 실패했습니다.') {
                setError(data.message);
                setIsStreaming(false);
                onError?.(data.message);
              }
            } catch (e) {
              console.error('Failed to parse SSE data:', e);
            }
          }
        }
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : '스트리밍 오류가 발생했습니다.';
      setError(errorMessage);
      setIsStreaming(false);
      onError?.(errorMessage);
    }
  }, [petitionId, tone, length, onComplete, onError]);

  // Auto-start streaming when component mounts
  useEffect(() => {
    startStreaming();
  }, []);

  const getPhaseIcon = (phase: string, isCompleted: boolean) => {
    if (isCompleted) return <CheckCircle2 className="h-4 w-4 text-green-600" />;
    
    switch (phase) {
      case 'analysis': return <Brain className="h-4 w-4" />;
      case 'context': return <Database className="h-4 w-4" />;
      case 'template': case 'template_done': return <FileText className="h-4 w-4" />;
      case 'generating': return <Sparkles className="h-4 w-4" />;
      case 'saving': return <Loader2 className="h-4 w-4 animate-spin" />;
      case 'complete': return <CheckCircle2 className="h-4 w-4 text-green-500" />;
      default: return <Zap className="h-4 w-4" />;
    }
  };

  return (
    <div data-testid="streaming-response-viewer" style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden", fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ padding: "10px 16px", background: "#F9FAFB", borderBottom: "1px solid #E5E7EB", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Sparkles style={{ width: 14, height: 14, color: "#246BEB" }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: "#111827" }}>실시간 AI 응답 생성</span>
        </div>
        {isStreaming && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#246BEB", border: "1px solid #BFDBFE", borderRadius: 9999, padding: "2px 10px", backgroundColor: "#EFF6FF" }}>
            <Loader2 style={{ width: 11, height: 11, animation: "spin 1s linear infinite" }} />
            생성 중...
          </span>
        )}
        {isComplete && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#15803D", border: "1px solid #BBF7D0", borderRadius: 9999, padding: "2px 10px", backgroundColor: "#DCFCE7" }}>
            <CheckCircle2 style={{ width: 11, height: 11 }} />
            완료
          </span>
        )}
      </div>

      {/* 본문 */}
      <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        {/* 진행률 */}
        {(isStreaming || phases.length > 0) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#6B7280" }}>
              <span>진행률</span>
              <span style={{ fontWeight: 600, color: "#374151" }}>{progress}%</span>
            </div>
            {/* 프로그레스 바 */}
            <div style={{ height: 6, backgroundColor: "#F3F4F6", borderRadius: 9999, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${progress}%`, backgroundColor: "#246BEB", borderRadius: 9999, transition: "width 0.3s ease" }} />
            </div>
            {/* 단계 배지 */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {phases.map((p, idx) => {
                const done = completedPhases.has(p.phase) || isComplete;
                return (
                  <span key={idx} style={{
                    display: "inline-flex", alignItems: "center", gap: 4,
                    fontSize: 11, padding: "2px 8px", borderRadius: 9999,
                    backgroundColor: done ? "#DCFCE7" : "#EFF6FF",
                    color: done ? "#15803D" : "#1D4ED8",
                    border: `1px solid ${done ? "#BBF7D0" : "#BFDBFE"}`,
                  }}>
                    {getPhaseIcon(p.phase, done)}
                    {p.message}
                  </span>
                );
              })}
              {isStreaming && currentPhase && !completedPhases.has(currentPhase.phase) && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, padding: "2px 8px", borderRadius: 9999, backgroundColor: "#F9FAFB", color: "#6B7280", border: "1px solid #E5E7EB" }}>
                  <Loader2 style={{ width: 10, height: 10, animation: "spin 1s linear infinite" }} />
                  {currentPhase.message}
                </span>
              )}
            </div>
          </div>
        )}

        {/* 생성 중 상태 */}
        {isStreaming && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#6B7280" }}>
            <Loader2 style={{ width: 14, height: 14, animation: "spin 1s linear infinite" }} />
            <span>응답 생성 중...{tokenCount.current > 0 ? ` (${tokenCount.current}자 생성됨)` : ""}</span>
            {tokensPerSecond > 0 && (
              <span style={{ fontSize: 11, color: "#9CA3AF", border: "1px solid #E5E7EB", borderRadius: 4, padding: "1px 6px" }}>{tokensPerSecond} 자/초</span>
            )}
          </div>
        )}

        {/* 오류 */}
        {error && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderRadius: 6, backgroundColor: "#FEF2F2", border: "1px solid #FECACA", fontSize: 13, color: "#DC2626" }}>
            <AlertCircle style={{ width: 14, height: 14, flexShrink: 0 }} />
            {error}
          </div>
        )}

        {/* 완료 */}
        {isComplete && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderRadius: 6, backgroundColor: "#F0FDF4", border: "1px solid #BBF7D0", fontSize: 13, color: "#15803D" }}>
            <CheckCircle2 style={{ width: 14, height: 14, flexShrink: 0 }} />
            응답 생성이 완료되었습니다.
          </div>
        )}
      </div>
    </div>
  );
}
