import assert from "node:assert/strict";
import test from "node:test";
import React, { type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AiccSetting, AiccStatistic } from "@shared/schema";
import { REQUIRED_AICC_SETTINGS } from "@shared/aicc-settings";
import { ADMIN_AICC_FEATURES } from "@/lib/admin-aicc-features";
import { Switch } from "@/components/ui/switch";
import { AiccFeatureCards } from "@/lib/admin-aicc-feature-cards";
import { createUpdateSettingMutationOptions } from "@/lib/aicc-setting-mutation";
import { SettingsLoadError } from "@/lib/settings-load-error";
import { Router } from "wouter";
import { AiccSettingsHeader } from "@/components/AiccSettingsHeader";
import { AiccTodayStats } from "@/lib/admin-aicc-today-stats";
import { StatisticsContent } from "@/lib/aicc-statistics-content";

const settings = REQUIRED_AICC_SETTINGS.map((required, index) => ({
  id: `setting-${index + 1}`,
  ...required,
})) as AiccSetting[];

const successfulStatistics = [{
  id: "stats-1",
  date: new Date().toISOString().split("T")[0],
  totalSessions: "42",
  activeSessions: "7",
  sttUsageCount: "31",
  ttsUsageCount: "29",
  avgResponseTime: "1.2",
  avgSessionDuration: "180",
  aiResolvedRate: "87",
  satisfactionScore: "4.6",
  createdAt: new Date("2026-09-09T01:23:00.000Z"),
}] satisfies AiccStatistic[];

function collectElements(node: ReactNode, type: ReactElement["type"]): ReactElement[] {
  if (!React.isValidElement(node)) return [];

  const matches = node.type === type ? [node] : [];
  return matches.concat(
    React.Children.toArray(node.props.children).flatMap((child) =>
      collectElements(child, type),
    ),
  );
}

test("admin AICC cards render all required feature names and contract descriptions", () => {
  const markup = renderToStaticMarkup(
    <AiccFeatureCards settings={settings} isUpdating={false} onToggle={() => {}} />,
  );

  assert.equal((markup.match(/data-feature-name=/g) ?? []).length, 4);
  for (const feature of ADMIN_AICC_FEATURES) {
    assert.match(markup, new RegExp(`data-feature-name="${feature.key}"`));
    assert.ok(markup.includes(feature.label));
    assert.ok(markup.includes(feature.description));
  }
});

