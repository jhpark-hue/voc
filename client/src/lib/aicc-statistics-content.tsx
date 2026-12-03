import React from "react";
import type { AiccStatistic } from "@shared/schema";
import { SettingsLoadError } from "@/lib/settings-load-error";
import { AiccTodayStats } from "@/lib/admin-aicc-today-stats";

function createStatItems(statistics: AiccStatistic[]) {
  const todayStr = new Date().toISOString().split("T")[0];
  const todayStats = statistics.find((statistic) => statistic.date === todayStr);

  return [
    { label: "전체 세션", value: todayStats ? String(todayStats.totalSessions) : "0", unit: "" },
    { label: "활성 세션", value: todayStats ? String(todayStats.activeSessions) : "0", unit: "" },
    { label: "STT 사용", value: todayStats ? String(todayStats.sttUsageCount) : "0", unit: "" },
    { label: "TTS 사용", value: todayStats ? String(todayStats.ttsUsageCount) : "0", unit: "" },
    { label: "평균 응답 시간", value: todayStats ? String(todayStats.avgResponseTime) : "0", unit: "초" },
    { label: "평균 세션 시간", value: todayStats ? String(Math.floor(Number(todayStats.avgSessionDuration) / 60)) : "0", unit: "분" },
    { label: "AI 해결률", value: todayStats ? String(todayStats.aiResolvedRate) : "0", unit: "%" },
    { label: "만족도", value: todayStats ? String(todayStats.satisfactionScore) : "0", unit: "/ 5" },
  ];
}

function StatisticsGrid({ statistics }: { statistics: AiccStatistic[] }) {
  return <AiccTodayStats items={createStatItems(statistics)} />;
}

interface StatisticsContentProps {
  statistics: AiccStatistic[];
  isError: boolean;
  isRetrying: boolean;
  lastUpdatedAt: number;
  onRetry: () => void;
}

export function StatisticsContent({
  statistics,
  isError,
  isRetrying,
  lastUpdatedAt,
  onRetry,
}: StatisticsContentProps) {
  if (!isError) {
    return <StatisticsGrid statistics={statistics} />;
  }

  const hasPreviousData = statistics.length > 0 && lastUpdatedAt > 0;

  return (
    <>
      <SettingsLoadError
        title="오늘의 통계를 불러오지 못했습니다."
        description="실제 사용량을 확인할 수 없습니다. 네트워크 연결을 확인한 뒤 다시 시도해주세요."
        isRetrying={isRetrying}
        onRetry={onRetry}
      />
      {hasPreviousData && (
        <div className="mt-5" aria-label="마지막 정상 조회 통계">
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>오래된 데이터입니다.</strong>{" "}
            오늘의 최신 수치가 아니며, 마지막 정상 조회(
            <time dateTime={new Date(lastUpdatedAt).toISOString()}>
              {new Intl.DateTimeFormat("ko-KR", {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(lastUpdatedAt)}
            </time>
            ) 결과를 참고용으로 표시합니다.
          </div>
          <StatisticsGrid statistics={statistics} />
        </div>
      )}
    </>
  );
}