import { useState, useEffect } from "react";
import { DEPARTMENTS } from "@shared/constants";

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

interface DeptComboboxProps {
  value: string;
  onChange: (dept: string) => void;
  placeholder?: string;
  testId?: string;
  disabled?: boolean;
  departments?: readonly string[];
}

export default function DeptCombobox({
  value,
  onChange,
  placeholder = "부서를 검색 혹은 선택하세요.",
  testId,
  disabled,
  departments = DEPARTMENTS,
}: DeptComboboxProps) {
  const [search, setSearch] = useState(value || "");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setSearch(value || "");
  }, [value]);

  const filtered = search
    ? departments.filter(d => d.toLowerCase().includes(search.toLowerCase()))
    : departments;

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <input
        type="text"
        value={search}
        className="dept-combobox-input"
        onChange={e => {
          setSearch(e.target.value);
          setOpen(true);
          if (!e.target.value) onChange("");
        }}
        onClick={() => { if (!disabled) setOpen(true); }}
        onFocus={e => {
          e.currentTarget.style.borderColor = "#2563EB";
        }}
        onBlur={e => {
          e.currentTarget.style.borderColor = "#D1D5DB";
          setTimeout(() => setOpen(false), 150);
        }}
        placeholder={placeholder}
        autoComplete="off"
        data-testid={testId}
        disabled={disabled}
        style={{
          width: "100%",
          height: 40,
          padding: "0 14px",
          border: "1px solid #D1D5DB",
          borderRadius: 6,
          fontSize: 14,
          color: "#374151",
          fontFamily: FF,
          outline: "none",
          boxSizing: "border-box",
          backgroundColor: disabled ? "#F9FAFB" : "#fff",
          cursor: disabled ? "not-allowed" : "text",
        }}
      />
      {open && !disabled && filtered.length > 0 && (
        <div style={{
          position: "absolute",
          top: "calc(100% + 2px)",
          left: 0,
          right: 0,
          background: "#fff",
          border: "1px solid #E5E7EB",
          borderRadius: 6,
          boxShadow: "0 4px 12px rgba(0,0,0,0.10)",
          zIndex: 200,
          maxHeight: 200,
          overflowY: "auto",
        }}>
          {filtered.map(dept => (
            <div
              key={dept}
              onMouseDown={() => {
                onChange(dept);
                setSearch(dept);
                setOpen(false);
              }}
              style={{
                padding: "10px 14px",
                fontSize: 14,
                color: "#374151",
                cursor: "pointer",
                fontFamily: FF,
                backgroundColor: dept === value ? "#EFF6FF" : "transparent",
              }}
              onMouseEnter={e => { if (dept !== value) (e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB"; }}
              onMouseLeave={e => { if (dept !== value) (e.currentTarget as HTMLElement).style.backgroundColor = dept === value ? "#EFF6FF" : "transparent"; }}
            >
              {dept}
            </div>
          ))}
          {filtered.length === 0 && (
            <div style={{ padding: "10px 14px", fontSize: 13, color: "#9CA3AF", fontFamily: FF }}>
              검색 결과가 없습니다
            </div>
          )}
        </div>
      )}
    </div>
  );
}
