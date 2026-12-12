import type {
  KnowledgeNode,
  KnowledgeLink,
  EntityType,
} from "./KnowledgeGraph";

export const ENTITY_STYLES: Record<
  EntityType,
  { label: string; color: string; icon: string }
> = {
  department: { label: "부서", color: "#17785c", icon: "부" },
  keyword: { label: "키워드", color: "#b77816", icon: "#" },
  petition_type: { label: "민원유형", color: "#3976be", icon: "유" },
  regulation: { label: "기준 키워드", color: "#8564ad", icon: "법" },
  process_step: { label: "처리 단계", color: "#be5e61", icon: "단" },
  location: { label: "지역", color: "#368991", icon: "지" },
};
export const RELATION_LABELS: Record<string, string> = {
  handles: "처리",
  contains: "포함",
  regulated_by: "기준 관련",
  collaborates: "협업",
  relates_to: "관련",
  requires: "다음 단계",
  located_in: "지역 관련",
};
export const endpointId = (value: KnowledgeLink["source"]) =>
  typeof value === "string" ? value : value?.id;

/** D3 mutates positions and link endpoints. Never hand it query-cache objects. */
export function prepareKnowledgeGraph(
  nodes: KnowledgeNode[],
  links: KnowledgeLink[],
) {
  const unique = new Map<string, KnowledgeNode>();
  for (const node of nodes || []) {
    if (!node.id || !ENTITY_STYLES[node.type] || unique.has(node.id)) continue;
    unique.set(node.id, {
      ...node,
      properties: { ...node.properties },
      size: node.type === "department" ? 25 : 18,
    });
  }
  const seen = new Set<string>();
  const valid: KnowledgeLink[] = [];
  for (const link of links || []) {
    const source = endpointId(link.source),
      target = endpointId(link.target);
    if (
      !source ||
      !target ||
      source === target ||
      !unique.has(source) ||
      !unique.has(target)
    )
      continue;
    const key = JSON.stringify([source, target, link.type]);
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({
      ...link,
      source,
      target,
      strength: Number.isFinite(link.strength)
        ? Math.max(0, Math.min(1, link.strength))
        : 0,
    });
  }
  return { nodes: [...unique.values()], links: valid };
}

export function filterKnowledgeGraph(
  graph: ReturnType<typeof prepareKnowledgeGraph>,
  types: EntityType[],
  minimum: number,
  focus?: string | null,
) {
  const allowed = new Set(
    graph.nodes.filter((n) => types.includes(n.type)).map((n) => n.id),
  );
  let links = graph.links.filter(
    (l) =>
      allowed.has(endpointId(l.source)) &&
      allowed.has(endpointId(l.target)) &&
      l.strength >= minimum,
  );
  if (focus && allowed.has(focus)) {
    const neighbors = new Set([focus]);
    links.forEach((l) => {
      if (endpointId(l.source) === focus) neighbors.add(endpointId(l.target));
      if (endpointId(l.target) === focus) neighbors.add(endpointId(l.source));
    });
    links = links.filter(
      (l) => endpointId(l.source) === focus || endpointId(l.target) === focus,
    );
    return { nodes: graph.nodes.filter((n) => neighbors.has(n.id)), links };
  }
  return { nodes: graph.nodes.filter((n) => allowed.has(n.id)), links };
}
