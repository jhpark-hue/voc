import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Brain, Cpu, Zap, CheckCircle2, XCircle, Clock, Activity, BarChart3, TrendingDown, TrendingUp, RefreshCw, ChevronDown, ChevronUp } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { queryClient } from "@/lib/queryClient";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

// ─── 타입 ──────────────────────────────────────────────────────────────────────
interface TrainingLogEntry {
  ts: string;
  progress: number;
  message: string;
  loss?: number;
  accuracy?: number;
  epoch?: number;
}

interface TrainingHistoryEntry {
  id: string;
  modelType: string;
  type: 'cpu' | 'gpu';
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  finalLoss?: number;
  finalAccuracy?: number;
  totalEpochs?: number;
  dataCount?: number;
  message?: string;
  logs: TrainingLogEntry[];
}

interface LiveProgress {
  type: 'cpu' | 'gpu';
  status: 'started' | 'progress' | 'completed' | 'failed';
  modelType?: string;
  epoch?: number;
  totalEpochs?: number;
  progress?: number;
  loss?: number;
  accuracy?: number;
  message?: string;
  timestamp: string;
}

// ─── 헬퍼 ─────────────────────────────────────────────────────────────────────
function modelLabel(type: string) {
  const map: Record<string, string> = {
    lstm: 'LSTM',
    kobert: 'KoBERT',
    embedding: '검색 벡터 등록',
    voc_embedding: 'VOC 임베딩',
    unknown: '범용 모델',
  };
  return map[type] || type.toUpperCase();
}

function modelColor(type: string) {
  const map: Record<string, string> = {
    lstm: '#7C3AED',
    kobert: '#0284C7',
    embedding: '#059669',
    voc_embedding: '#D97706',
    unknown: '#6B7280',
  };
  return map[type] || '#6B7280';
}

function statusBadge(status: string) {
  if (status === 'running')   return { bg: '#EFF6FF', border: '#BFDBFE', text: '#1D4ED8', label: '학습 중' };
  if (status === 'completed') return { bg: '#F0FDF4', border: '#BBF7D0', text: '#166534', label: '완료' };
  if (status === 'failed')    return { bg: '#FEF2F2', border: '#FECACA', text: '#991B1B', label: '실패' };
  return { bg: '#F9FAFB', border: '#E5E7EB', text: '#6B7280', label: status };
}

