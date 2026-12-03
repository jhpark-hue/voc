import React from "react";
import { Phone, Mic, Volume2, WifiOff } from "lucide-react";
import type { AiccSetting } from "@shared/schema";
import { Switch } from "@/components/ui/switch";
import {
  ADMIN_AICC_FEATURES,
  type AiccFeatureIcon,
} from "@/lib/admin-aicc-features";

const FEATURE_ICONS: Record<AiccFeatureIcon, typeof Phone> = {
  phone: Phone,
  mic: Mic,
  volume: Volume2,
  offline: WifiOff,
};

interface AiccFeatureCardsProps {
  settings: AiccSetting[];
  isUpdating: boolean;
  onToggle: (id: string, currentEnabled: string) => void;
}

export function AiccFeatureCards({
  settings,
  isUpdating,
  onToggle,
}: AiccFeatureCardsProps) {
  const getFeatureSetting = (featureName: string) =>
    settings.find((setting) => setting.featureName === featureName);

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {ADMIN_AICC_FEATURES.map(({ key, icon, label, description }) => {
        const Icon = FEATURE_ICONS[icon];
        const setting = getFeatureSetting(key);
        const isOn = setting?.isEnabled === "true";
        return (
          <div
            key={key}
            data-feature-name={key}
            className="flex min-w-0 items-center gap-3 p-4 sm:gap-4 sm:p-5"
            style={{
              border: "1px solid #E5E7EB", borderRadius: 10,
              background: "#fff",
            }}
          >
            <div style={{
              width: 48, height: 48, borderRadius: 10,
              background: "#EFF6FF", display: "flex",
              alignItems: "center", justifyContent: "center", flexShrink: 0,
            }}>
              <Icon style={{ width: 22, height: 22, color: "#2563EB" }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: "#111827", marginBottom: 2 }}>{label}</div>
              <div style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.4, overflowWrap: "anywhere" }}>{description}</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {setting ? (
                <>
                  <Switch
                    aria-label={`${label} 전환`}
                    checked={isOn}
                    onCheckedChange={() => onToggle(setting.id, setting.isEnabled)}
                    disabled={isUpdating}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600, color: isOn ? "#2563EB" : "#9CA3AF", minWidth: 24 }}>
                    {isOn ? "ON" : "OFF"}
                  </span>
                </>
              ) : (
                <span style={{ fontSize: 13, color: "#9CA3AF" }}>-</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}