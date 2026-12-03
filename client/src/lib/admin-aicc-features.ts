import {
  REQUIRED_AICC_SETTINGS,
  type RequiredAiccFeatureName,
} from "@shared/aicc-settings";

export type AiccFeatureIcon = "phone" | "mic" | "volume" | "offline";

const FEATURE_PRESENTATION: Record<
  RequiredAiccFeatureName,
  { label: string; icon: AiccFeatureIcon }
> = {
  realtime_chat: { label: "실시간 채팅", icon: "phone" },
  stt: { label: "음성 인식 (STT)", icon: "mic" },
  tts: { label: "음성 합성 (TTS)", icon: "volume" },
  offline_mode: { label: "폐쇄망 모드", icon: "offline" },
};

export const ADMIN_AICC_FEATURES = REQUIRED_AICC_SETTINGS.map(
  ({ featureName, description }) => ({
    key: featureName,
    description,
    ...FEATURE_PRESENTATION[featureName],
  }),
);