import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { AlertTriangle, ChevronLeft, ChevronDown, ChevronRight, X, Plus, Check, Clock, Loader2, CheckCircle2, Brain, Database, FileText, Sparkles } from "lucide-react";
import type { Petition } from "@shared/schema";
import Navigation from "@/components/Navigation";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import SiteFooter from "@/components/SiteFooter";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import CompletedPetitionDetail from "@/pages/completed-petition-detail";
import { RESPONSE_TONES, RESPONSE_LENGTHS } from "@shared/constants";
import { useAuth } from "@/contexts/AuthContext";
import "@/components/data-screens.css";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

/* ══════════════════════════════════════════════════════════════
   부서 데이터
══════════════════════════════════════════════════════════════ */
const DEPT_GROUPS = [
  {
    label: "전체",
    departments: [
      "감사실","고객홍보처","전략기획처","혁신상생처","재무계약처",
      "인재경영처","디지털혁신처","정보보안센터",
      "영업기획처","영업운영처","승무처",
      "안전경영처","산업재난안전처","차량기술처","시설기술처",
      "운영상황센터","인재개발원","운전교육센터",
      "수서승무센터","부산승무센터","광주승무센터",
      "수서관리역","동탄역","평택지제역","분당IDC",
    ],
  },
  {
    label: "운영본부",
    departments: [
      "감사실","고객홍보처","전략기획처","혁신상생처","재무계약처",
      "인재경영처","디지털혁신처","정보보안센터",
      "영업기획처","영업운영처","승무처",
      "안전경영처","산업재난안전처","차량기술처","시설기술처",
    ],
  },
  {
    label: "센터",
    departments: ["운영상황센터","인재개발원","운전교육센터","수서승무센터","부산승무센터","광주승무센터"],
  },
  {
    label: "지역",
    departments: ["수서관리역","동탄역","평택지제역","분당IDC"],
  },
];
const ALL_DEPARTMENTS = DEPT_GROUPS[0].departments;

/* ══════════════════════════════════════════════════════════════
   카테고리 계층 구조
══════════════════════════════════════════════════════════════ */
const PETITION_TYPES = ["궁금합니다", "불편했어요", "제안합니다", "칭찬합니다", "기타"];

const MAIN_CATEGORIES: Record<string, string[]> = {
  "궁금합니다": ["예약·발권", "할인·혜택", "결제·환불", "열차이용", "앱·홈페이지", "시설·편의", "기타"],
  "불편했어요": ["예약·발권", "할인·혜택", "결제·환불", "열차이용", "앱·홈페이지", "시설·편의", "안전·사고", "기타"],
  "제안합니다": ["서비스개선", "시설개선", "앱·홈페이지개선", "운영개선", "기타"],
  "칭찬합니다": ["직원서비스", "열차이용", "시설·편의", "앱·홈페이지", "기타"],
  "기타": ["일반문의", "기타"],
};

const SUB_CATEGORIES: Record<string, string[]> = {
  "예약·발권": ["예매", "취소·반환", "변경", "선물하기", "단체예매", "기타"],
  "할인·혜택": ["회원할인", "동반할인", "정기권", "마일리지", "기타"],
  "결제·환불": ["결제오류", "환불지연", "부분환불", "취소수수료", "기타"],
  "열차이용": ["승하차", "좌석", "수하물", "지연·연착", "환승", "기타"],
  "앱·홈페이지": ["앱오류", "회원가입·로그인", "결제", "예매", "기타"],
  "시설·편의": ["화장실", "수유실", "Wi-Fi", "편의점", "라운지", "기타"],
  "안전·사고": ["안전신고", "유실물", "민원·분쟁", "기타"],
  "서비스개선": ["예매서비스", "승객서비스", "기타"],
  "시설개선": ["역사시설", "열차내부", "기타"],
  "앱·홈페이지개선": ["UI/UX", "기능개선", "기타"],
  "운영개선": ["열차운영", "직원응대", "기타"],
  "직원서비스": ["승무원", "역무원", "고객센터", "기타"],
  "일반문의": ["일반"],
  "기타": ["기타"],
};

const DETAIL_CATEGORIES: Record<string, string[]> = {
  "예매": ["좌석선택", "왕복예매", "특가예매", "기타"],
  "취소·반환": ["전액환불", "부분환불", "취소수수료", "기타"],
  "변경": ["날짜변경", "좌석변경", "기타"],
  "선물하기": ["선물받기", "선물취소", "기타"],
  "환불지연": ["처리지연", "미입금", "기타"],
  "부분환불": ["일부좌석", "기타"],
  "승하차": ["탑승 전", "탑승 중", "하차", "기타"],
  "좌석": ["좌석배정", "좌석불량", "기타"],
  "지연·연착": ["지연안내", "보상", "기타"],
  "기타": ["기타"],
};

/* ══════════════════════════════════════════════════════════════
   날짜 포맷
══════════════════════════════════════════════════════════════ */
function fmt(d?: string | Date | null) {
  if (!d) return "-";
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? "-" : dt.toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" });
}

/* ══════════════════════════════════════════════════════════════
   상태 배지
══════════════════════════════════════════════════════════════ */
function StatusBadge({ status }: { status: string }) {
  const cfg: Record<string, { border: string; color: string; bg: string }> = {
    "접수":   { border: "1px solid #6C6C6C", color: "#6C6C6C", bg: "transparent" },
    "처리중": { border: "1px solid #246BEB", color: "#246BEB", bg: "transparent" },
    "재배정": { border: "none",              color: "#fff",    bg: "#F48613"      },
  };
  const s = cfg[status] ?? cfg["접수"];
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      padding: "3px 10px", fontSize: 12, fontWeight: 600,
      borderRadius: 4, border: s.border, color: s.color,
      backgroundColor: s.bg, whiteSpace: "nowrap", flexShrink: 0, fontFamily: FF,
    }}>
      {status}
    </span>
  );
}

/* ══════════════════════════════════════════════════════════════
   구분선
══════════════════════════════════════════════════════════════ */
const HR = () => <div style={{ height: 1, backgroundColor: "#E1E1E1", margin: "0 60px" }} />;

