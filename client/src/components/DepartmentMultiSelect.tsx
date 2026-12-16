import { useState, useRef, useEffect } from "react";
import { Check, X } from "lucide-react";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const CATEGORY_GROUPS = [
  {
    label: "전체",
    departments: [
      "감사실","고객홍보처","전략기획처","혁신상생처","재무계약처",
      "인재경영처","디지털혁신처","정보보안센터",
      "영업기획처","영업운영처","승무처",
      "안전경영처","산업재난안전처","차량기술처","시설기술처",
      "운영상황센터","인재개발원","운전교육센터",
      "수서승무센터","부산승무센터","광주승무센터",
      "수서관리역","동탄역","평택지제역",
      "분당IDC",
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
    departments: [
      "운영상황센터","인재개발원","운전교육센터",
      "수서승무센터","부산승무센터","광주승무센터",
    ],
  },
  {
    label: "지역",
    departments: ["수서관리역","동탄역","평택지제역","분당IDC"],
  },
];

const ALL_DEPARTMENTS = CATEGORY_GROUPS[0].departments;
export const TOTAL_DEPARTMENTS = ALL_DEPARTMENTS.length;

interface Props {
  selectedDepartments: Set<string>;
  onChange: (next: Set<string>) => void;
}

export default function DepartmentMultiSelect({ selectedDepartments, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState("전체");
  const [pendingSelection, setPendingSelection] = useState<Set<string>>(new Set(selectedDepartments));
  const [panelTop, setPanelTop] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectedCount = selectedDepartments.size;

  const handleOpen = () => {
    if (!open) {
      setPendingSelection(new Set(selectedDepartments));
      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        setPanelTop(rect.bottom + 4);
      }
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const currentGroup = CATEGORY_GROUPS.find((g) => g.label === activeCategory)!;

  const toggleDept = (dept: string) => {
    const next = new Set(pendingSelection);
    if (next.has(dept)) next.delete(dept);
    else next.add(dept);
    setPendingSelection(next);
  };

  const handleConfirm = () => {
    onChange(pendingSelection);
    setOpen(false);
  };

  const pendingList = Array.from(pendingSelection);

  const buttonLabel =
    selectedCount === 0 ? "전체 부서" : `${selectedCount}개 선택됨`;

  const isOpen = open;

  return (
    <div style={{ position: "relative", fontFamily: FF }}>
      {/* 트리거 버튼 */}
      <button
        ref={triggerRef}
        onClick={handleOpen}
        data-testid="button-dept-multiselect"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        style={{
          width: 130,
          height: 40,
          padding: "0 12px",
          fontSize: 14,
          fontWeight: 400,
          color: isOpen ? "#fff" : selectedCount > 0 ? "#246BEB" : "#374151",
          backgroundColor: isOpen ? "#2A8EFF" : selectedCount > 0 ? "#EFF6FF" : "#fff",
          border: `1px solid ${isOpen ? "#2A8EFF" : selectedCount > 0 ? "#2A8EFF" : "#D1D5DB"}`,
          borderRadius: 6,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          whiteSpace: "nowrap",
          fontFamily: FF,
          transition: "all 0.15s",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{buttonLabel}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          style={{ flexShrink: 0, transform: isOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}
        >
          <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {/* 패널 (fixed, 뷰포트 중앙 정렬) */}
      {open && (
        <div
          ref={panelRef}
          role="listbox"
          aria-multiselectable="true"
          style={{
            position: "fixed",
            top: panelTop,
            left: "50%",
            transform: "translateX(-50%)",
            width: "min(900px, calc(100vw - 48px))",
            backgroundColor: "#fff",
            border: "1px solid #E5E7EB",
            borderRadius: 8,
            boxShadow: "0 8px 32px rgba(0,0,0,0.14)",
            zIndex: 1001,
            fontFamily: FF,
          }}
        >
          {/* 상단: 선택된 항목 chips (pendingSelection 기준, 없으면 미표시) */}
          {pendingList.length > 0 && (
            <div
              style={{
                padding: "10px 20px",
                borderBottom: "1px solid #F3F4F6",
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              {pendingList.map((dept) => (
                <span
                  key={dept}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "3px 8px",
                    backgroundColor: "#EFF6FF",
                    color: "#246BEB",
                    border: "1px solid #BFDBFE",
                    borderRadius: 99,
                    fontSize: 12,
                    fontWeight: 500,
                    fontFamily: FF,
                  }}
                >
                  {dept}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = new Set(pendingSelection);
                      next.delete(dept);
                      setPendingSelection(next);
                    }}
                    style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", color: "#246BEB" }}
                    aria-label={`${dept} 해제`}
                  >
                    <X style={{ width: 11, height: 11 }} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 본문: 좌 카테고리 + 우 체크박스 */}
          <div style={{ display: "flex", minHeight: 220 }}>
            {/* 좌: 카테고리 */}
            <div
              style={{
                width: 140,
                borderRight: "1px solid #F3F4F6",
                padding: "8px 0",
                flexShrink: 0,
              }}
            >
              {CATEGORY_GROUPS.map((group) => {
                const isActive = activeCategory === group.label;
                const groupSelected =
                  group.label === "전체"
                    ? pendingSelection.size
                    : group.departments.filter((d) => pendingSelection.has(d)).length;
                return (
                  <button
                    key={group.label}
                    onClick={() => setActiveCategory(group.label)}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "10px 16px",
                      fontSize: 14,
                      fontWeight: isActive ? 600 : 400,
                      color: isActive ? "#2A8EFF" : "#374151",
                      backgroundColor: isActive ? "#EFF6FF" : "transparent",
                      border: "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontFamily: FF,
                    }}
                  >
                    <span>{group.label}</span>
                    {groupSelected > 0 && (
                      <span
                        style={{
                          width: 18,
                          height: 18,
                          backgroundColor: "#246BEB",
                          color: "#fff",
                          borderRadius: 99,
                          fontSize: 11,
                          fontWeight: 700,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {groupSelected > 99 ? "99+" : groupSelected}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 우: 체크박스 리스트 — 행당 5개 */}
            <div style={{ flex: 1, padding: "16px 20px" }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(5, 1fr)",
                  gap: "10px 12px",
                }}
              >
                {currentGroup.departments.map((dept) => {
                  const checked = pendingSelection.has(dept);
                  return (
                    <label
                      key={dept}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        cursor: "pointer",
                        fontSize: 14,
                        color: checked ? "#246BEB" : "#374151",
                        fontWeight: checked ? 500 : 400,
                        fontFamily: FF,
                      }}
                    >
                      <span
                        onClick={() => toggleDept(dept)}
                        role="checkbox"
                        aria-checked={checked}
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: 3,
                          border: `1.5px solid ${checked ? "#246BEB" : "#D1D5DB"}`,
                          backgroundColor: checked ? "#246BEB" : "#fff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                          transition: "all 0.1s",
                        }}
                      >
                        {checked && <Check style={{ width: 10, height: 10, color: "#fff" }} />}
                      </span>
                      <span onClick={() => toggleDept(dept)} style={{ userSelect: "none" }}>
                        {dept}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 하단: 확인 버튼만 (우측 정렬) */}
          <div
            style={{
              padding: "12px 20px",
              borderTop: "1px solid #F3F4F6",
              display: "flex",
              justifyContent: "flex-end",
            }}
          >
            <button
              onClick={handleConfirm}
              data-testid="button-dept-confirm"
              style={{
                padding: "8px 32px",
                fontSize: 14,
                fontWeight: 600,
                color: "#fff",
                backgroundColor: "#246BEB",
                border: "none",
                borderRadius: 6,
                cursor: "pointer",
                fontFamily: FF,
              }}
            >
              확인
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