function formatDuration(ms?: number) {
  if (!ms) return '-';
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}초`;
  if (ms < 3600000) return `${Math.floor(ms / 60000)}분 ${Math.round((ms % 60000) / 1000)}초`;
  return `${Math.floor(ms / 3600000)}시간 ${Math.floor((ms % 3600000) / 60000)}분`;
}

function formatTime(iso?: string) {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ─── 미니 차트 (loss/accuracy 추이) ───────────────────────────────────────────
function MiniLineChart({ data, color, label }: { data: number[]; color: string; label: string }) {
  if (data.length < 2) return null;
  const W = 160, H = 48, pad = 6;
  const max = Math.max(...data), min = Math.min(...data);
  const range = max - min || 1;
  const pts = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (W - pad * 2);
    const y = H - pad - ((v - min) / range) * (H - pad * 2);
    return `${x},${y}`;
  }).join(' ');
  const last = data[data.length - 1];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
      <span style={{ fontSize: 11, color: '#6B7280', fontFamily: FF }}>{label}</span>
      <svg width={W} height={H} style={{ overflow: 'visible' }}>
        <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
        {/* 마지막 점 */}
        {(() => {
          const lastX = pad + ((data.length - 1) / (data.length - 1)) * (W - pad * 2);
          const lastY = H - pad - ((last - min) / range) * (H - pad * 2);
          return <circle cx={lastX} cy={lastY} r={3} fill={color} />;
        })()}
      </svg>
      <span style={{ fontSize: 12, fontWeight: 600, color, fontFamily: FF }}>{last.toFixed(4)}</span>
    </div>
  );
}

// ─── 히스토리 항목 카드 ───────────────────────────────────────────────────────
function HistoryCard({ entry, isLive, liveProgress }: { entry: TrainingHistoryEntry; isLive?: boolean; liveProgress?: LiveProgress | null }) {
  const [expanded, setExpanded] = useState(false);
  const badge = statusBadge(entry.status);
  const color = modelColor(entry.modelType);

  const losses = entry.logs.filter(l => l.loss !== undefined).map(l => l.loss!);
  const accuracies = entry.logs.filter(l => l.accuracy !== undefined).map(l => l.accuracy!);

  const currentProgress = isLive && liveProgress ? (liveProgress.progress ?? 0) : 100;
  const currentMessage = isLive && liveProgress ? (liveProgress.message || entry.logs.at(-1)?.message || '') : (entry.message || '');
  const currentEpoch = isLive && liveProgress ? liveProgress.epoch : undefined;
  const currentTotalEpochs = liveProgress?.totalEpochs || entry.totalEpochs;

  return (
    <div style={{ border: `1px solid ${isLive ? '#BFDBFE' : '#E5E7EB'}`, borderRadius: 10, background: isLive ? '#F0F7FF' : '#FFFFFF', overflow: 'hidden', fontFamily: FF, transition: 'box-shadow 0.2s' }}>
      {/* 헤더 */}
      <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => setExpanded(v => !v)}>
        {/* 모델 아이콘 */}
        <div style={{ width: 36, height: 36, borderRadius: 8, background: color + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Brain size={18} color={color} />
        </div>
        {/* 메인 정보 */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#111827' }}>{modelLabel(entry.modelType)}</span>
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 20, background: badge.bg, border: `1px solid ${badge.border}`, color: badge.text, fontWeight: 600 }}>{badge.label}</span>
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 20, background: '#F3F4F6', color: '#6B7280' }}>
              {entry.type === 'gpu' ? <><Zap size={10} style={{ display: 'inline', marginRight: 2 }} />GPU</> : <><Cpu size={10} style={{ display: 'inline', marginRight: 2 }} />CPU</>}
            </span>
            {isLive && (
              <span style={{ fontSize: 11, color: '#2563EB', display: 'flex', alignItems: 'center', gap: 3 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#2563EB', display: 'inline-block', animation: 'pulse 1.4s infinite' }} />
                실시간
              </span>
            )}
          </div>
          {/* 진행바 (실행 중) */}
          {entry.status === 'running' && (
            <div style={{ marginTop: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#6B7280', marginBottom: 3 }}>
                <span style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentMessage}</span>
                <span style={{ flexShrink: 0, marginLeft: 8 }}>
                  {currentEpoch && currentTotalEpochs ? `에폭 ${currentEpoch}/${currentTotalEpochs} · ` : ''}{currentProgress}%
                </span>
              </div>
              <div style={{ background: '#E5E7EB', borderRadius: 4, height: 5 }}>
                <div style={{ background: color, height: 5, borderRadius: 4, width: `${currentProgress}%`, transition: 'width 0.4s ease' }} />
              </div>
            </div>
          )}
          {/* 완료 요약 */}
          {entry.status !== 'running' && (
            <div style={{ marginTop: 4, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: '#9CA3AF' }}><Clock size={10} style={{ display: 'inline', marginRight: 2 }} />{formatTime(entry.startedAt)}</span>
              {entry.durationMs && <span style={{ fontSize: 11, color: '#9CA3AF' }}>소요: {formatDuration(entry.durationMs)}</span>}
              {entry.finalAccuracy !== undefined && <span style={{ fontSize: 11, color: '#059669', fontWeight: 600 }}>정확도 {(entry.finalAccuracy * 100).toFixed(1)}%</span>}
              {entry.finalLoss !== undefined && <span style={{ fontSize: 11, color: '#DC2626' }}>Loss {entry.finalLoss.toFixed(4)}</span>}
            </div>
          )}
        </div>
        {/* 펼치기 */}
        <div style={{ flexShrink: 0, color: '#9CA3AF' }}>
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {/* 상세 패널 */}
      {expanded && (
        <div style={{ borderTop: '1px solid #E5E7EB', padding: '14px 16px', background: '#FAFAFA' }}>
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: losses.length > 1 || accuracies.length > 1 ? 16 : 0 }}>
            {/* 통계 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 2 }}>요약</div>
              <div style={{ fontSize: 12, color: '#6B7280' }}>시작: {formatTime(entry.startedAt)}</div>
              {entry.completedAt && <div style={{ fontSize: 12, color: '#6B7280' }}>완료: {formatTime(entry.completedAt)}</div>}
              {entry.durationMs && <div style={{ fontSize: 12, color: '#6B7280' }}>소요 시간: {formatDuration(entry.durationMs)}</div>}
              {entry.totalEpochs && <div style={{ fontSize: 12, color: '#6B7280' }}>에폭: {entry.totalEpochs}</div>}
              {entry.dataCount && <div style={{ fontSize: 12, color: '#6B7280' }}>데이터: {entry.dataCount.toLocaleString()}건</div>}
            </div>
            {/* 차트 */}
            {losses.length > 1 && (
              <MiniLineChart data={losses} color="#DC2626" label="Loss 추이" />
            )}
            {accuracies.length > 1 && (
              <MiniLineChart data={accuracies} color="#059669" label="Accuracy 추이" />
            )}
          </div>
          {/* 로그 테이블 */}
          {entry.logs.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>진행 로그 (최근 {Math.min(entry.logs.length, 8)}개)</div>
              <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid #E5E7EB', borderRadius: 6, background: '#F9FAFB' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: FF }}>
                  <thead>
                    <tr style={{ background: '#F3F4F6' }}>
                      <th style={{ padding: '5px 10px', textAlign: 'left', color: '#6B7280', fontWeight: 600, whiteSpace: 'nowrap' }}>시각</th>
                      <th style={{ padding: '5px 10px', textAlign: 'left', color: '#6B7280', fontWeight: 600 }}>메시지</th>
                      <th style={{ padding: '5px 10px', textAlign: 'right', color: '#6B7280', fontWeight: 600, whiteSpace: 'nowrap' }}>진행</th>
                      <th style={{ padding: '5px 10px', textAlign: 'right', color: '#6B7280', fontWeight: 600 }}>Loss</th>
                      <th style={{ padding: '5px 10px', textAlign: 'right', color: '#6B7280', fontWeight: 600 }}>Acc</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...entry.logs].reverse().slice(0, 8).map((log, i) => (
                      <tr key={i} style={{ borderTop: '1px solid #E5E7EB' }}>
                        <td style={{ padding: '4px 10px', color: '#9CA3AF', whiteSpace: 'nowrap' }}>
                          {new Date(log.ts).toLocaleTimeString('ko-KR')}
                        </td>
                        <td style={{ padding: '4px 10px', color: '#374151', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {log.epoch ? <span style={{ color: '#7C3AED', fontWeight: 600, marginRight: 6 }}>E{log.epoch}</span> : null}
                          {log.message}
                        </td>
                        <td style={{ padding: '4px 10px', textAlign: 'right', color: '#374151' }}>{log.progress}%</td>
                        <td style={{ padding: '4px 10px', textAlign: 'right', color: '#DC2626' }}>{log.loss !== undefined ? log.loss.toFixed(4) : '-'}</td>
                        <td style={{ padding: '4px 10px', textAlign: 'right', color: '#059669' }}>{log.accuracy !== undefined ? (log.accuracy * 100).toFixed(1) + '%' : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── 통계 요약 카드 ───────────────────────────────────────────────────────────
function StatCard({ icon, label, value, sub, color }: { icon: any; label: string; value: string | number; sub?: string; color: string }) {
  const Icon = icon;
  return (
    <div style={{ background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 10, padding: '14px 16px', display: 'flex', gap: 12, alignItems: 'flex-start', fontFamily: FF }}>
      <div style={{ width: 36, height: 36, borderRadius: 8, background: color + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon size={18} color={color} />
      </div>
      <div>
        <div style={{ fontSize: 11, color: '#6B7280', marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 20, fontWeight: 700, color: '#111827', lineHeight: 1 }}>{value}</div>
        {sub && <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3 }}>{sub}</div>}
      </div>
    </div>
  );
}

// ─── 메인 대시보드 ─────────────────────────────────────────────────────────────
export default function TrainingDashboard() {
  const [liveProgress, setLiveProgress] = useState<LiveProgress | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const wsRef = useRef<WebSocket | null>(null);

  // 이력 쿼리
  const { data, refetch, isLoading } = useQuery<{
    history: TrainingHistoryEntry[];
    activeJobs: TrainingHistoryEntry[];
  }>({
    queryKey: ['/api/admin/training/history'],
    refetchInterval: liveProgress ? 10000 : 30000,
  });

  const history = data?.history ?? [];
  const activeJobs = data?.activeJobs ?? [];

  // WebSocket 연결
  useEffect(() => {
    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/training-progress`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => setWsStatus('connected');
      ws.onclose = () => {
        setWsStatus('disconnected');
        setTimeout(connect, 5000);
      };
      ws.onerror = () => setWsStatus('disconnected');
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          // 이력 푸시
          if (msg.type === 'history') {
            queryClient.setQueryData(['/api/admin/training/history'], (old: any) => ({
              ...(old || {}),
              history: msg.history,
            }));
            return;
          }
          // 진행 업데이트
          const p = msg as LiveProgress;
          if (p.status === 'started' || p.status === 'progress') {
            setLiveProgress(p);
          } else if (p.status === 'completed' || p.status === 'failed') {
            setLiveProgress(null);
            setTimeout(() => refetch(), 500);
          }
        } catch (_) {}
      };
    };
    connect();
    return () => { wsRef.current?.close(); };
  }, []);

  // 통계 계산
  const completedCount = history.filter(h => h.status === 'completed').length;
  const failedCount = history.filter(h => h.status === 'failed').length;
  const avgDuration = (() => {
    const done = history.filter(h => h.durationMs);
    if (!done.length) return null;
    return done.reduce((s, h) => s + (h.durationMs ?? 0), 0) / done.length;
  })();
  const bestAccuracy = (() => {
    const vals = history.filter(h => h.finalAccuracy !== undefined).map(h => h.finalAccuracy!);
    return vals.length ? Math.max(...vals) : null;
  })();

  // 현재 활성 잡 (WebSocket liveProgress 기반 + API activeJobs 기반 합산)
  const isActiveRunning = liveProgress && (liveProgress.status === 'started' || liveProgress.status === 'progress');

  return (
    <div style={{ fontFamily: FF }}>
      {/* 헤더 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, color: '#111827', marginBottom: 4 }}>학습 진행 대시보드</div>
          <div style={{ fontSize: 13, color: '#6B7280', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: wsStatus === 'connected' ? '#10B981' : wsStatus === 'connecting' ? '#F59E0B' : '#EF4444', display: 'inline-block' }} />
            {wsStatus === 'connected' ? '실시간 연결됨' : wsStatus === 'connecting' ? '연결 중...' : '연결 끊김 (재연결 대기)'}
          </div>
        </div>
        <button
          onClick={() => refetch()}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', background: '#F3F4F6', border: '1px solid #E5E7EB', borderRadius: 7, fontSize: 12, color: '#374151', cursor: 'pointer', fontFamily: FF }}
        >
          <RefreshCw size={13} /> 새로고침
        </button>
      </div>

      {/* 통계 카드 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10, marginBottom: 20 }}>
        <StatCard icon={BarChart3}     label="학습·벡터 등록 이력"   value={history.length}                     sub="현재 서버 기동 후 최근 20개"         color="#16654E" />
        <StatCard icon={CheckCircle2}  label="완료"           value={completedCount}                      sub={`실패 ${failedCount}건`}  color="#059669" />
        <StatCard icon={Clock}         label="평균 소요"       value={avgDuration ? formatDuration(avgDuration) : '-'} sub="완료 건 기준"   color="#7C3AED" />
        <StatCard icon={TrendingUp}    label="최고 정확도"     value={bestAccuracy !== null ? (bestAccuracy * 100).toFixed(1) + '%' : '-'} sub="전체 이력 최대" color="#D97706" />
        <StatCard icon={Activity}      label="실시간 학습"     value={isActiveRunning ? '진행 중' : '대기'}  sub={isActiveRunning ? `${liveProgress?.progress ?? 0}%` : '학습 시작 대기'} color="#2563EB" />
      </div>

      {/* 실시간 활성 섹션 */}
      {(isActiveRunning || activeJobs.length > 0) && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1D4ED8', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#2563EB', display: 'inline-block', animation: 'pulse 1.4s infinite' }} />
            현재 학습 중
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activeJobs.map(job => (
              <HistoryCard
                key={job.id}
                entry={job}
                isLive
                liveProgress={liveProgress?.modelType === job.modelType ? liveProgress : null}
              />
            ))}
            {/* WebSocket liveProgress이 있지만 activeJobs에 없는 경우 (새로 시작된 직후) */}
            {isActiveRunning && activeJobs.length === 0 && (
              <div style={{ border: '1px solid #BFDBFE', borderRadius: 10, background: '#F0F7FF', padding: '14px 16px', fontFamily: FF }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 8, background: modelColor(liveProgress?.modelType || '') + '18', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Brain size={18} color={modelColor(liveProgress?.modelType || '')} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: '#111827' }}>{modelLabel(liveProgress?.modelType || '')}</span>
                      <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 20, background: '#EFF6FF', border: '1px solid #BFDBFE', color: '#1D4ED8', fontWeight: 600 }}>학습 중</span>
                      {liveProgress?.epoch && liveProgress.totalEpochs && (
                        <span style={{ fontSize: 11, color: '#6B7280' }}>에폭 {liveProgress.epoch}/{liveProgress.totalEpochs}</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#3B82F6', marginBottom: 4 }}>
                      <span>{liveProgress?.message || '처리 중...'}</span>
                      <span>{liveProgress?.progress ?? 0}%</span>
                    </div>
                    <div style={{ background: '#DBEAFE', borderRadius: 4, height: 7 }}>
                      <div style={{ background: '#2563EB', height: 7, borderRadius: 4, width: `${liveProgress?.progress ?? 0}%`, transition: 'width 0.4s ease' }} />
                    </div>
                    <div style={{ display: 'flex', gap: 12, marginTop: 5, fontSize: 11, color: '#6B7280' }}>
                      {liveProgress?.loss !== undefined && <span>Loss: <b style={{ color: '#DC2626' }}>{liveProgress.loss.toFixed(4)}</b></span>}
                      {liveProgress?.accuracy !== undefined && <span>Acc: <b style={{ color: '#059669' }}>{(liveProgress.accuracy * 100).toFixed(1)}%</b></span>}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 학습 이력 */}
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 10 }}>학습 이력</div>
        {isLoading ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#9CA3AF', fontSize: 13 }}>로딩 중...</div>
        ) : history.length === 0 ? (
          <div style={{ padding: '32px', textAlign: 'center', border: '1px dashed #E5E7EB', borderRadius: 10, color: '#9CA3AF', fontSize: 13 }}>
            <Brain size={32} style={{ margin: '0 auto 8px', color: '#D1D5DB' }} />
            <div>아직 학습 이력이 없습니다.</div>
            <div style={{ marginTop: 4, fontSize: 12 }}>학습을 시작하면 여기에 기록됩니다.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {history.map(entry => (
              <HistoryCard key={entry.id} entry={entry} />
            ))}
          </div>
        )}
      </div>

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
    </div>
  );
}