test("feature cards expose one-to-three-column responsive layout", () => {
  const markup = renderToStaticMarkup(
    <AiccFeatureCards settings={settings} isUpdating={false} onToggle={() => {}} />,
  );

  assert.match(
    markup,
    /class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"/,
  );
  assert.equal((markup.match(/class="flex min-w-0 items-center/g) ?? []).length, 4);
});

test("settings header exposes the workspace title and chat management button", () => {
  const markup = renderToStaticMarkup(
    <Router hook={() => ["/aicc/settings", () => {}]}><AiccSettingsHeader /></Router>,
  );

  // Responsive geometry and real touch navigation are checked by the mobile
  // browser suite; this static test checks the shared heading's semantics.
  assert.match(markup, /class="aat-workspace-intro aat-aicc-settings-intro"/);
  assert.match(markup, /<h1>AI 상담센터<\/h1>/);
  assert.match(markup, /<button type="button" class="aat-heading-link"/);
  assert.ok(markup.includes("채팅 세션 관리"));
});

test("today statistics keep eight desktop columns and collapse safely on narrow screens", () => {
  const items = [
    { label: "전체 세션", value: "123456789", unit: "" },
    { label: "평균 세션 시간", value: "12345", unit: "분" },
  ];
  const markup = renderToStaticMarkup(
    <AiccTodayStats items={items} />,
  );

  assert.match(
    markup,
    /class="grid grid-cols-1 gap-3 min-\[420px\]:grid-cols-2 md:grid-cols-4 xl:grid-cols-8"/,
  );
  assert.equal((markup.match(/class="flex min-w-0 flex-col gap-2"/g) ?? []).length, 2);
  assert.equal((markup.match(/flex min-w-0 flex-wrap items-baseline/g) ?? []).length, 2);
  assert.equal((markup.match(/class="min-w-0 break-all \[overflow-wrap:anywhere\]"/g) ?? []).length, 2);
  assert.equal((markup.match(/class="min-w-0 \[overflow-wrap:anywhere\]"/g) ?? []).length, 2);
  assert.equal((markup.match(/class="break-keep"/g) ?? []).length, 1);
});

test("each feature switch toggles its own setting id to the opposite value", () => {
  const toggles: Array<{ id: string; currentEnabled: string }> = [];
  const tree = AiccFeatureCards({
    settings,
    isUpdating: false,
    onToggle: (id, currentEnabled) => toggles.push({ id, currentEnabled }),
  });
  const switches = collectElements(tree, Switch);

  assert.equal(switches.length, settings.length);
  switches.forEach((featureSwitch) => featureSwitch.props.onCheckedChange());

  assert.deepEqual(
    toggles.map(({ id, currentEnabled }) => ({
      id,
      isEnabled: currentEnabled === "true" ? "false" : "true",
    })),
    settings.map(({ id, isEnabled }) => ({
      id,
      isEnabled: isEnabled === "true" ? "false" : "true",
    })),
  );
});

test("successful setting PATCH invalidates the AICC settings query and shows success", async () => {
  const requests: unknown[][] = [];
  const invalidations: string[] = [];
  const toasts: Array<Record<string, unknown>> = [];
  const options = createUpdateSettingMutationOptions({
    request: async (...args) => {
      requests.push(args);
      return new Response(null, { status: 204 });
    },
    invalidateSettings: () => invalidations.push("/api/aicc/settings"),
    showToast: (toast) => {
      toasts.push(toast);
      return { id: "1", dismiss: () => {}, update: () => {} };
    },
  });

  await options.mutationFn({ id: "setting-2", isEnabled: "false" });
  options.onSuccess();

  assert.deepEqual(requests, [
    ["PATCH", "/api/aicc/settings/setting-2", { isEnabled: "false" }],
  ]);
  assert.deepEqual(invalidations, ["/api/aicc/settings"]);
  assert.deepEqual(toasts, [{
    title: "설정 변경 완료",
    description: "AICC 설정이 업데이트되었습니다.",
  }]);
});

test("failed setting PATCH shows a destructive toast with the error message", () => {
  const toasts: Array<Record<string, unknown>> = [];
  const options = createUpdateSettingMutationOptions({
    showToast: (toast) => {
      toasts.push(toast);
      return { id: "1", dismiss: () => {}, update: () => {} };
    },
  });

  options.onError(new Error("503: 설정 저장소에 연결할 수 없습니다."));

  assert.deepEqual(toasts, [{
    variant: "destructive",
    title: "설정 변경 실패",
    description: "503: 설정 저장소에 연결할 수 없습니다.",
  }]);
});

test("all feature switches are disabled while a setting PATCH is pending", () => {
  const tree = AiccFeatureCards({
    settings,
    isUpdating: true,
    onToggle: () => {},
  });
  const switches = collectElements(tree, Switch);

  assert.equal(switches.length, settings.length);
  assert.ok(switches.every((featureSwitch) => featureSwitch.props.disabled === true));
});

test("failed settings GET renders a clear error instead of feature cards", () => {
  const markup = renderToStaticMarkup(
    <SettingsLoadError isRetrying={false} onRetry={() => {}} />,
  );

  assert.match(markup, /role="alert"/);
  assert.ok(markup.includes("설정 목록을 불러오지 못했습니다."));
  assert.ok(markup.includes("네트워크 연결을 확인한 뒤 다시 시도해주세요."));
  assert.ok(markup.includes("다시 시도"));
  assert.doesNotMatch(markup, /data-feature-name=/);
});

test("settings GET error retry button requests another fetch", () => {
  let retryCount = 0;
  const tree = SettingsLoadError({
    isRetrying: false,
    onRetry: () => {
      retryCount += 1;
    },
  });
  const [retryButton] = collectElements(tree, "button");

  assert.ok(retryButton);
  retryButton.props.onClick();
  assert.equal(retryCount, 1);
});

test("settings GET retry button is disabled while refetching", () => {
  const tree = SettingsLoadError({ isRetrying: true, onRetry: () => {} });
  const [retryButton] = collectElements(tree, "button");

  assert.equal(retryButton.props.disabled, true);
  assert.ok(renderToStaticMarkup(tree).includes("다시 불러오는 중..."));
});

test("failed statistics GET renders a clear error instead of zero-value cards", () => {
  const markup = renderToStaticMarkup(
    <SettingsLoadError
      title="오늘의 통계를 불러오지 못했습니다."
      description="실제 사용량을 확인할 수 없습니다. 네트워크 연결을 확인한 뒤 다시 시도해주세요."
      isRetrying={false}
      onRetry={() => {}}
    />,
  );

  assert.match(markup, /role="alert"/);
  assert.ok(markup.includes("오늘의 통계를 불러오지 못했습니다."));
  assert.ok(markup.includes("실제 사용량을 확인할 수 없습니다."));
  assert.ok(markup.includes("다시 시도"));
  assert.doesNotMatch(markup, />0</);
});

test("failed statistics refresh shows the last successful values, timestamp, and stale warning", () => {
  const lastUpdatedAt = new Date("2026-09-09T01:23:00.000Z").getTime();
  const markup = renderToStaticMarkup(
    <StatisticsContent
      statistics={successfulStatistics}
      isError
      isRetrying={false}
      lastUpdatedAt={lastUpdatedAt}
      onRetry={() => {}}
    />,
  );

  assert.ok(markup.includes("오늘의 통계를 불러오지 못했습니다."));
  assert.ok(markup.includes("오래된 데이터입니다."));
  assert.ok(markup.includes("오늘의 최신 수치가 아니며"));
  assert.ok(markup.includes("마지막 정상 조회"));
  assert.ok(markup.includes('dateTime="2026-09-09T01:23:00.000Z"'));
  assert.ok(markup.includes(">42<"));
});

test("first statistics failure does not show stale values or a last-updated timestamp", () => {
  const markup = renderToStaticMarkup(
    <StatisticsContent
      statistics={[]}
      isError
      isRetrying={false}
      lastUpdatedAt={0}
      onRetry={() => {}}
    />,
  );

  assert.ok(markup.includes("오늘의 통계를 불러오지 못했습니다."));
  assert.doesNotMatch(markup, /오래된 데이터입니다|마지막 정상 조회|<time/);
  assert.doesNotMatch(markup, /전체 세션/);
});

test("statistics GET error retry button requests another fetch", () => {
  let retryCount = 0;
  const tree = SettingsLoadError({
    title: "오늘의 통계를 불러오지 못했습니다.",
    isRetrying: false,
    onRetry: () => {
      retryCount += 1;
    },
  });
  const [retryButton] = collectElements(tree, "button");

  assert.ok(retryButton);
  retryButton.props.onClick();
  assert.equal(retryCount, 1);
});

test("statistics GET retry button is disabled while refetching", () => {
  const tree = SettingsLoadError({
    title: "오늘의 통계를 불러오지 못했습니다.",
    isRetrying: true,
    onRetry: () => {},
  });
  const [retryButton] = collectElements(tree, "button");

  assert.equal(retryButton.props.disabled, true);
  assert.ok(renderToStaticMarkup(tree).includes("다시 불러오는 중..."));
});
