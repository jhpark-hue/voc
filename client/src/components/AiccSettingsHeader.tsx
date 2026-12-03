import React from "react";
import { MessageSquare } from "lucide-react";
import { useLocation } from "wouter";
import WorkspaceHeading from "@/components/WorkspaceHeading";

export function AiccSettingsHeader() {
  const [, setLocation] = useLocation();
  return (
    <div className="aat-workspace-intro aat-aicc-settings-intro"><WorkspaceHeading title="AI 상담센터" description="상담 기능과 운영 설정을 관리하세요." eyebrow="AI CONTACT CENTER" actions={<button type="button" className="aat-heading-link" onClick={() => setLocation("/aicc/chat")}><MessageSquare size={15} />채팅 세션 관리</button>} /></div>
  );
}
