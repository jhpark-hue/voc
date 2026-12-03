import { useState, useRef, useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useQuery } from "@tanstack/react-query";
import { Bell, UserRound, LogOut, Menu, X, ChevronRight, Building2, ListTodo, CircleCheck, Activity, ChartColumn, Settings2, ShieldCheck, Headset } from "lucide-react";
import type { Petition } from "@shared/schema";
import logoImg from "../assets/logo.png";
import "./auth-chrome.css";

function fmtDate(d: string | Date | null | undefined) {
  if (!d) return "-";
  const dt = new Date(d);
  return `${dt.getFullYear()}.${String(dt.getMonth() + 1).padStart(2, "0")}.${String(dt.getDate()).padStart(2, "0")}`;
}

type NotifItem = {
  petition: Petition;
  type: "reassign_rejected" | "deadline_rejected" | "deadline_approved" | "reassigned";
};

const NOTIF_CONFIG: Record<NotifItem["type"], { label: string; tone: string; desc: string }> = {
  reassign_rejected: { label: "재배정 거부", tone: "danger", desc: "재배정 신청이 거부되었습니다." },
  deadline_rejected: { label: "기한연장 거부", tone: "danger", desc: "처리기한 연장 신청이 거부되었습니다." },
  deadline_approved: { label: "기한연장 승인", tone: "success", desc: "처리기한 연장이 승인되었습니다." },
  reassigned: { label: "재배정", tone: "notice", desc: "민원이 재배정 처리되었습니다." },
};

