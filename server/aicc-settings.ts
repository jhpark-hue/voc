import {
  REQUIRED_AICC_SETTINGS,
  type RequiredAiccSetting,
} from "@shared/aicc-settings";

export { REQUIRED_AICC_SETTINGS, type RequiredAiccSetting } from "@shared/aicc-settings";
import type { AiccSetting } from "@shared/schema";

export async function ensureRequiredAiccSettings(
  settings: AiccSetting[],
  createSetting: (setting: RequiredAiccSetting) => Promise<AiccSetting>,
): Promise<AiccSetting[]> {
  const featureNames = new Set(settings.map((setting) => setting.featureName));

  for (const required of REQUIRED_AICC_SETTINGS) {
    if (!featureNames.has(required.featureName)) {
      settings.push(await createSetting(required));
      featureNames.add(required.featureName);
    }
  }

  return settings;
}

function settingTimestamp(setting: AiccSetting, field: "updatedAt" | "createdAt"): number {
  const value = setting[field];
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

/**
 * Legacy snapshots may contain more than one row for a feature. The most
 * recently updated row is authoritative; the remaining comparisons make the
 * result deterministic even for snapshots with identical timestamps.
 */
export function canonicalizeAiccSettings(settings: Iterable<AiccSetting>): {
  settings: AiccSetting[];
  removedCount: number;
} {
  const canonicalByFeature = new Map<string, AiccSetting>();
  let total = 0;

  for (const setting of settings) {
    total += 1;
    const current = canonicalByFeature.get(setting.featureName);
    if (!current || compareAiccSettingRecency(setting, current) > 0) {
      canonicalByFeature.set(setting.featureName, setting);
    }
  }

  return {
    settings: Array.from(canonicalByFeature.values()),
    removedCount: total - canonicalByFeature.size,
  };
}

function compareAiccSettingRecency(left: AiccSetting, right: AiccSetting): number {
  return (
    settingTimestamp(left, "updatedAt") - settingTimestamp(right, "updatedAt") ||
    settingTimestamp(left, "createdAt") - settingTimestamp(right, "createdAt") ||
    left.id.localeCompare(right.id)
  );
}
