import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { AiccSetting, AiccStatistic } from "@shared/schema";
import { AiccFeatureCards } from "@/lib/admin-aicc-feature-cards";
import { createUpdateSettingMutationOptions } from "@/lib/aicc-setting-mutation";
import { SettingsLoadError } from "@/lib/settings-load-error";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import { AiccSettingsHeader } from "@/components/AiccSettingsHeader";
import { StatisticsContent } from "@/lib/aicc-statistics-content";
import "@/components/data-screens.css";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

export default function AiccSettings() {
  const { toast } = useToast();

  const {
    data: settings = [],
    isLoading: settingsLoading,
    isError: settingsError,
    isFetching: settingsFetching,
    refetch: refetchSettings,
  } = useQuery<AiccSetting[]>({
    queryKey: ["/api/aicc/settings"],
  });

  const {
    data: statistics = [],
    isLoading: statsLoading,
    isError: statsError,
    isFetching: statsFetching,
    dataUpdatedAt: statsUpdatedAt,
    refetch: refetchStatistics,
  } = useQuery<AiccStatistic[]>({
    queryKey: ["/api/aicc/statistics"],
  });

  const updateSettingMutation = useMutation(
    createUpdateSettingMutationOptions({ showToast: toast }),
  );

  const handleToggle = (id: string, currentEnabled: string) => {
    const newEnabled = currentEnabled === "true" ? "false" : "true";
    updateSettingMutation.mutate({ id, isEnabled: newEnabled });
  };

  return (
    <div className="min-h-screen aat-data-screen aat-aicc-settings">
      <Navigation />

      <div
        className="aat-page-container mx-auto max-w-[1280px] px-4 pb-12 sm:px-6 lg:px-10"
        style={{ fontFamily: FF }}
      >

        {/* 페이지 헤더 */}
        <AiccSettingsHeader />

        {/* 기능관리 섹션 */}
        <div
          className="mb-5 p-5 sm:px-8 sm:py-7"
          style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12 }}
        >
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#111827", marginBottom: 4 }}>기능관리</div>
            <div style={{ fontSize: 13, color: "#6B7280" }}>AICC 기능을 활성화하거나 비활성화할 수 있습니다.</div>
          </div>

          {settingsLoading ? (
            <div style={{ textAlign: "center", padding: "24px 0", color: "#9CA3AF", fontSize: 14 }}>로딩 중...</div>
          ) : settingsError ? (
            <SettingsLoadError
              isRetrying={settingsFetching}
              onRetry={() => {
                void refetchSettings();
              }}
            />
          ) : (
            <AiccFeatureCards
              settings={settings}
              isUpdating={updateSettingMutation.isPending}
              onToggle={handleToggle}
            />
          )}
        </div>

        {/* 오늘의 통계 섹션 */}
        <div
          data-testid="aicc-today-section"
          className="p-5 sm:px-8 sm:py-7"
          style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12 }}
        >
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#111827", marginBottom: 4 }}>오늘의 통계</div>
            <div style={{ fontSize: 13, color: "#6B7280" }}>오늘 날짜의 AICC 사용 통계입니다.</div>
          </div>

          {statsLoading ? (
            <div style={{ textAlign: "center", padding: "24px 0", color: "#9CA3AF", fontSize: 14 }}>로딩 중...</div>
          ) : (
            <StatisticsContent
              statistics={statistics}
              isError={statsError}
              isRetrying={statsFetching}
              lastUpdatedAt={statsUpdatedAt}
              onRetry={() => {
                void refetchStatistics();
              }}
            />
          )}
        </div>

      </div>
      <SiteFooter />
    </div>
  );
}
