const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

const STATUS_STYLE: Record<string, { border: string; color: string; bg: string }> = {
  "접수":   { border: "1px solid #6C6C6C", color: "#6C6C6C", bg: "transparent" },
  "처리중": { border: "1px solid #246BEB", color: "#246BEB", bg: "transparent" },
  "완료":   { border: "1px solid #16A34A", color: "#16A34A", bg: "transparent" },
  "재배정": { border: "1px solid #F48613", color: "#fff",    bg: "#F48613"    },
  "반려":   { border: "1px solid #DC2626", color: "#DC2626", bg: "transparent" },
};

export default function StatusBadge({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? { border: "1px solid #D1D5DB", color: "#6B7280", bg: "transparent" };
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      minWidth: 58, padding: "3px 6px",
      fontSize: 12, fontWeight: 500, borderRadius: 4,
      border: s.border, color: s.color, backgroundColor: s.bg,
      whiteSpace: "nowrap", fontFamily: FF, boxSizing: "border-box",
    }}>
      {status || "-"}
    </span>
  );
}
