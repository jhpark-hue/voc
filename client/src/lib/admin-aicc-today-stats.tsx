import React from "react";

type StatItem = {
  label: string;
  value: string;
  unit: string;
};

export function AiccTodayStats({ items }: { items: StatItem[] }) {
  return (
    <div data-testid="aicc-today-stats" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-4 xl:grid-cols-8">
      {items.map(({ label, value, unit }) => (
        <div
          key={label}
          data-testid="aicc-stat-card"
          className="flex min-w-0 flex-col gap-2"
          style={{
            border: "1px solid #E5E7EB", borderRadius: 8,
            padding: "16px 14px",
            background: "#fff",
          }}
        >
          <div data-testid="aicc-stat-label" className="min-w-0 [overflow-wrap:anywhere]" style={{ fontSize: 12, color: "#6B7280", fontWeight: 500, lineHeight: 1.3 }}>{label}</div>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-0.5 gap-y-1">
            <span data-testid="aicc-stat-value" className="min-w-0 break-all [overflow-wrap:anywhere]" style={{ fontSize: 28, fontWeight: 700, color: "#111827", lineHeight: 1 }}>{value}</span>
            {unit && <span data-testid="aicc-stat-unit" className="break-keep" style={{ fontSize: 13, fontWeight: 500, color: "#6B7280" }}>{unit}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
