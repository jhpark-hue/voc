import React from "react";

export interface PublicAiccSetting {
  featureName: "stt" | "tts" | "offline_mode";
  isEnabled: "true" | "false";
}

export type PublicAiccSettingsStatus = "loading" | "ready" | "error";

const publicFeatureNames = new Set<PublicAiccSetting["featureName"]>([
  "stt",
  "tts",
  "offline_mode",
]);

export function parsePublicAiccSettings(payload: unknown): PublicAiccSetting[] {
  if (!Array.isArray(payload)) {
    throw new Error("AICC settings response was not an array");
  }

  const seenFeatureNames = new Set<PublicAiccSetting["featureName"]>();

  return payload.map((setting) => {
    if (typeof setting !== "object" || setting === null) {
      throw new Error("AICC settings response contained an invalid setting");
    }

    const { featureName, isEnabled } = setting as Record<string, unknown>;
    if (
      typeof featureName !== "string" ||
      !publicFeatureNames.has(featureName as PublicAiccSetting["featureName"]) ||
      (isEnabled !== "true" && isEnabled !== "false")
    ) {
      throw new Error("AICC settings response violated the public contract");
    }

    const validFeatureName = featureName as PublicAiccSetting["featureName"];
    if (seenFeatureNames.has(validFeatureName)) {
      throw new Error(`AICC settings response duplicated ${validFeatureName}`);
    }
    seenFeatureNames.add(validFeatureName);

    return { featureName: validFeatureName, isEnabled };
  });
}

export async function loadPublicAiccSettings(
  fetchSettings: typeof fetch = fetch,
): Promise<PublicAiccSetting[]> {
  const response = await fetchSettings("/api/aicc/public-settings");
  if (!response.ok) {
    throw new Error(`AICC settings request failed (${response.status})`);
  }

  return parsePublicAiccSettings(await response.json());
}

export function PublicAiccSettingsNotice({
  status,
}: {
  status: Exclude<PublicAiccSettingsStatus, "ready">;
}) {
  return (
    <div
      role="status"
      data-testid="text-settings-status"
      className={`rounded-md border p-3 text-center text-sm ${
        status === "error"
          ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200"
          : "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200"
      }`}
    >
      {status === "error"
        ? "상담 서비스 설정을 불러오지 못했습니다. 잠시 후 새로고침해주세요."
        : "상담 서비스 설정을 확인하고 있습니다..."}
    </div>
  );
}