import React, { type ReactNode } from "react";
import { Files, Clock3, CircleCheck, Inbox } from "lucide-react";
import type { Petition } from "@shared/schema";

export default function WorkspaceHeading({ title, description, eyebrow = "PETITION WORKSPACE", actions }: { title: string; description: string; eyebrow?: string; actions?: ReactNode }) {
  return <div className="aat-workspace-heading"><div><span className="aat-section-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{actions && <div className="aat-heading-actions">{actions}</div>}</div>;
}

export function PetitionSummary({ petitions, loading = false }: { petitions: Petition[]; loading?: boolean }) {
  const items = [
    { label: "전체 민원", value: petitions.length, note: "조회 가능한 전체 민원", icon: Files },
    { label: "접수", value: petitions.filter(p => p.status === "접수").length, note: "접수된 민원", icon: Inbox },
    { label: "처리중", value: petitions.filter(p => p.status === "처리중").length, note: "현재 처리 중인 민원", icon: Clock3 },
    { label: "답변완료", value: petitions.filter(p => p.status === "완료").length, note: "답변이 완료된 민원", icon: CircleCheck },
  ];
  return <section className="aat-petition-metrics" aria-label="조회 가능한 민원 현황" aria-busy={loading}>{items.map(({ label, value, note, icon: Icon }) => <article className="aat-petition-metric" key={label}><div>{label}<span><Icon size={17} /></span></div>{loading ? <div className="aat-metric-skeleton" /> : <strong>{value.toLocaleString()}<small>건</small></strong>}<p>{note}</p></article>)}</section>;
}