/* ══════════════════════════════════════════════════════════════
   인라인 드롭다운 (분류설정용)
══════════════════════════════════════════════════════════════ */
function InlineDropdown({
  value, options, placeholder, onChange, disabled,
}: {
  value: string; options: string[]; placeholder: string;
  onChange: (v: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  return (
    <div ref={ref} style={{ position: "relative", flex: 1, minWidth: 0 }}>
      <button
        onClick={() => !disabled && setOpen(o => !o)}
        style={{
          width: "100%", height: 40,
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6,
          padding: "0 12px",
          border: `1px solid ${open ? "#246BEB" : "#E5E7EB"}`,
          borderRadius: 6, backgroundColor: disabled ? "#F9FAFB" : "#fff",
          cursor: disabled ? "default" : "pointer",
          fontSize: 14, color: value ? "#111827" : "#9CA3AF", fontFamily: FF,
          outline: "none",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {value || placeholder}
        </span>
        <ChevronDown
          size={14}
          color={disabled ? "#D1D5DB" : "#6B7280"}
          style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}
        />
      </button>

      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0,
          backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 6,
          boxShadow: "0 4px 16px rgba(0,0,0,0.1)", zIndex: 200, maxHeight: 220, overflowY: "auto",
        }}>
          {options.map(opt => (
            <button
              key={opt}
              onClick={() => { onChange(opt); setOpen(false); }}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                width: "100%", padding: "10px 14px", border: "none", cursor: "pointer",
                fontSize: 14, fontFamily: FF, color: "#111827", textAlign: "left",
                backgroundColor: opt === value ? "#EFF6FF" : "transparent",
              }}
              onMouseEnter={e => { if (opt !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
              onMouseLeave={e => { if (opt !== value) (e.currentTarget as HTMLElement).style.backgroundColor = opt === value ? "#EFF6FF" : "transparent"; }}
            >
              <span>{opt}</span>
              {opt === value && <Check size={13} color="#246BEB" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   부서 선택 패널 (petition-list의 DepartmentMultiSelect와 동일한 패널)
══════════════════════════════════════════════════════════════ */
function DeptSelectPanel({
  mode, values, onSave, onClose,
}: {
  mode: "single" | "multi";
  values: string[];
  onSave: (v: string[]) => void;
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState("전체");
  const [pending, setPending] = useState<Set<string>>(new Set(values));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [onClose]);

  const group = DEPT_GROUPS.find(g => g.label === activeTab)!;
  const pendingList = Array.from(pending);

  const toggleDept = (dept: string) => {
    if (mode === "single") {
      setPending(new Set([dept]));
    } else {
      const n = new Set(pending);
      n.has(dept) ? n.delete(dept) : n.add(dept);
      setPending(n);
    }
  };

  const handleConfirm = () => {
    onSave(Array.from(pending));
    onClose();
  };

  return (
    <div
      ref={ref}
      style={{
        position: "absolute",
        top: "calc(100% + 4px)",
        left: 0,
        width: "min(680px, 90vw)",
        backgroundColor: "#fff",
        border: "1px solid #E5E7EB",
        borderRadius: 8,
        boxShadow: "0 8px 32px rgba(0,0,0,0.14)",
        zIndex: 9999,
        fontFamily: FF,
      }}
    >
      {/* 선택된 칩 (멀티 모드) */}
      {mode === "multi" && pendingList.length > 0 && (
        <div style={{ padding: "8px 16px", borderBottom: "1px solid #F3F4F6", display: "flex", flexWrap: "wrap", gap: 6 }}>
          {pendingList.map(d => (
            <span key={d} style={{
              display: "inline-flex", alignItems: "center", gap: 4,
              padding: "3px 8px", backgroundColor: "#fff", color: "#111827",
              border: "1px solid #E5E7EB", borderRadius: 4, fontSize: 12,
            }}>
              {d}
              <button onClick={() => toggleDept(d)} style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", color: "#9CA3AF" }}>
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* 본문 */}
      <div style={{ display: "flex", height: 260 }}>
        {/* 좌: 탭 */}
        <div style={{ width: 130, borderRight: "1px solid #F3F4F6", padding: "8px 0", flexShrink: 0, overflowY: "auto" }}>
          {DEPT_GROUPS.map(g => {
            const isActive = activeTab === g.label;
            const selCount = g.label === "전체" ? pending.size : g.departments.filter(d => pending.has(d)).length;
            return (
              <button key={g.label} onClick={() => setActiveTab(g.label)} style={{
                width: "100%", textAlign: "left", padding: "10px 16px",
                fontSize: 14, fontWeight: isActive ? 600 : 400,
                color: isActive ? "#246BEB" : "#374151",
                backgroundColor: isActive ? "#EFF6FF" : "transparent",
                border: "none", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "space-between",
                fontFamily: FF,
              }}>
                <span>{g.label}</span>
                {selCount > 0 && (
                  <span style={{
                    width: 18, height: 18, backgroundColor: "#246BEB", color: "#fff",
                    borderRadius: 99, fontSize: 11, fontWeight: 700,
                    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                  }}>{selCount > 99 ? "99+" : selCount}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* 우: 체크박스 그리드 */}
        <div style={{ flex: 1, padding: "16px 20px", overflowY: "auto" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: "12px 16px" }}>
            {group.departments.map(dept => {
              const checked = pending.has(dept);
              return (
                <label key={dept} onClick={() => toggleDept(dept)} style={{
                  display: "flex", alignItems: "center", gap: 8,
                  cursor: "pointer", fontSize: 13, fontFamily: FF,
                  color: checked ? "#246BEB" : "#374151",
                  fontWeight: checked ? 500 : 400,
                  whiteSpace: "nowrap",
                }}>
                  <span style={{
                    width: 15, height: 15, borderRadius: 3, flexShrink: 0,
                    border: `1.5px solid ${checked ? "#246BEB" : "#D1D5DB"}`,
                    backgroundColor: checked ? "#246BEB" : "#fff",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    transition: "all 0.1s",
                  }}>
                    {checked && <Check size={9} color="#fff" strokeWidth={3} />}
                  </span>
                  <span style={{ userSelect: "none" }}>
                    {dept}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* 하단 버튼 */}
      <div style={{ padding: "10px 16px", borderTop: "1px solid #F3F4F6", display: "flex", justifyContent: "flex-end" }}>
        <button onClick={handleConfirm} style={{
          padding: "7px 28px", fontSize: 14, fontWeight: 600,
          color: "#fff", backgroundColor: "#246BEB",
          border: "none", borderRadius: 6, cursor: "pointer", fontFamily: FF,
        }}>확인</button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   AI 추천 배정 카드
══════════════════════════════════════════════════════════════ */
function AiAssignCard({
  petition,
  petitionType, mainCat, subCat, detailCat,
  setPetitionType, setMainCat, setSubCat, setDetailCat,
  department, setDepartment,
  collabDepts, setCollabDepts,
}: {
  petition: Petition;
  petitionType: string; mainCat: string; subCat: string; detailCat: string;
  setPetitionType: (v: string) => void; setMainCat: (v: string) => void;
  setSubCat: (v: string) => void; setDetailCat: (v: string) => void;
  department: string; setDepartment: (v: string) => void;
  collabDepts: string[]; setCollabDepts: (v: string[]) => void;
}) {
  const [deptPanelOpen, setDeptPanelOpen] = useState(false);
  const [collabPanelOpen, setCollabPanelOpen] = useState(false);

  const deptBtnRef = useRef<HTMLButtonElement>(null);
  const collabAddBtnRef = useRef<HTMLButtonElement>(null);

  const mainOpts = petitionType ? (MAIN_CATEGORIES[petitionType] ?? []) : [];
  const subOpts = mainCat ? (SUB_CATEGORIES[mainCat] ?? []) : [];
  const detailOpts = subCat ? (DETAIL_CATEGORIES[subCat] ?? []) : [];

  const handleTypeChange = (v: string) => { setPetitionType(v); setMainCat(""); setSubCat(""); setDetailCat(""); };
  const handleMainChange = (v: string) => { setMainCat(v); setSubCat(""); setDetailCat(""); };
  const handleSubChange = (v: string) => { setSubCat(v); setDetailCat(""); };

  return (
    <div className="aat-dept-assignment" style={{
      margin: "0 60px",
      backgroundColor: "#F5F7FA",
      border: "1px solid #E5E7EB",
      borderRadius: 8,
      padding: "28px 28px 32px",
    }}>
      {/* 카드 헤더: 타이틀 19px + 안내문구 12px 간격 우측 */}
      <div style={{ display: "flex", alignItems: "center", marginBottom: 22 }}>
        <span style={{ fontSize: 19, fontWeight: 700, color: "#111827", fontFamily: FF }}>AI 추천 배정</span>
        <span style={{ fontSize: 12, color: "#9CA3AF", fontFamily: FF, marginLeft: 12 }}>AI가 추천한 값입니다. 필요 시 눌러서 수정하세요.</span>
      </div>

      {/* 분류설정 — 레이블 좌측, 드롭다운 우측 (같은 행) */}
      <div style={{ display: "flex", alignItems: "center", gap: 0, marginBottom: 20 }}>
        <span style={{ fontSize: 13, color: "#6B7280", minWidth: 68, flexShrink: 0, fontFamily: FF }}>분류설정</span>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flex: 1 }}>
          <InlineDropdown
            value={petitionType} options={PETITION_TYPES}
            placeholder="민원유형" onChange={handleTypeChange}
          />
          <ChevronRight size={12} color="#D1D5DB" style={{ flexShrink: 0 }} />
          <InlineDropdown
            value={mainCat} options={mainOpts}
            placeholder="대분류" onChange={handleMainChange}
            disabled={!petitionType}
          />
          <ChevronRight size={12} color="#D1D5DB" style={{ flexShrink: 0 }} />
          <InlineDropdown
            value={subCat} options={subOpts}
            placeholder="중분류" onChange={handleSubChange}
            disabled={!mainCat}
          />
          <ChevronRight size={12} color="#D1D5DB" style={{ flexShrink: 0 }} />
          <InlineDropdown
            value={detailCat} options={detailOpts}
            placeholder="소분류" onChange={setDetailCat}
            disabled={!subCat || detailOpts.length === 0}
          />
        </div>
      </div>

      {/* 주관부서 — 레이블 좌측, 버튼 우측 (같은 행) */}
      <div style={{ display: "flex", alignItems: "center", gap: 0, marginBottom: 20, position: "relative" }}>
        <span style={{ fontSize: 13, color: "#6B7280", minWidth: 68, flexShrink: 0, fontFamily: FF }}>주관부서</span>
        <div style={{ flex: 1, position: "relative" }}>
          <button
            ref={deptBtnRef}
            onClick={() => setDeptPanelOpen(true)}
            style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
              width: "100%", maxWidth: 260, height: 40,
              padding: "0 12px",
              border: "1px solid #E5E7EB", borderRadius: 6,
              backgroundColor: "#fff", cursor: "pointer",
              fontSize: 14, color: department ? "#111827" : "#9CA3AF",
              fontFamily: FF, outline: "none",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {department || "부서 선택"}
            </span>
            <ChevronDown size={14} color="#6B7280" style={{ flexShrink: 0 }} />
          </button>
          {deptPanelOpen && (
            <DeptSelectPanel
              mode="single"
              values={department ? [department] : []}
              onSave={v => setDepartment(v[0] ?? "")}
              onClose={() => setDeptPanelOpen(false)}
            />
          )}
        </div>
      </div>

      {/* 협조부서 — 레이블 좌측, 칩+추가버튼 우측 (같은 행) */}
      <div style={{ display: "flex", alignItems: "center", gap: 0 }}>
        <span style={{ fontSize: 13, color: "#6B7280", minWidth: 68, flexShrink: 0, fontFamily: FF }}>협조부서</span>
        <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {collabDepts.map(d => (
            <span key={d} style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              backgroundColor: "#fff", border: "1px solid #E5E7EB",
              borderRadius: 4, height: 40, padding: "0 12px",
              fontSize: 13, color: "#111827", fontFamily: FF,
            }}>
              {d}
              <button onClick={() => setCollabDepts(collabDepts.filter(x => x !== d))}
                style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 0 }}>
                <X size={12} color="#9CA3AF" />
              </button>
            </span>
          ))}
          <div style={{ position: "relative" }}>
            <button
              ref={collabAddBtnRef}
              onClick={() => setCollabPanelOpen(true)}
              style={{
                display: "inline-flex", alignItems: "center", gap: 5,
                border: "1px dashed #246BEB", borderRadius: 4,
                height: 40, padding: "0 14px", background: "transparent",
                cursor: "pointer", fontSize: 13, color: "#246BEB", fontFamily: FF,
              }}
            >
              <Plus size={13} />추가
            </button>
            {collabPanelOpen && (
              <DeptSelectPanel
                mode="multi"
                values={collabDepts}
                onSave={setCollabDepts}
                onClose={() => setCollabPanelOpen(false)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   날짜 포맷 (부서 담당자 뷰용)
══════════════════════════════════════════════════════════════ */
function fmtDate(d?: string | Date | null) {
  if (!d) return "-";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return "-";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

/* ══════════════════════════════════════════════════════════════
   분류경로 텍스트
══════════════════════════════════════════════════════════════ */
function classPath(p: Petition) {
  const parts = [p.category, p.categoryMain, p.categorySub, p.categoryDetail].filter(Boolean);
  return parts.length ? parts.join(" > ") : "-";
}

/* ══════════════════════════════════════════════════════════════
   아코디언 행 (부서 담당자 뷰)
══════════════════════════════════════════════════════════════ */
function AccordionRow({ label, count, children }: { label: string; count?: number; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderTop: "1px solid #E5E7EB" }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "16px 0", background: "none", border: "none", cursor: "pointer",
          fontSize: 14, fontWeight: 600, color: "#374151", fontFamily: FF,
        }}
      >
        <span>
          {label}
          {count !== undefined && (
            <span style={{ marginLeft: 6, fontSize: 13, fontWeight: 400, color: "#6B7280" }}>({count}건)</span>
          )}
        </span>
        <ChevronDown size={16} color="#6B7280" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
      </button>
      {open && children && (
        <div style={{ paddingBottom: 16, fontSize: 13, color: "#6B7280", lineHeight: 1.6 }}>
          {children}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   인라인 셀렉트 (부서 담당자 뷰 — 톤/길이)
══════════════════════════════════════════════════════════════ */
function SimpleSelect({
  value, options, onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = options.find(o => o.value === value)?.label ?? value;

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display: "inline-flex", alignItems: "center", gap: 6,
          height: 36, padding: "0 12px",
          border: "1px solid #D1D5DB", borderRadius: 6,
          backgroundColor: "#fff", cursor: "pointer",
          fontSize: 14, color: "#374151", fontFamily: FF, outline: "none",
          minWidth: 100,
        }}
      >
        <span style={{ flex: 1, textAlign: "left" }}>{label}</span>
        <ChevronDown size={13} color="#6B7280" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
      </button>
      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0,
          backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 6,
          boxShadow: "0 4px 16px rgba(0,0,0,0.1)", zIndex: 300, minWidth: "100%",
        }}>
          {options.map(opt => (
            <button
              key={opt.value}
              onClick={() => { onChange(opt.value); setOpen(false); }}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                width: "100%", padding: "9px 14px", border: "none", cursor: "pointer",
                fontSize: 14, fontFamily: FF, color: "#111827", textAlign: "left",
                backgroundColor: opt.value === value ? "#EFF6FF" : "transparent",
              }}
              onMouseEnter={e => { if (opt.value !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.backgroundColor = opt.value === value ? "#EFF6FF" : "transparent"; }}
            >
              <span>{opt.label}</span>
              {opt.value === value && <Check size={13} color="#246BEB" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   부서 담당자용 민원 상세 화면
══════════════════════════════════════════════════════════════ */
function DepartmentUserPetitionView({ petition }: { petition: Petition }) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [responseTone, setResponseTone] = useState("formal");
  const [responseLength, setResponseLength] = useState("short");
  const [editedResponse, setEditedResponse] = useState("");

  /* ── 스트리밍 상태 ── */
  const [isStreaming, setIsStreaming] = useState(false);
  const [isStreamComplete, setIsStreamComplete] = useState(false);
  const [streamPhases, setStreamPhases] = useState<{ phase: string; message: string; done: boolean }[]>([]);
  const [streamProgress, setStreamProgress] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const lastPhaseRef = useRef<string | null>(null);

  /* ── 처리기한 연장 모달 ── */
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const [extendDays, setExtendDays] = useState(7);
  const [extendReason, setExtendReason] = useState("");

  /* ── 반려신청 모달 ── */
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  /* ── 응답 데이터 ── */
  const { data: response } = useQuery<{
    id: string; petitionId: string; content: string;
    aiAnalysis?: { sentiment?: string; urgency?: string; processingTime?: string };
    explanationData?: {
      similarCases?: { petitionNumber: string; title: string; department: string; similarity: number; excerpt: string }[];
      departmentReasoning?: { primary: string; reasons: string[]; confidence: number };
    };
  }>({
    queryKey: ["/api/petitions", petition.id, "response"],
    queryFn: async () => {
      const r = await fetch(`/api/petitions/${petition.id}/response`);
      if (!r.ok) return null;
      return r.json();
    },
    enabled: !!petition.id,
    retry: false,
  });


  useEffect(() => {
    if (response?.content && !editedResponse) setEditedResponse(response.content);
  }, [response]);

  /* ── 민원 상세 진입 시 자동 답변 생성 시작 ── */
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStarted.current) {
      autoStarted.current = true;
      handleGenerate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── AI 분석 배지 ── */
  const aiAnalysis = response?.aiAnalysis;
  const sentimentLabel = aiAnalysis?.sentiment === "positive" ? "긍정" : aiAnalysis?.sentiment === "negative" ? "부정" : "중립";
  const urgencyLabel = aiAnalysis?.urgency === "high" ? "높음" : aiAnalysis?.urgency === "medium" ? "보통" : aiAnalysis?.urgency === "low" ? "낮음" : "-";
  const procTimeLabel = aiAnalysis?.processingTime ?? "-";
  const sentimentColor = aiAnalysis?.sentiment === "positive" ? "#10B981" : aiAnalysis?.sentiment === "negative" ? "#EF4444" : "#F59E0B";
  const urgencyColor = aiAnalysis?.urgency === "high" ? "#EF4444" : aiAnalysis?.urgency === "medium" ? "#F59E0B" : "#10B981";

  const similarCases = response?.explanationData?.similarCases ?? [];
  const deptReasoning = response?.explanationData?.departmentReasoning;

  /* ── mutations ── */
  const saveResponseMutation = useMutation({
    mutationFn: async () => {
      if (response?.id) {
        return (await apiRequest("PATCH", `/api/responses/${response.id}`, { content: editedResponse })).json();
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/petitions", petition.id, "response"] });
      toast({ title: "임시저장 완료", description: "답변이 저장되었습니다." });
    },
    onError: () => toast({ title: "저장 실패", variant: "destructive" }),
  });

  const requestApprovalMutation = useMutation({
    mutationFn: async () =>
      (await apiRequest("PATCH", `/api/petitions/${petition.id}`, {
        approvalStatus: "step1",
        status: "처리중",
      })).json(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/petitions"] });
      qc.invalidateQueries({ queryKey: ["/api/petitions", petition.id] });
      toast({ title: "결재 요청 완료", description: "1차 결재자에게 결재 요청이 전송되었습니다." });
    },
    onError: () => toast({ title: "결재 요청 실패", variant: "destructive" }),
  });

  const extendMutation = useMutation({
    mutationFn: async () => {
      const dueDate = petition.dueDate ? new Date(petition.dueDate) : new Date();
      const requestedDeadline = new Date(dueDate.getTime() + extendDays * 24 * 60 * 60 * 1000);
      return (await apiRequest("POST", "/api/deadline-extensions", {
        petitionId: petition.id,
        requestedDeadline: requestedDeadline.toISOString(),
        reason: extendReason,
      })).json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/petitions"] });
      qc.invalidateQueries({ queryKey: ["/api/petitions", petition.id] });
      setExtendModalOpen(false);
      setExtendReason("");
      setExtendDays(7);
      toast({ title: "처리기한 연장 신청 완료", description: "관리자 승인 후 처리기한이 연장됩니다." });
    },
    onError: (e: any) => toast({ title: "처리기한 연장 신청 실패", description: e?.message, variant: "destructive" }),
  });

  const rejectMutation = useMutation({
    mutationFn: async () =>
      (await apiRequest("POST", `/api/petitions/${petition.id}/rejection-request`, { reason: rejectReason })).json(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/petitions"] });
      qc.invalidateQueries({ queryKey: ["/api/petitions", petition.id] });
      setRejectModalOpen(false);
      setRejectReason("");
      toast({ title: "반려 신청 완료", description: "관리자 승인 후 반려 처리됩니다." });
    },
    onError: () => toast({ title: "반려 신청 실패", variant: "destructive" }),
  });

  /* ── 답변 생성 (SSE 인라인) ── */
  const handleGenerate = async () => {
    setIsStreaming(true);
    setIsStreamComplete(false);
    setStreamPhases([]);
    setStreamProgress(0);
    setStreamError(null);
    setEditedResponse("");
    lastPhaseRef.current = null;
    try {
      const res = await fetch(`/api/petitions/${petition.id}/generate-response-stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tone: responseTone, length: responseLength }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("답변 생성에 실패했습니다.");
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      if (!reader) throw new Error("No response body");
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.progress !== undefined) setStreamProgress(data.progress);
            if (data.phase && data.phase !== "complete") {
              const incoming = data.phase as string;
              const prev = lastPhaseRef.current;
              lastPhaseRef.current = incoming;
              setStreamPhases(cur => {
                // 이미 있는 phase면 무시
                if (cur.some(p => p.phase === incoming)) return cur;
                // 이전 phase를 done 처리
                const updated = prev
                  ? cur.map(p => p.phase === prev ? { ...p, done: true } : p)
                  : cur;
                return [...updated, { phase: incoming, message: data.message, done: false }];
              });
            }
            if (data.phase === "complete") {
              // 완료: phases 초기화 → 완료 뱃지만 남김
              setStreamPhases([]);
              setStreamProgress(100);
              setIsStreamComplete(true);
              setIsStreaming(false);
              const content = data.response?.content ?? "";
              setEditedResponse(content);
              qc.invalidateQueries({ queryKey: ["/api/petitions", petition.id, "response"] });
            }
            if (data.message === "답변 생성에 실패했습니다.") {
              setStreamError(data.message);
              setIsStreaming(false);
            }
          } catch {}
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "스트리밍 오류가 발생했습니다.";
      setStreamError(msg);
      setIsStreaming(false);
    }
  };

  const phaseIcon = (phase: string, done: boolean) => {
    if (done) return <CheckCircle2 size={13} color="#15803D" />;
    switch (phase) {
      case "analysis":     return <Brain size={13} color="#246BEB" />;
      case "context":      return <Database size={13} color="#246BEB" />;
      case "template":
      case "template_done":return <FileText size={13} color="#246BEB" />;
      case "generating":   return <Sparkles size={13} color="#246BEB" />;
      default:             return <Loader2 size={13} color="#246BEB" style={{ animation: "spin 1s linear infinite" }} />;
    }
  };

  /* ── 결재선 요약 상태 ── */
  const approvalStatusMap: Record<string, number> = {
    pending: 0, step1: 1, step2: 2, step3: 3, completed: 4, rejected: -1,
  };
  const currentApprovalStep = approvalStatusMap[petition.approvalStatus ?? "pending"] ?? 0;

  const getStepLabel = (step: number): { label: string; color: string; bg: string; border: string } => {
    if (currentApprovalStep === -1) return { label: "반려", color: "#DC2626", bg: "#FEF2F2", border: "#FECACA" };
    if (step < currentApprovalStep) return { label: "승인", color: "#15803D", bg: "#DCFCE7", border: "#BBF7D0" };
    if (step === currentApprovalStep && currentApprovalStep > 0) return { label: "검토 중", color: "#1D4ED8", bg: "#EFF6FF", border: "#BFDBFE" };
    return { label: "요청 전", color: "#6B7280", bg: "#F9FAFB", border: "#D1D5DB" };
  };

  const approvalSteps = [
    { step: 1, label: "1차 담당", approverKey: "step1ApproverId" as const },
    { step: 2, label: "2차 담당", approverKey: "step2ApproverId" as const },
    { step: 3, label: "3차 담당", approverKey: "step3ApproverId" as const },
  ];

  return (
    <div className="aat-data-screen aat-detail-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <div className="aat-page-container aat-detail-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 60px" }}>
        <WorkspaceHeading title="민원 상세" description="접수 내용과 완료된 답변, 처리 이력을 확인하세요." eyebrow="PETITION DETAIL" />

        {/* < 목록 */}
        <button
          onClick={() => setLocation("/")}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            padding: "6px 12px", backgroundColor: "#fff",
            border: "1px solid #E5E7EB", borderRadius: 6,
            fontSize: 13, color: "#374151", fontFamily: FF,
            cursor: "pointer", marginBottom: 13,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
        >
          <ChevronLeft size={14} />
          목록
        </button>

        {/* ── 메인 카드 ── */}
        <div className="aat-petition-detail-card" style={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>

          {/* 헤더 */}
          <div className="aat-detail-header" style={{ padding: "28px 36px 24px", borderBottom: "1px solid #F3F4F6" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <StatusBadge status={petition.status} />
              <h1 style={{ fontSize: 20, fontWeight: 700, color: "#111827", margin: 0, fontFamily: FF, lineHeight: 1.4 }}>
                {petition.title}
              </h1>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 13, color: "#6B7280" }}>
                <span><strong style={{ color: "#374151" }}>민원인</strong> {petition.name}</span>
                <span style={{ color: "#D1D5DB" }}>|</span>
                <span><strong style={{ color: "#374151" }}>접수번호</strong> {petition.petitionNumber}</span>
                <span style={{ color: "#D1D5DB" }}>|</span>
                <span><strong style={{ color: "#374151" }}>연락처</strong> {petition.contact || "-"}</span>
              </div>
              <div style={{ fontSize: 13, color: "#6B7280" }}>
                <strong style={{ color: "#374151" }}>접수일:</strong> {fmtDate(petition.createdAt)}
                {(() => {
                  const base = petition.dueDate ? new Date(petition.dueDate) : new Date(new Date(petition.createdAt).getTime() + 7 * 24 * 60 * 60 * 1000);
                  const remaining = Math.ceil((base.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                  const color = remaining <= 0 ? "#DC2626" : remaining <= 3 ? "#F59E0B" : "#374151";
                  const label = remaining < 0 ? `기한 초과 ${Math.abs(remaining)}일` : remaining === 0 ? "오늘 마감" : `남은 기한: ${remaining}일`;
                  return <span style={{ marginLeft: 6, color, fontWeight: 500 }}>({label})</span>;
                })()}
              </div>
            </div>
          </div>

          {/* 민원요약 행 */}
          <div className="aat-detail-summary" style={{ padding: "14px 36px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "rgb(156, 163, 175)" }}>민원요약</span>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: sentimentColor, flexShrink: 0 }} />
                감정 {sentimentLabel}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: urgencyColor, flexShrink: 0 }} />
                긴급도 {urgencyLabel}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgb(156, 163, 175)" }}>
                <Clock size={13} color="rgb(156, 163, 175)" />
                예상 처리기간 {procTimeLabel}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                onClick={() => setExtendModalOpen(true)}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  height: 36, padding: "0 14px", fontSize: 14, fontFamily: FF,
                  border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff",
                  color: "#374151", cursor: "pointer",
                }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
              >
                처리기한 연장
              </button>
              <button
                onClick={() => setRejectModalOpen(true)}
                style={{
                  height: 36, padding: "0 14px", fontSize: 14, fontFamily: FF,
                  border: "1px solid #FECACA", borderRadius: 6, backgroundColor: "#fff",
                  color: "#DC2626", cursor: "pointer",
                }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#FEF2F2")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
              >
                재배정 신청
              </button>
            </div>
          </div>

          {/* 민원 내용 */}
          <div style={{ padding: "20px 36px 24px" }}>
            <p style={{ fontSize: 14, color: "#374151", lineHeight: 1.7, margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {petition.content}
            </p>
          </div>

          {/* 배정 결과 + 결재선 요약 2열 */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, padding: "20px 36px" }}>
            {/* 배정 결과 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden" }}>
              <div style={{ padding: "10px 16px", background: "#F9FAFB", borderBottom: "1px solid #E5E7EB" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#111827", fontFamily: FF }}>배정 결과</span>
              </div>
              <div style={{ display: "flex" }}>
                {([
                  { label: "분류설정", value: classPath(petition) },
                  { label: "주관부서", value: petition.department || "-" },
                  { label: "협조부서", value: petition.collaborativeDepartments?.length ? petition.collaborativeDepartments.join(", ") : "-" },
                ] as const).map(({ label, value }, i) => (
                  <div key={label} style={{ flex: 1, padding: "12px 14px", borderRight: i < 2 ? "1px solid #E5E7EB" : "none" }}>
                    <div style={{ fontSize: 12, color: "#9CA3AF", marginBottom: 4, fontFamily: FF }}>{label}</div>
                    <div style={{ fontSize: 13, color: "#374151", wordBreak: "break-word", fontFamily: FF }}>{value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* 결재선 요약 */}
            <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "10px 16px", background: "#F9FAFB", borderBottom: "1px solid #E5E7EB", flexShrink: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#111827", fontFamily: FF }}>결재선 요약</span>
              </div>
              <div style={{ display: "flex", flex: 1 }}>
                {approvalSteps.map(({ step, label }, i) => {
                  const s = getStepLabel(step);
                  return (
                    <div key={step} style={{
                      flex: 1, display: "flex", flexDirection: "column", alignItems: "center",
                      justifyContent: "center", gap: 8, padding: "14px 8px",
                      borderRight: i < 2 ? "1px solid #E5E7EB" : "none",
                    }}>
                      <div style={{ fontSize: 12, color: "#6B7280", fontFamily: FF }}>{label}</div>
                      <span style={{
                        display: "inline-flex", alignItems: "center",
                        padding: "0 14px", height: 26, fontSize: 12, fontWeight: 400,
                        backgroundColor: s.bg, border: `1px solid ${s.border}`,
                        color: s.color, borderRadius: 9999, fontFamily: FF,
                      }}>
                        {s.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* AI 답변 생성 */}
          <div style={{ padding: "24px 36px" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#111827", marginBottom: 14, fontFamily: FF }}>
              AI 답변 생성
            </div>

            {/* 컨트롤 행 */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
              <div className="aat-detail-controls" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, color: "#6B7280", whiteSpace: "nowrap" }}>답변 톤앤매너</span>
                <SimpleSelect
                  value={responseTone}
                  options={RESPONSE_TONES.map(t => ({ value: t.value, label: t.label }))}
                  onChange={setResponseTone}
                />
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, color: "#6B7280", whiteSpace: "nowrap" }}>답변 길이</span>
                <SimpleSelect
                  value={responseLength}
                  options={RESPONSE_LENGTHS.map(l => ({ value: l.value, label: l.label }))}
                  onChange={setResponseLength}
                />
              </div>
              <button
                onClick={handleGenerate}
                disabled={isStreaming}
                style={{
                  height: 36, padding: "0 18px", fontSize: 14, fontWeight: 600,
                  backgroundColor: isStreaming ? "#9CA3AF" : "#6C6C6C", color: "#fff",
                  border: "none", borderRadius: 6,
                  cursor: isStreaming ? "not-allowed" : "pointer", fontFamily: FF,
                  display: "inline-flex", alignItems: "center", gap: 6,
                }}
                onMouseEnter={e => { if (!isStreaming) (e.currentTarget as HTMLElement).style.backgroundColor = "#4B4B4B"; }}
                onMouseLeave={e => { if (!isStreaming) (e.currentTarget as HTMLElement).style.backgroundColor = "#6C6C6C"; }}
              >
                {isStreaming && <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />}
                {isStreaming ? "생성 중..." : "재생성"}
              </button>
            </div>

            {/* 답변 박스 */}
            <div className="aat-response-editor" style={{
              position: "relative",
              backgroundColor: "#F9FAFB",
              border: "1px solid #E5E7EB",
              borderRadius: 8,
              padding: "16px 20px 20px",
              minHeight: 400,
              display: "flex",
              flexDirection: "column",
            }}>
              {/* ── 진행 상태 (스트리밍 중에만 표시) ── */}
              {isStreaming && (
                <div style={{ marginBottom: 14 }}>
                  {/* 단계 태그 목록 */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {streamPhases.length === 0 ? (
                      /* 아직 phase 없음 → 초기 스피너 태그 */
                      <span style={{
                        display: "inline-flex", alignItems: "center", gap: 6,
                        fontSize: 12, padding: "4px 12px", borderRadius: 9999,
                        backgroundColor: "#EFF6FF", color: "#1D4ED8",
                        border: "1px solid #BFDBFE", fontFamily: FF,
                      }}>
                        <Loader2 size={12} style={{ animation: "spin 1s linear infinite" }} />
                        민원 내용 분석 준비 중…
                      </span>
                    ) : (
                      streamPhases.map((p, i) => (
                        <span key={i} style={{
                          display: "inline-flex", alignItems: "center", gap: 5,
                          fontSize: 12, padding: "3px 10px", borderRadius: 9999,
                          backgroundColor: p.done ? "#DCFCE7" : "#EFF6FF",
                          color: p.done ? "#15803D" : "#1D4ED8",
                          border: `1px solid ${p.done ? "#BBF7D0" : "#BFDBFE"}`,
                          fontFamily: FF,
                        }}>
                          {phaseIcon(p.phase, p.done)}
                          {p.message}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* ── 완료 뱃지 (생성 완료 후, 진행 상태 대신 표시) ── */}
              {isStreamComplete && !isStreaming && (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                    <span style={{
                      display: "inline-flex", alignItems: "center", gap: 5,
                      fontSize: 12, padding: "3px 12px", borderRadius: 9999,
                      backgroundColor: "#DCFCE7", color: "#15803D",
                      border: "1px solid #BBF7D0", fontFamily: FF, fontWeight: 600,
                    }}>
                      <CheckCircle2 size={13} />
                      완료
                    </span>
                    <span style={{ fontSize: 12, color: "#9CA3AF" }}>
                      {(editedResponse || response?.content || "").length}자
                    </span>
                  </div>
                  <div style={{ borderTop: "1px solid #D1D5DB", marginBottom: 12 }} />
                </>
              )}

              {/* 오류 메시지 */}
              {streamError && (
                <div style={{
                  marginBottom: 12, padding: "10px 14px", borderRadius: 6,
                  backgroundColor: "#FEF2F2", border: "1px solid #FECACA",
                  fontSize: 13, color: "#DC2626", fontFamily: FF,
                }}>
                  {streamError}
                </div>
              )}

              {/* 글자수 (idle 상태 — 한 번도 생성 안 했을 때) */}
              {!isStreaming && !isStreamComplete && (
                <span style={{ position: "absolute", top: 12, right: 16, fontSize: 12, color: "#9CA3AF" }}>
                  {(editedResponse || response?.content || "").length}자
                </span>
              )}

              {/* 편집 가능 textarea */}
              <textarea
                value={editedResponse || (response?.content ?? "")}
                onChange={e => setEditedResponse(e.target.value)}
                placeholder={isStreaming ? "" : "답변을 생성하거나 직접 입력하세요."}
                readOnly={isStreaming}
                style={{
                  width: "100%", flex: 1, minHeight: 300,
                  padding: 0, fontSize: 14, color: "#374151",
                  border: "none", background: "transparent",
                  resize: "none", fontFamily: FF, lineHeight: 1.75,
                  boxSizing: "border-box", outline: "none",
                  cursor: isStreaming ? "default" : "text",
                }}
              />
            </div>

          </div>

          {/* 아코디언 섹션 */}
          <div style={{ padding: "0 36px 8px" }}>
            <AccordionRow label="부서 분류 근거">
              {deptReasoning ? (
                <div style={{ paddingTop: 4 }}>
                  <div style={{ marginBottom: 6 }}>
                    <strong style={{ color: "#374151" }}>배정 부서:</strong> {deptReasoning.primary}
                    {deptReasoning.confidence !== undefined && (
                      <span style={{ marginLeft: 8, color: "#9CA3AF" }}>신뢰도 {Math.round(deptReasoning.confidence * 100)}%</span>
                    )}
                  </div>
                  {deptReasoning.reasons?.map((r, i) => (
                    <div key={i} style={{ marginBottom: 4 }}>• {r}</div>
                  ))}
                </div>
              ) : (
                <span>부서 분류 근거 정보가 없습니다.</span>
              )}
            </AccordionRow>
            <AccordionRow label="유사사례" count={similarCases.length}>
              {similarCases.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {similarCases.map((c, i) => (
                    <div key={i} style={{ padding: "10px 12px", backgroundColor: "#F9FAFB", borderRadius: 6, border: "1px solid #E5E7EB" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <strong style={{ color: "#374151", fontSize: 13 }}>{c.title}</strong>
                        <span style={{ color: "#9CA3AF" }}>유사도 {Math.round(c.similarity * 100)}%</span>
                      </div>
                      <div style={{ color: "#6B7280" }}>{c.department} · {c.petitionNumber}</div>
                      {c.excerpt && <div style={{ marginTop: 4, color: "#374151" }}>{c.excerpt}</div>}
                    </div>
                  ))}
                </div>
              ) : (
                <span>유사 사례가 없습니다.</span>
              )}
            </AccordionRow>
          </div>

          {/* 임시저장 / 결재요청 버튼 */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, padding: "20px 36px 28px" }}>
            <button
              onClick={() => saveResponseMutation.mutate()}
              disabled={saveResponseMutation.isPending || !response}
              style={{
                height: 36, padding: "0 28px", fontSize: 14, fontFamily: FF,
                border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff",
                color: "#374151", cursor: "pointer",
                opacity: (!response) ? 0.5 : 1,
              }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
            >
              {saveResponseMutation.isPending ? "저장 중…" : "임시저장"}
            </button>
            <button
              onClick={() => requestApprovalMutation.mutate()}
              disabled={requestApprovalMutation.isPending || !response}
              style={{
                height: 36, padding: "0 28px", fontSize: 14, fontWeight: 600, fontFamily: FF,
                backgroundColor: "#246BEB", color: "#fff",
                border: "none", borderRadius: 6, cursor: "pointer",
                opacity: (!response) ? 0.5 : 1,
              }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3")}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#246BEB")}
            >
              {requestApprovalMutation.isPending ? "요청 중…" : "결재요청"}
            </button>
          </div>
        </div>
      </div>

      {/* ── 처리기한 연장 모달 ── */}
      {extendModalOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.4)" }} onClick={() => setExtendModalOpen(false)} />
          <div style={{ position: "relative", backgroundColor: "#fff", borderRadius: 12, width: 480, padding: "28px 28px 24px", boxShadow: "0 8px 32px rgba(0,0,0,0.16)", fontFamily: FF }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
              <span style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>처리기한 연장 신청</span>
              <button
                onClick={() => setExtendModalOpen(false)}
                style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 21, height: 21, border: "none", background: "none", cursor: "pointer", borderRadius: 4, color: "#000", padding: 0 }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F3F4F6")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
              >
                <X size={21} />
              </button>
            </div>

            {/* 연장기간 */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>연장 기간</label>
              <select
                value={extendDays}
                onChange={e => setExtendDays(Number(e.target.value))}
                style={{ width: "100%", height: 38, padding: "0 12px", fontSize: 13, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", backgroundColor: "#fff", color: "#111827", cursor: "pointer" }}
                onFocus={e => (e.currentTarget.style.borderColor = "#246BEB")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              >
                {[3, 5, 7, 10, 14, 30].map(d => (
                  <option key={d} value={d}>{d}일 연장</option>
                ))}
              </select>
            </div>

            {/* 연장 사유 */}
            <div style={{ marginBottom: 24 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                연장 신청 사유 <span style={{ color: "#DC2626" }}>*</span>
              </label>
              <textarea
                value={extendReason}
                onChange={e => setExtendReason(e.target.value)}
                placeholder="연장이 필요한 사유를 상세히 입력해 주세요."
                rows={4}
                style={{ width: "100%", padding: "10px 12px", fontSize: 13, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", resize: "vertical", boxSizing: "border-box", lineHeight: 1.6 }}
                onFocus={e => (e.currentTarget.style.borderColor = "#246BEB")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
            </div>

            {/* 버튼 */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => { setExtendModalOpen(false); setExtendReason(""); setExtendDays(7); }}
                style={{ height: 36, padding: "0 16px", fontSize: 13, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff", color: "#374151", cursor: "pointer" }}
              >
                취소
              </button>
              <button
                onClick={() => extendMutation.mutate()}
                disabled={!extendReason.trim() || extendMutation.isPending}
                style={{ height: 36, padding: "0 20px", fontSize: 13, fontFamily: FF, border: "none", borderRadius: 6, backgroundColor: !extendReason.trim() || extendMutation.isPending ? "#93C5FD" : "#246BEB", color: "#fff", cursor: !extendReason.trim() || extendMutation.isPending ? "not-allowed" : "pointer", fontWeight: 600 }}
              >
                {extendMutation.isPending ? "신청 중..." : "연장 신청"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 반려신청 모달 ── */}
      {rejectModalOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.4)" }} onClick={() => setRejectModalOpen(false)} />
          <div style={{ position: "relative", backgroundColor: "#fff", borderRadius: 12, width: 480, padding: "28px 28px 24px", boxShadow: "0 8px 32px rgba(0,0,0,0.16)", fontFamily: FF }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
              <span style={{ fontSize: 17, fontWeight: 700, color: "#111827" }}>반려 신청</span>
              <button
                onClick={() => setRejectModalOpen(false)}
                style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 21, height: 21, border: "none", background: "none", cursor: "pointer", borderRadius: 4, color: "#000", padding: 0 }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F3F4F6")}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "transparent")}
              >
                <X size={21} />
              </button>
            </div>
            <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 20 }}>관리자 승인 후 민원이 재배정 처리됩니다.</div>

            {/* 반려 사유 */}
            <div style={{ marginBottom: 24 }}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                반려 신청 사유 <span style={{ color: "#DC2626" }}>*</span>
              </label>
              <textarea
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="반려가 필요한 사유를 상세히 입력해 주세요."
                rows={4}
                style={{ width: "100%", padding: "10px 12px", fontSize: 13, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, outline: "none", resize: "vertical", boxSizing: "border-box", lineHeight: 1.6 }}
                onFocus={e => (e.currentTarget.style.borderColor = "#DC2626")}
                onBlur={e => (e.currentTarget.style.borderColor = "#D1D5DB")}
              />
            </div>

            {/* 버튼 */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => { setRejectModalOpen(false); setRejectReason(""); }}
                style={{ height: 36, padding: "0 16px", fontSize: 13, fontFamily: FF, border: "1px solid #D1D5DB", borderRadius: 6, backgroundColor: "#fff", color: "#374151", cursor: "pointer" }}
              >
                취소
              </button>
              <button
                onClick={() => rejectMutation.mutate()}
                disabled={!rejectReason.trim() || rejectMutation.isPending}
                style={{ height: 36, padding: "0 20px", fontSize: 13, fontFamily: FF, border: "none", borderRadius: 6, backgroundColor: !rejectReason.trim() || rejectMutation.isPending ? "#FCA5A5" : "#DC2626", color: "#fff", cursor: !rejectReason.trim() || rejectMutation.isPending ? "not-allowed" : "pointer", fontWeight: 600 }}
              >
                {rejectMutation.isPending ? "신청 중..." : "반려 신청"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   메인 컴포넌트
══════════════════════════════════════════════════════════════ */
export default function PetitionDetail() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const { data: petition, isLoading } = useQuery<Petition>({
    queryKey: ["/api/petitions", id],
    enabled: !!id,
  });

  /* ── 편집 상태 ───────────────────────────────────────────── */
  const [petitionType, setPetitionType] = useState("");
  const [mainCat, setMainCat] = useState("");
  const [subCat, setSubCat] = useState("");
  const [detailCat, setDetailCat] = useState("");
  const [department, setDepartment] = useState("");
  const [collabDepts, setCollabDepts] = useState<string[]>([]);

  useEffect(() => {
    if (petition) {
      setPetitionType(petition.category || "");
      setMainCat(petition.categoryMain || "");
      setSubCat(petition.categorySub || "");
      setDetailCat(petition.categoryDetail || "");
      setDepartment(petition.department || "");
      setCollabDepts(petition.collaborativeDepartments || []);
    }
  }, [petition]);

  /* ── 저장 ─────────────────────────────────────────────────── */
  const saveMutation = useMutation({
    mutationFn: async (payload: Partial<Petition>) =>
      (await apiRequest("PATCH", `/api/petitions/${id}`, payload)).json(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/petitions"] });
      qc.invalidateQueries({ queryKey: ["/api/petitions", id] });
      toast({ title: "저장되었습니다." });
      setLocation("/");
    },
    onError: () => toast({ title: "저장 실패", variant: "destructive" }),
  });

  const handleSave = () => {
    const newStatus = petition?.status === "접수" || petition?.status === "재배정" ? "처리중" : petition?.status;
    saveMutation.mutate({
      category: petitionType,
      categoryMain: mainCat,
      categorySub: subCat,
      categoryDetail: detailCat,
      department,
      collaborativeDepartments: collabDepts,
      ...(newStatus ? { status: newStatus } : {}),
    });
  };

  const getBtnLabel = () => {
    switch (petition?.status) {
      case "접수":   return "배정하기";
      case "처리중": return "수정하기";
      case "재배정": return "재배정하기";
      default:      return "확인";
    }
  };

  /* ── 로딩 / 에러 ─────────────────────────────────────────── */
  if (isLoading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", fontFamily: FF, color: "#6B7280" }}>
      로딩 중…
    </div>
  );
  if (!petition) return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", gap: 16, fontFamily: FF }}>
      <span style={{ color: "#6B7280" }}>민원을 찾을 수 없습니다.</span>
      <button onClick={() => setLocation("/")} style={{ color: "#246BEB", background: "none", border: "none", cursor: "pointer", fontSize: 14 }}>목록으로</button>
    </div>
  );

  /* ── 완료 상태: 별도 화면으로 분기 ── */
  if (petition.status === "완료") {
    return <CompletedPetitionDetail petition={petition} />;
  }

  /* ── 비관리자: 부서 담당자용 화면 ── */
  if (!isAdmin) {
    return <DepartmentUserPetitionView petition={petition} />;
  }

  return (
    <div className="aat-data-screen aat-detail-screen" style={{ minHeight: "100vh", backgroundColor: "#F9FAFB", fontFamily: FF }}>
      <Navigation />

      <div className="aat-page-container aat-detail-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px" }}>
        <WorkspaceHeading title="민원 상세" description="접수 내용과 진행 이력을 확인하고 답변을 작성하세요." eyebrow="PETITION DETAIL" />

        {/* 목록 버튼 */}
        <button
          onClick={() => setLocation("/")}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            padding: "6px 12px", backgroundColor: "#fff",
            border: "1px solid #E5E7EB", borderRadius: 6,
            fontSize: 13, color: "#374151", fontFamily: FF,
            cursor: "pointer", marginBottom: 13,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
        >
          <ChevronLeft size={14} />
          목록
        </button>

        {/* 재배정 경고 배너 */}
        {petition.status === "재배정" && (
          <div style={{
            display: "flex", alignItems: "flex-start", gap: 10,
            backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5",
            borderRadius: 6, padding: "14px 20px", marginBottom: 16,
          }}>
            <AlertTriangle size={16} color="#DC2626" style={{ marginTop: 1, flexShrink: 0 }} />
            <p style={{ margin: 0, fontSize: 14, color: "#991B1B", lineHeight: 1.6 }}>
              <strong>재배정 요청:</strong>&nbsp;
              {petition.department || "담당부서"}에서 재배정 요청이 접수되었습니다.
            </p>
          </div>
        )}

        {/* ══════════════════════════════════════════════════
            메인 카드
        ══════════════════════════════════════════════════ */}
        <div className="aat-petition-detail-card" style={{ backgroundColor: "#fff", border: "1px solid #E1E1E1", borderRadius: 6 }}>

          {/* ── 섹션: 뱃지 + 제목 / 민원번호 인라인 메타 ── */}
          <div className="aat-detail-header" style={{ padding: "40px 60px 28px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <StatusBadge status={petition.status} />
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, color: "#111827", lineHeight: 1.45, fontFamily: FF }}>
                {petition.title}
              </h1>
            </div>
            <div className="aat-detail-meta" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 15, color: "#8C8C8C" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 60 }}>
                <span>민원인&nbsp;&nbsp;<strong style={{ color: "#111827", fontWeight: 500 }}>{petition.name}</strong></span>
                <span>접수번호&nbsp;&nbsp;<strong style={{ color: "#111827", fontWeight: 500 }}>{petition.petitionNumber}</strong></span>
                <span>연락처&nbsp;&nbsp;<strong style={{ color: "#111827", fontWeight: 500 }}>{petition.contact || "-"}</strong></span>
              </div>
              <span>
                접수일: {fmt(petition.createdAt)}
                {(() => {
                  const base = petition.dueDate ? new Date(petition.dueDate) : new Date(new Date(petition.createdAt).getTime() + 7 * 24 * 60 * 60 * 1000);
                  const remaining = Math.ceil((base.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                  const color = remaining <= 0 ? "#DC2626" : remaining <= 3 ? "#F59E0B" : "#374151";
                  const label = remaining < 0 ? `기한 초과 ${Math.abs(remaining)}일` : remaining === 0 ? "오늘 마감" : `남은 기한: ${remaining}일`;
                  return <span style={{ marginLeft: 6, color, fontWeight: 500 }}>({label})</span>;
                })()}
              </span>
            </div>
          </div>

          <HR />

          {/* ── 섹션: 민원 내용 ── */}
          <div style={{ padding: "28px 60px" }}>
            <p style={{ margin: 0, fontSize: 15, color: "#111827", lineHeight: 1.9, whiteSpace: "pre-wrap" }}>
              {petition.content}
            </p>
          </div>

          {/* ── AI 추천 배정 카드 (60px 마진 적용, 하단 패딩) ── */}
          <div style={{ paddingBottom: 40 }}>
            <AiAssignCard
              petition={petition}
              petitionType={petitionType} mainCat={mainCat} subCat={subCat} detailCat={detailCat}
              setPetitionType={setPetitionType} setMainCat={setMainCat}
              setSubCat={setSubCat} setDetailCat={setDetailCat}
              department={department} setDepartment={setDepartment}
              collabDepts={collabDepts} setCollabDepts={setCollabDepts}
            />
          </div>
        </div>

        {/* 하단 버튼 */}
        <div style={{ display: "flex", justifyContent: "center", padding: "32px 0 48px" }}>
          <button
            onClick={handleSave}
            disabled={saveMutation.isPending}
            style={{
              backgroundColor: "#246BEB", color: "#fff",
              border: "none", borderRadius: 6,
              padding: "0 48px", height: 44,
              fontSize: 15, fontWeight: 700,
              cursor: "pointer", fontFamily: FF,
              opacity: saveMutation.isPending ? 0.7 : 1,
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.backgroundColor = "#1A56D3"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.backgroundColor = "#246BEB"; }}
          >
            {saveMutation.isPending ? "저장 중…" : getBtnLabel()}
          </button>
        </div>
      </div>

      <SiteFooter />
    </div>
  );
}
