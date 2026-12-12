import { useState, useEffect, lazy, Suspense } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import { useAuth } from "@/contexts/AuthContext";
import "@/components/data-screens.css";

const UserManagement = lazy(() => import("@/components/settings/UserManagement"));
const RagDataManagement = lazy(() => import("@/components/settings/RagDataManagement"));
const CallCenterManagement = lazy(() => import("@/components/settings/CallCenterManagement"));
const ApprovalLineManagement = lazy(() => import("@/components/settings/ApprovalLineManagement"));
const DepartmentManagement = lazy(() => import("@/components/settings/DepartmentManagement"));
const NotificationSettings = lazy(() => import("@/components/settings/NotificationSettings"));

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

function TabLoadingFallback() {
  return (
    <div className="aat-table-skeleton" role="status" aria-label="설정 불러오는 중"><i /><i /><i /><span className="sr-only">설정 불러오는 중</span></div>
  );
}

const ADMIN_TABS = [
  { v: "users",          l: "사용자 관리" },
  { v: "rag",            l: "RAG 데이터 관리" },
  { v: "callcenter",     l: "콜센터 연동" },
  { v: "approval-lines", l: "결재 라인" },
  { v: "departments",    l: "부서변경 이력" },
] as const;

const DEPT_TABS = [
  { v: "approval-lines", l: "결재 라인 관리" },
  { v: "notifications",  l: "알림 설정" },
] as const;

export default function Settings() {
  const { user, isLoading } = useAuth();

  const isAdmin = user?.role === "admin";
  const isDeptOrApprover = user?.role === "department" || user?.role === "approver";

  const [activeTab, setActiveTab] = useState("approval-lines");

  useEffect(() => {
    if (user) {
      setActiveTab(isDeptOrApprover ? "approval-lines" : "users");
    }
  }, [user, isDeptOrApprover]);

  if (isLoading) {
    return (
      <div className="aat-data-screen aat-settings-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
        <Navigation />
        <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px" }}>
          <div style={{ textAlign: "center", padding: "48px 0", fontSize: 14, color: "#6B7280" }}>로딩 중...</div>
        </div>
      </div>
    );
  }

  const tabs = isDeptOrApprover ? DEPT_TABS : ADMIN_TABS;

  return (
    <div className="aat-data-screen aat-settings-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 60px" }}>
        <div className="aat-workspace-intro"><WorkspaceHeading title="환경설정" description="사용자와 업무 규칙을 일관되게 관리하세요." eyebrow="ADMINISTRATION" /></div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          {/* 탭 헤더 — 좌측 정렬, auto 너비 */}
          <TabsList
            className="aat-workspace-subnav"
            style={{
              display: "flex",
              alignItems: "flex-end",
              width: "100%",
              backgroundColor: "transparent",
              borderBottom: "1px solid #E5E7EB",
              borderRadius: 0,
              padding: 0,
              height: "auto",
              gap: 0,
              justifyContent: "flex-start",
            }}
          >
            {tabs.map(tab => (
              <TabsTrigger
                key={tab.v}
                value={tab.v}
                data-testid={`tab-${tab.v}`}
                style={{
                  flexShrink: 0,
                  borderRadius: 0,
                  backgroundColor: "transparent",
                  fontFamily: FF,
                  fontSize: 15,
                  fontWeight: activeTab === tab.v ? 700 : 400,
                  color: activeTab === tab.v ? "#16654E" : "#6B7280",
                  borderBottom: activeTab === tab.v ? "2px solid #16654E" : "2px solid transparent",
                  padding: "12px 20px",
                  boxShadow: "none",
                  whiteSpace: "nowrap",
                }}
                className="data-[state=active]:shadow-none data-[state=active]:bg-transparent"
              >
                {tab.l}
              </TabsTrigger>
            ))}
          </TabsList>

          {/* 콘텐츠 영역 */}
          {isAdmin && (
            <>
              <TabsContent value="users" style={{ marginTop: 28 }}>
                {activeTab === "users" && (
                  <Suspense fallback={<TabLoadingFallback />}>
                    <UserManagement />
                  </Suspense>
                )}
              </TabsContent>

              <TabsContent value="rag" style={{ marginTop: 28 }}>
                {activeTab === "rag" && (
                  <Suspense fallback={<TabLoadingFallback />}>
                    <RagDataManagement />
                  </Suspense>
                )}
              </TabsContent>

              <TabsContent value="callcenter" style={{ marginTop: 28 }}>
                {activeTab === "callcenter" && (
                  <Suspense fallback={<TabLoadingFallback />}>
                    <CallCenterManagement />
                  </Suspense>
                )}
              </TabsContent>

              <TabsContent value="departments" style={{ marginTop: 28 }}>
                {activeTab === "departments" && (
                  <Suspense fallback={<TabLoadingFallback />}>
                    <DepartmentManagement />
                  </Suspense>
                )}
              </TabsContent>
            </>
          )}

          <TabsContent value="approval-lines" style={{ marginTop: 28 }}>
            {activeTab === "approval-lines" && (
              <Suspense fallback={<TabLoadingFallback />}>
                <ApprovalLineManagement currentUser={user} />
              </Suspense>
            )}
          </TabsContent>

          {isDeptOrApprover && (
            <TabsContent value="notifications" style={{ marginTop: 28 }}>
              {activeTab === "notifications" && (
                <Suspense fallback={<TabLoadingFallback />}>
                  <NotificationSettings />
                </Suspense>
              )}
            </TabsContent>
          )}
        </Tabs>
      </div>
      <SiteFooter />
    </div>
  );
}