export default function Navigation() {
  const [location, setLocation] = useLocation();
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const [showNotif, setShowNotif] = useState(false);
  const [showMobileNav, setShowMobileNav] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showMobileNav) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowMobileNav(false);
        menuRef.current?.focus();
      }
      if (event.key === "Tab") {
        const buttons = drawerRef.current?.querySelectorAll<HTMLButtonElement>("button");
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", handleKey); };
  }, [showMobileNav]);

  const { data: allPetitions = [] } = useQuery<Petition[]>({
    queryKey: ["/api/petitions"],
    refetchInterval: 30000,
    staleTime: 0,
  });

  const isDeptOrApprover = user?.role === "department" || user?.role === "approver";
  const deptNotifs: NotifItem[] = isDeptOrApprover
    ? [
        ...allPetitions.filter(p => p.rejectionRequestStatus === "rejected").map(p => ({ petition: p, type: "reassign_rejected" as const })),
        ...allPetitions.filter(p => p.deadlineExtensionStatus === "rejected").map(p => ({ petition: p, type: "deadline_rejected" as const })),
        ...allPetitions.filter(p => p.deadlineExtensionStatus === "approved").map(p => ({ petition: p, type: "deadline_approved" as const })),
      ]
    : [];
  const adminNotifs: NotifItem[] = !isDeptOrApprover
    ? allPetitions.filter(p => p.status === "재배정").map(p => ({ petition: p, type: "reassigned" as const }))
    : [];
  const notifItems = isDeptOrApprover ? deptNotifs : adminNotifs;
  const notifCount = notifItems.length;
  const notifLabel = notifCount > 99 ? "99+" : notifCount > 0 ? String(notifCount) : "";

  useEffect(() => {
    if (!showNotif) return;
    const handler = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setShowNotif(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowNotif(false);
        bellRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", handler); document.removeEventListener("keydown", onEscape); };
  }, [showNotif]);

  useEffect(() => {
    setShowMobileNav(false);
  }, [location]);

  const handleLogout = async () => {
    try {
      await logout();
      toast({ title: "로그아웃", description: "로그아웃되었습니다." });
      setLocation("/login");
    } catch {
      toast({ title: "오류", description: "로그아웃 중 오류가 발생했습니다.", variant: "destructive" });
    }
  };

  const navItems = [
    { label: "민원 관리", path: "/", icon: ListTodo, roles: ["admin", "department", "approver"] },
    { label: "답변완료", path: "/completed-petitions", icon: CircleCheck, roles: ["admin", "department", "approver"] },
    { label: "실시간 현황", path: "/realtime-dashboard", icon: Activity, roles: ["admin", "department", "approver"] },
    { label: "통계 대시보드", path: "/dashboard", icon: ChartColumn, roles: ["admin"] },
    { label: "관리자", path: "/admin", icon: ShieldCheck, roles: ["admin"] },
    { label: "AI 상담센터", path: "/aicc/settings", icon: Headset, roles: ["admin"] },
    { label: "환경설정", path: "/settings", icon: Settings2, roles: ["admin", "department"] },
  ];
  const visible = navItems.filter(item => !user?.role || item.roles.includes(user.role));
  const isActive = (path: string) =>
    location === path ||
    (path === "/" && (location.startsWith("/petition/") || location === "/petition-form")) ||
    (path === "/aicc/settings" && location.startsWith("/aicc/")) ||
    (path !== "/" && location.startsWith(`${path}/`));
  const notifTitle = isDeptOrApprover ? `알림 (${notifCount}건)` : `재배정 알림 (${notifCount}건)`;
  const notifEmpty = isDeptOrApprover ? "새 알림이 없습니다." : "재배정된 민원이 없습니다.";
  const currentLabel = location.startsWith("/petition/") ? "민원 상세" : location === "/petition-form" ? "민원 등록" : visible.find(item => isActive(item.path))?.label || "워크스페이스";
  const roleLabel = user?.role === "admin" ? "관리자" : user?.role === "approver" ? "결재 승인자" : "부서 담당자";

  return (
    <>
    <a className="aat-skip-link" href="#workspace-content">본문으로 이동</a>
    {showMobileNav && <div className="aat-drawer-backdrop" onClick={() => { setShowMobileNav(false); menuRef.current?.focus(); }} />}
    <aside ref={drawerRef} id="workspace-navigation" className={`aat-workspace-sidebar${showMobileNav ? " is-expanded" : ""}`} aria-label="업무 워크스페이스">
      <div className="aat-sidebar-brand-row">
        <button className="aat-brand" onClick={() => setLocation("/")} aria-label="홈으로 이동">
          <img src={logoImg} alt="A²T" />
          <span className="aat-brand-copy"><strong>AI-PMP</strong><small>민원 업무 플랫폼</small></span>
        </button>
        <button className="aat-drawer-close" aria-label="메뉴 닫기" onClick={() => { setShowMobileNav(false); menuRef.current?.focus(); }}><X size={20} /></button>
      </div>
      <div className="aat-workspace-label"><Building2 size={19} /><div>통합 민원관리<small>업무 워크스페이스</small></div></div>
      <nav className="aat-nav" aria-label="주 메뉴">
        <div className="aat-nav-label">WORKSPACE</div>
        <ul>{visible.map(item => {
          const active = isActive(item.path);
          const Icon = item.icon;
          return <li key={item.path}><button onClick={() => setLocation(item.path)} data-testid={`nav-${item.path.replace("/", "") || "home"}`} aria-current={active ? "page" : undefined} className={`aat-nav-link${active ? " is-active" : ""}`}><Icon size={18} strokeWidth={1.6} /><span>{item.label}</span></button></li>;
        })}</ul>
      </nav>
      <div className="aat-sidebar-bottom"><strong>접수부터 답변까지, 빈틈없이.</strong><p>AI 기반 민원 업무 지원</p><span>A²T / AI-PMP</span></div>
    </aside>
    <header className="aat-chrome-header">
      <div className="aat-chrome-inner">
        <div className="aat-brand-row">
          <div className="aat-header-context">
            <button ref={menuRef} className="aat-menu-toggle" onClick={() => setShowMobileNav(v => !v)} aria-label="메뉴 열기" aria-expanded={showMobileNav} aria-controls="workspace-navigation"><Menu size={21} /></button>
            <div className="aat-breadcrumb"><span>워크스페이스</span><ChevronRight size={13} /><strong>{currentLabel}</strong></div>
          </div>
          <div className="aat-account-actions">
            <div className="aat-notif-wrap" ref={bellRef}>
              <button
                className={`aat-icon-button${showNotif ? " is-open" : ""}`}
                onClick={() => setShowNotif(v => !v)}
                data-testid="button-notifications"
                aria-label={`알림 ${notifCount}건`}
                aria-expanded={showNotif}
                aria-haspopup="dialog"
              >
                <Bell size={19} strokeWidth={1.8} />
                {notifCount > 0 && <span className="aat-notif-count">{notifLabel}</span>}
              </button>
              {showNotif && (
                <section role="dialog" className="aat-notif-panel" data-testid="dropdown-notifications" aria-label={notifTitle}>
                  <div className="aat-notif-heading">
                    <span className="aat-eyebrow">업무 알림</span>
                    <strong>{notifTitle}</strong>
                  </div>
                  <div className="aat-notif-list">
                    {notifItems.length === 0 ? (
                      <div className="aat-notif-empty"><span className="aat-empty-mark"><Bell size={17} /></span>{notifEmpty}</div>
                    ) : (
                      notifItems.slice(0, 20).map(item => {
                        const cfg = NOTIF_CONFIG[item.type];
                        const p = item.petition;
                        return (
                          <button
                            key={`${p.id}-${item.type}`}
                            className="aat-notif-item"
                            onClick={() => { setLocation(`/petition/${p.id}`); setShowNotif(false); }}
                          >
                            <span className={`aat-notif-tag ${cfg.tone}`}>{cfg.label}</span>
                            <strong>{p.title || "제목 없음"}</strong>
                            <small>{cfg.desc} · {fmtDate(p.updatedAt ?? p.createdAt)}</small>
                          </button>
                        );
                      })
                    )}
                  </div>
                </section>
              )}
            </div>
            <div className="aat-profile" title={user?.username || undefined}>
              <span className="aat-avatar"><UserRound size={17} strokeWidth={1.8} /></span>
              <span className="aat-profile-copy"><span className="aat-username" data-testid="text-username">{user?.username}</span><small>{roleLabel}</small></span>
            </div>
            <button className="aat-icon-button aat-logout" onClick={handleLogout} data-testid="button-logout" title="로그아웃" aria-label="로그아웃">
              <LogOut size={18} strokeWidth={1.8} />
              <span>로그아웃</span>
            </button>
          </div>
        </div>
      </div>
    </header>
    <span id="workspace-content" tabIndex={-1} />
    </>
  );
}
