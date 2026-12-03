export interface RequiredAiccSetting {
  featureName: "realtime_chat" | "stt" | "tts" | "offline_mode";
  isEnabled: "true" | "false";
  description: string;
}

export const REQUIRED_AICC_SETTINGS: readonly RequiredAiccSetting[] = [
  {
    featureName: "realtime_chat",
    isEnabled: "true",
    description: "고객과의 실시간 채팅 상담 기능",
  },
  {
    featureName: "stt",
    isEnabled: "false",
    description: "음성을 텍스트로 변환하는 기능",
  },
  {
    featureName: "tts",
    isEnabled: "false",
    description: "텍스트를 음성으로 변환하는 기능",
  },
  {
    featureName: "offline_mode",
    isEnabled: "false",
    description: "폐쇄망 모드 - 서버 기반 Vosk STT와 Coqui TTS 사용 (인터넷 연결 불필요)",
  },
];

export type RequiredAiccFeatureName = RequiredAiccSetting["featureName"];