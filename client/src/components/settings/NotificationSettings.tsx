import { useState, useEffect } from "react";
import { Bell, BellOff } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

export type NotifKey = "new_assignment" | "deadline_soon" | "extension_result" | "reassign_result";

export interface NotifSettings {
  new_assignment: boolean;
  deadline_soon: boolean;
  extension_result: boolean;
  reassign_result: boolean;
}

const DEFAULT_SETTINGS: NotifSettings = {
  new_assignment: true,
  deadline_soon: true,
  extension_result: true,
  reassign_result: true,
};

const ITEMS: { key: NotifKey; title: string; desc: string }[] = [
  {
    key: "new_assignment",
    title: "새 민원 배정",
    desc: "새 민원이 내 부서로 배정되었을 때 알림을 받습니다.",
  },
  {
    key: "deadline_soon",
    title: "기한 임박",
    desc: "처리기한이 3일 이내로 남은 민원이 있을 때 알림을 받습니다.",
  },
  {
    key: "extension_result",
    title: "연장신청 결과",
    desc: "처리기한 연장 신청이 승인되거나 거부되었을 때 알림을 받습니다.",
  },
  {
    key: "reassign_result",
    title: "재배정 결과",
    desc: "재배정 신청이 처리(승인/거부)되었을 때 알림을 받습니다.",
  },
];

function storageKey(userId: string) {
  return `notif_settings_${userId}`;
}

export function loadNotifSettings(userId: string): NotifSettings {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveNotifSettings(userId: string, s: NotifSettings) {
  localStorage.setItem(storageKey(userId), JSON.stringify(s));
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      aria-checked={on}
      role="switch"
      style={{
        width: 44, height: 24, borderRadius: 12,
        backgroundColor: on ? "#16654E" : "#D1D5DB",
        border: "none", cursor: "pointer",
        position: "relative", flexShrink: 0,
        transition: "background-color 0.2s",
        padding: 0,
      }}
    >
      <span style={{
        position: "absolute", top: 3,
        left: on ? 23 : 3,
        width: 18, height: 18,
        borderRadius: 9, backgroundColor: "#fff",
        boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
        transition: "left 0.2s",
        display: "block",
      }} />
    </button>
  );
}

export default function NotificationSettings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<NotifSettings>({ ...DEFAULT_SETTINGS });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (user?.id) setSettings(loadNotifSettings(String(user.id)));
  }, [user?.id]);

  const handleChange = (key: NotifKey, value: boolean) => {
    const next = { ...settings, [key]: value };
    setSettings(next);
    if (user?.id) {
      saveNotifSettings(String(user.id), next);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    }
  };

  const allOn = Object.values(settings).every(Boolean);
  const handleToggleAll = () => {
    const next = ITEMS.reduce<NotifSettings>(
      (updated, item) => ({ ...updated, [item.key]: !allOn }),
      { ...DEFAULT_SETTINGS },
    );
    setSettings(next);
    if (user?.id) {
      saveNotifSettings(String(user.id), next);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    }
  };

  return (
    <div style={{ maxWidth: 640, fontFamily: FF }}>
      {/* 섹션 헤더 */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <Bell size={18} color="#16654E" />
            <span style={{ fontSize: 16, fontWeight: 700, color: "#111827" }}>알림 설정</span>
          </div>
          <p style={{ fontSize: 13, color: "#6B7280", margin: 0 }}>
            수신할 알림 항목을 선택합니다. 설정은 즉시 저장됩니다.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {saved && (
            <span style={{ fontSize: 12, color: "#15803D", fontWeight: 500 }}>저장됨</span>
          )}
          <button
            onClick={handleToggleAll}
            style={{
              height: 32, padding: "0 14px", fontSize: 13, fontFamily: FF,
              border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff",
              color: "#374151", cursor: "pointer",
              display: "inline-flex", alignItems: "center", gap: 6,
            }}
            onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
            onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
          >
            {allOn ? <BellOff size={13} /> : <Bell size={13} />}
            {allOn ? "전체 끄기" : "전체 켜기"}
          </button>
        </div>
      </div>

      {/* 알림 항목 목록 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 0, border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>
        {ITEMS.map((item, idx) => (
          <div
            key={item.key}
            style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "16px 20px",
              backgroundColor: "#fff",
              borderTop: idx > 0 ? "1px solid #F3F4F6" : "none",
            }}
          >
            <div style={{ flex: 1, marginRight: 24 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "#111827", marginBottom: 3 }}>
                {item.title}
              </div>
              <div style={{ fontSize: 13, color: "#6B7280" }}>
                {item.desc}
              </div>
            </div>
            <Toggle on={settings[item.key]} onChange={v => handleChange(item.key, v)} />
          </div>
        ))}
      </div>

      {/* 안내 문구 */}
      <p style={{ fontSize: 12, color: "#9CA3AF", marginTop: 14 }}>
        * 알림은 상단 내비게이션의 벨 아이콘에서 확인할 수 있습니다.
      </p>
    </div>
  );
}
