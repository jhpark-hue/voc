import React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

interface SettingsLoadErrorProps {
  isRetrying: boolean;
  onRetry: () => void;
  title?: string;
  description?: string;
}

export function SettingsLoadError({
  isRetrying,
  onRetry,
  title = "설정 목록을 불러오지 못했습니다.",
  description = "네트워크 연결을 확인한 뒤 다시 시도해주세요.",
}: SettingsLoadErrorProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-lg border border-red-200 bg-red-50 px-5 py-7 text-center"
    >
      <AlertCircle aria-hidden="true" className="mb-3 h-6 w-6 text-red-600" />
      <div className="text-sm font-semibold text-red-900">{title}</div>
      <div className="mt-1 text-xs leading-5 text-red-700">
        {description}
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="mt-4 inline-flex h-9 items-center gap-2 rounded-md bg-red-600 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        <RefreshCw aria-hidden="true" className={`h-4 w-4 ${isRetrying ? "animate-spin" : ""}`} />
        {isRetrying ? "다시 불러오는 중..." : "다시 시도"}
      </button>
    </div>
  );
}