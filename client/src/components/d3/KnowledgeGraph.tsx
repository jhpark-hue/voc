import { useEffect, useRef, useState, useMemo, useId } from "react";
import * as d3 from "d3";
import {
  Search,
  Plus,
  Minus,
  Maximize2,
  RotateCcw,
  X,
  Network,
  ArrowRight,
} from "lucide-react";
import {
  ENTITY_STYLES,
  RELATION_LABELS,
  endpointId,
  prepareKnowledgeGraph,
  filterKnowledgeGraph,
} from "./knowledge-graph-model";
import "./knowledge-graph.css";
import GraphRelatedPetitions from "./GraphRelatedPetitions";

export type EntityType =
  | "petition_type"
  | "department"
  | "keyword"
  | "regulation"
  | "process_step"
  | "location";
export type RelationType =
  | "handles"
  | "contains"
  | "regulated_by"
  | "collaborates"
  | "relates_to"
  | "requires"
  | "located_in";
export interface KnowledgeNode extends d3.SimulationNodeDatum {
  id: string;
  label: string;
  type: EntityType;
  size: number;
  color?: string;
  description?: string;
  properties?: Record<string, any>;
}
export interface KnowledgeLink extends d3.SimulationLinkDatum<KnowledgeNode> {
  source: string | KnowledgeNode;
  target: string | KnowledgeNode;
  type: RelationType;
  strength: number;
  label?: string;
}
interface Props {
  snapshotId?: string;
  onRefreshGraph?: () => void;
  nodes: KnowledgeNode[];
  links: KnowledgeLink[];
  width?: number;
  height?: number;
  onNodeClick?: (node: KnowledgeNode) => void;
  onLinkClick?: (link: KnowledgeLink) => void;
}
const relationLabel = (link: KnowledgeLink) =>
  link.type === "collaborates" && link.label
    ? link.label
    : RELATION_LABELS[link.type] || link.label || "관련";
const ALL_TYPES = Object.keys(ENTITY_STYLES) as EntityType[];
const PROPERTY_NAMES: Record<string, string> = {
  petition_count: "민원 건수",
  responded_count: "답변 건수",
  response_rate: "답변 비율",
  frequency: "언급 횟수",
  department_count: "연결 부서 수",
  reference_count: "참조 횟수",
};

export default function KnowledgeGraph({
  snapshotId,
  onRefreshGraph,
  nodes,
  links,
  width = 800,
  height = 620,
  onNodeClick,
  onLinkClick,
}: Props) {
  const graph = useMemo(
    () => prepareKnowledgeGraph(nodes, links),
    [nodes, links],
  );
  const [types, setTypes] = useState<EntityType[]>(ALL_TYPES);
  const [minimum, setMinimum] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<KnowledgeLink | null>(null);
  const [focusOnly, setFocusOnly] = useState(false);
  const [stageWidth, setStageWidth] = useState(width);
  const [zoomPercent, setZoomPercent] = useState(100);
  const detailRef = useRef<HTMLElement>(null);
  const relatedRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null),
    svgRef = useRef<SVGSVGElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const selectedLinkRef = useRef(selectedLink);
  selectedLinkRef.current = selectedLink;
  const callbacks = useRef({ onNodeClick, onLinkClick });
  callbacks.current = { onNodeClick, onLinkClick };
  const actions = useRef({
    fit: () => {},
    zoom: (_factor: number) => {},
    reset: () => {},
    highlight: (_id: string | null) => {},
  });
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const markerId = `kg-arrow-${useId().replace(/:/g, "")}`;
  const focusId = focusOnly ? selected : null;
  const visible = useMemo(
    () => filterKnowledgeGraph(graph, types, minimum, focusId),
    [graph, types, minimum, focusId],
  );
  const selectedData = graph.nodes.find((n) => n.id === selected);
  const connections = useMemo(
    () =>
      selected
        ? graph.links
            .filter(
              (l) =>
                (endpointId(l.source) === selected ||
                  endpointId(l.target) === selected) &&
                l.strength >= minimum &&
                types.includes(
                  graph.nodes.find((n) => n.id === endpointId(l.source))!.type,
                ) &&
                types.includes(
                  graph.nodes.find((n) => n.id === endpointId(l.target))!.type,
                ),
            )
            .sort((a, b) => b.strength - a.strength)
        : [],
    [graph, selected, minimum, types],
  );
  const results = useMemo(
    () =>
      query.trim()
        ? graph.nodes
            .filter(
              (n) =>
                types.includes(n.type) &&
                n.label
                  .toLocaleLowerCase()
                  .includes(query.trim().toLocaleLowerCase()),
            )
            .slice(0, 8)
        : [],
    [graph, types, query],
  );
  const canvasHeight = Math.min(height, stageWidth < 600 ? 460 : 600);
  const clearSelection = () => {
    setSelected(null);
    setSelectedLink(null);
    setFocusOnly(false);
  };
  const selectNode = (node: KnowledgeNode) => {
    setSelected(node.id);
    setSelectedLink(null);
    setQuery("");
    callbacks.current.onNodeClick?.(node);
  };

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () =>
      setStageWidth(Math.max(240, stage.clientWidth || width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [width]);
  useEffect(() => {
    if (selected && (!selectedData || !types.includes(selectedData.type)))
      clearSelection();
    setSelectedLink(null);
  }, [graph, types, minimum]);
  useEffect(() => {
    actions.current.highlight(selected);
  }, [selected, selectedLink, visible]);
  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selected, selectedLink]);

  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();
    if (!visible.nodes.length) {
      actions.current = {
        fit: () => {},
        zoom: () => {},
        reset: () => {},
        highlight: () => {},
      };
      return;
    }
    // Every simulation receives its own fresh objects; selection does not recreate it.
    const simulationNodes: KnowledgeNode[] = visible.nodes.map((n, i) => ({
      ...n,
      ...positions.current.get(n.id),
      x:
        positions.current.get(n.id)?.x ??
        stageWidth / 2 + Math.cos(i * 2.39996) * 120,
      y:
        positions.current.get(n.id)?.y ??
        canvasHeight / 2 + Math.sin(i * 2.39996) * 120,
    }));
    const simulationLinks: KnowledgeLink[] = visible.links.map((l) => ({
      ...l,
      source: endpointId(l.source),
      target: endpointId(l.target),
    }));
    const g = svg.append("g");
    let adjusted = false;
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .extent([
        [0, 0],
        [stageWidth, canvasHeight],
      ])
      .scaleExtent([0.05, 3])
      .on("zoom", (event) => {
        g.attr("transform", event.transform);
        setZoomPercent(Math.round(event.transform.k * 100));
        if (event.sourceEvent) adjusted = true;
      });
    svg
      .call(zoom)
      .on("dblclick.zoom", null)
      .on("click.clear", () => clearSelection());
    svg
      .append("defs")
      .append("marker")
      .attr("id", markerId)
      .attr("viewBox", "0 -4 8 8")
      .attr("refX", 7)
      .attr("markerUnits", "userSpaceOnUse")
      .attr("markerWidth", 7)
      .attr("markerHeight", 7)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-4L8,0L0,4")
      .attr("fill", "#8baca0");
    const link = g
      .append("g")
      .selectAll<SVGLineElement, KnowledgeLink>("line")
      .data(simulationLinks)
      .join("line")
      .attr("class", "kg-edge")
      .attr("stroke", "#93ada3")
      .attr("stroke-width", (l) => 0.8 + l.strength * 1.6)
      .attr("marker-end", `url(#${markerId})`);
    const hit = g
      .append("g")
      .selectAll<SVGLineElement, KnowledgeLink>("line")
      .data(simulationLinks)
      .join("line")
      .attr("stroke", "transparent")
      .attr("stroke-width", 14)
      .style("cursor", "pointer")
      .on("click", (event, l) => {
        event.stopPropagation();
        setSelected(null);
        setSelectedLink({ ...l });
        setFocusOnly(false);
        callbacks.current.onLinkClick?.(l);
      });
    hit
      .append("title")
      .text(
        (l) =>
          `${RELATION_LABELS[l.type] || l.type} · 관계 점수 ${l.strength.toFixed(2)}`,
      );
    const labels = g
      .append("g")
      .selectAll<SVGTextElement, KnowledgeLink>("text")
      .data(simulationLinks)
      .join("text")
      .attr("class", "kg-edge-label")
      .text((l) => relationLabel(l))
      .attr("text-anchor", "middle")
      .style("opacity", 0);
    const node = g
      .append("g")
      .selectAll<SVGGElement, KnowledgeNode>("g")
      .data(simulationNodes)
      .join("g")
      .attr("class", "kg-node")
      .attr("tabindex", 0)
      .attr("role", "button")
      .attr("aria-label", (n) => `${ENTITY_STYLES[n.type].label}: ${n.label}`)
      .attr("aria-pressed", (n) => String(n.id === selectedRef.current))
      .style("cursor", "pointer");
    node
      .append("circle")
      .attr("r", (n) => n.size + 5)
      .attr("class", "kg-node-halo");
    node
      .append("circle")
      .attr("r", (n) => n.size)
      .attr("fill", (n) => ENTITY_STYLES[n.type].color)
      .attr("stroke", "white")
      .attr("stroke-width", 3);
    node
      .append("text")
      .text((n) => ENTITY_STYLES[n.type].icon)
      .attr("text-anchor", "middle")
      .attr("dy", ".35em")
      .attr("fill", "white")
      .attr("font-size", 14)
      .attr("font-weight", 700)
      .style("pointer-events", "none");
    node
      .append("text")
      .text((n) => (n.label.length > 20 ? n.label.slice(0, 19) + "…" : n.label))
      .attr("class", "kg-node-label")
      .attr("text-anchor", "middle")
      .attr("dy", (n) => n.size + 20);
    // Native titles and React detail text escape data instead of injecting HTML.
    node
      .append("title")
      .text(
        (n) =>
          `${n.label}\n${ENTITY_STYLES[n.type].label}${n.description ? "\n" + n.description : ""}`,
      );
    const highlight = (id: string | null) => {
      const activeLink = id ? null : selectedLinkRef.current;
      const active = Boolean(id || activeLink);
      const connected = (l: KnowledgeLink) =>
        id
          ? endpointId(l.source) === id || endpointId(l.target) === id
          : !!activeLink &&
            l.type === activeLink.type &&
            endpointId(l.source) === endpointId(activeLink.source) &&
            endpointId(l.target) === endpointId(activeLink.target);
      const neighbors = new Set(id ? [id] : []);
      if (activeLink) {
        neighbors.add(endpointId(activeLink.source));
        neighbors.add(endpointId(activeLink.target));
      }
      simulationLinks.forEach((l) => {
        if (endpointId(l.source) === id) neighbors.add(endpointId(l.target));
        if (endpointId(l.target) === id) neighbors.add(endpointId(l.source));
      });
      node
        .attr("opacity", (n) => (!active || neighbors.has(n.id) ? 1 : 0.2))
        .attr("aria-pressed", (n) => String(n.id === selectedRef.current))
        .classed("is-selected", (n) => n.id === selectedRef.current);
      link
        .attr("opacity", (l) => (!active ? 0.28 : connected(l) ? 1 : 0.08))
        .attr("stroke", (l) =>
          active && connected(l) ? "#17785c" : "#93ada3",
        );
      labels.style("opacity", (l) => (active && connected(l) ? 1 : 0));
    };
    node
      .on("mouseenter", (_, n) => highlight(n.id))
      .on("mouseleave", () => highlight(selectedRef.current))
      .on("focus", (_, n) => highlight(n.id))
      .on("blur", () => highlight(selectedRef.current))
      .on("click", (event, n) => {
        event.stopPropagation();
        if (selectedRef.current === n.id) clearSelection();
        else selectNode(n);
      })
      .on("keydown", (event, n) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          if (selectedRef.current === n.id) clearSelection();
          else selectNode(n);
        }
        if (event.key === "Escape") clearSelection();
      });
    const centers: Record<EntityType, [number, number]> = {
      department: [0.28, 0.5],
      keyword: [0.72, 0.45],
      petition_type: [0.5, 0.25],
      regulation: [0.72, 0.8],
      process_step: [0.45, 0.82],
      location: [0.2, 0.8],
    };
    const simulation = d3
      .forceSimulation<KnowledgeNode>(simulationNodes)
      .randomSource(d3.randomLcg(0.42))
      .force(
        "link",
        d3
          .forceLink<KnowledgeNode, KnowledgeLink>(simulationLinks)
          .id((n) => n.id)
          .distance((l) => 155 - l.strength * 65)
          .strength(0.22),
      )
      .force("charge", d3.forceManyBody().strength(-450))
      .force(
        "x",
        d3
          .forceX<KnowledgeNode>((n) => stageWidth * centers[n.type][0])
          .strength(0.1),
      )
      .force(
        "y",
        d3
          .forceY<KnowledgeNode>((n) => canvasHeight * centers[n.type][1])
          .strength(0.13),
      )
      .force(
        "collision",
        d3
          .forceCollide<KnowledgeNode>((n) =>
            Math.max(n.size + 22, Math.min(75, n.label.length * 4)),
          )
          .iterations(3),
      )
      .stop();
    const render = () => {
      const point = (l: KnowledgeLink, source: boolean, axis: "x" | "y") => {
        const s = l.source as KnowledgeNode,
          t = l.target as KnowledgeNode;
        const dx = t.x! - s.x!,
          dy = t.y! - s.y!,
          length = Math.hypot(dx, dy) || 1;
        return source
          ? s[axis]! + ((axis === "x" ? dx : dy) / length) * (s.size + 2)
          : t[axis]! - ((axis === "x" ? dx : dy) / length) * (t.size + 9);
      };
      [link, hit].forEach((selection) =>
        selection
          .attr("x1", (l) => point(l, true, "x"))
          .attr("y1", (l) => point(l, true, "y"))
          .attr("x2", (l) => point(l, false, "x"))
          .attr("y2", (l) => point(l, false, "y")),
      );
      labels
        .attr(
          "x",
          (l) =>
            ((l.source as KnowledgeNode).x! + (l.target as KnowledgeNode).x!) /
            2,
        )
        .attr(
          "y",
          (l) =>
            ((l.source as KnowledgeNode).y! + (l.target as KnowledgeNode).y!) /
              2 -
            5,
        );
      node.attr("transform", (n) => `translate(${n.x},${n.y})`);
      simulationNodes.forEach((n) =>
        positions.current.set(n.id, { x: n.x!, y: n.y! }),
      );
    };
    const fit = () => {
      const bounds = g.node()?.getBBox();
      if (!bounds?.width || !bounds.height) return;
      const scale = Math.max(
        0.05,
        Math.min(
          1.2,
          (stageWidth - 64) / bounds.width,
          (canvasHeight - 64) / bounds.height,
        ),
      );
      svg.call(
        zoom.transform,
        d3.zoomIdentity
          .translate(
            stageWidth / 2 - (bounds.x + bounds.width / 2) * scale,
            canvasHeight / 2 - (bounds.y + bounds.height / 2) * scale,
          )
          .scale(scale),
      );
    };
    node.call(
      d3
        .drag<SVGGElement, KnowledgeNode>()
        .on("start", () => {
          adjusted = true;
        })
        .on("drag", (event, n) => {
          n.x = event.x;
          n.y = event.y;
          render();
        }),
    );
    simulation.tick(180);
    render();
    fit();
    highlight(selectedRef.current);
    actions.current = {
      fit,
      zoom: (factor) => {
        adjusted = true;
        svg.call(zoom.scaleBy, factor);
      },
      reset: () => {
        simulationNodes.forEach((n, i) => {
          n.x = stageWidth / 2 + Math.cos(i * 2.39996) * 120;
          n.y = canvasHeight / 2 + Math.sin(i * 2.39996) * 120;
          n.vx = 0;
          n.vy = 0;
        });
        simulation.alpha(1).tick(180);
        render();
        fit();
      },
      highlight,
    };
    let disposed = false;
    document.fonts.ready.then(() => {
      if (!disposed && !adjusted) fit();
    });
    return () => {
      disposed = true;
      simulation.stop();
      svg.on(".zoom", null).on(".clear", null);
    };
  }, [visible.nodes, visible.links, stageWidth, canvasHeight, markerId]);

  const formatProperty = (key: string, value: unknown) =>
    key === "response_rate" && Number.isFinite(Number(value))
      ? `${(Number(value) * 100).toFixed(1)}%`
      : typeof value === "number"
        ? value.toLocaleString("ko-KR")
        : String(value);
  return (
    <div className="kg-explorer">
      <div className="kg-toolbar">
        <div className="kg-search">
          <Search size={16} aria-hidden="true" />
          <input
            aria-label="연관 항목 검색"
            placeholder="부서·키워드·처리 단계 검색"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) {
                e.preventDefault();
                selectNode(results[0]);
              }
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query && (
            <button aria-label="검색어 지우기" onClick={() => setQuery("")}>
              <X size={15} />
            </button>
          )}
          {query.trim() && (
            <div className="kg-results">
              {results.length ? (
                results.map((n) => (
                  <button key={n.id} onClick={() => selectNode(n)}>
                    <span style={{ color: ENTITY_STYLES[n.type].color }}>
                      {ENTITY_STYLES[n.type].label}
                    </span>
                    {n.label}
                  </button>
                ))
              ) : (
                <p>일치하는 항목이 없습니다.</p>
              )}
            </div>
          )}
        </div>
        <div className="kg-filter-strength">
          <label htmlFor={`${markerId}-strength`}>
            최소 관계 점수 <strong>{minimum.toFixed(1)}</strong>
          </label>
          <input
            id={`${markerId}-strength`}
            aria-label="최소 관계 점수"
            type="range"
            min="0"
            max="1"
            step="0.1"
            value={minimum}
            onChange={(e) => setMinimum(Number(e.target.value))}
          />
        </div>
        <button
          className="kg-reset"
          onClick={() => {
            setTypes(ALL_TYPES);
            setMinimum(0);
            setQuery("");
            clearSelection();
          }}
        >
          필터 초기화
        </button>
      </div>
      <div className="kg-types" aria-label="항목 유형 필터">
        {ALL_TYPES.map((type) => {
          const style = ENTITY_STYLES[type],
            count = graph.nodes.filter((n) => n.type === type).length;
          return (
            <button
              key={type}
              aria-pressed={types.includes(type)}
              disabled={!count}
              onClick={() =>
                setTypes((current) =>
                  current.includes(type)
                    ? current.filter((t) => t !== type)
                    : [...current, type],
                )
              }
            >
              <span style={{ background: style.color }} />
              {style.label}
              <b>{count}</b>
            </button>
          );
        })}
      </div>
      <div className="kg-workspace">
        <div ref={stageRef} className="kg-stage">
          <div className="kg-canvas-meta" aria-live="polite">
            표시 항목 <b>{visible.nodes.length}</b> / {graph.nodes.length} ·
            연결 <b>{visible.links.length}</b> / {graph.links.length}
            {selectedData && (
              <>
                {" "}
                · 선택: <strong>{selectedData.label}</strong>
              </>
            )}
          </div>
          <svg
            ref={svgRef}
            width={stageWidth}
            height={canvasHeight}
            viewBox={`0 0 ${stageWidth} ${canvasHeight}`}
            aria-label="민원 연관 관계 그래프"
            className="kg-svg"
          />
          {!visible.nodes.length && (
            <div className="kg-empty">
              <Network size={34} />
              <strong>표시할 항목이 없습니다</strong>
              <span>유형 필터를 다시 선택해 주세요.</span>
              <button
                onClick={() => {
                  setTypes(ALL_TYPES);
                  setMinimum(0);
                }}
              >
                전체 유형 표시
              </button>
            </div>
          )}
          <div className="kg-zoom">
            <button
              aria-label="그래프 축소"
              onClick={() => actions.current.zoom(1 / 1.25)}
            >
              <Minus size={17} />
            </button>
            <span aria-label="확대 비율">{zoomPercent}%</span>
            <button
              aria-label="그래프 확대"
              onClick={() => actions.current.zoom(1.25)}
            >
              <Plus size={17} />
            </button>
            <i />
            <button
              aria-label="그래프 전체 보기"
              title="전체 보기"
              onClick={() => actions.current.fit()}
            >
              <Maximize2 size={17} />
            </button>
            <button
              aria-label="그래프 배치 초기화"
              title="배치 초기화"
              onClick={() => actions.current.reset()}
            >
              <RotateCcw size={17} />
            </button>
          </div>
        </div>
        <aside
          ref={detailRef}
          className="kg-detail"
          aria-label="연관 항목 상세"
        >
          <div className="kg-detail-header">
            <span>관계 탐색</span>
            {(selectedData || selectedLink) && (
              <button aria-label="선택 해제" onClick={clearSelection}>
                <X size={17} />
              </button>
            )}
          </div>
          {selectedData ? (
            <>
              <span
                className="kg-kind"
                style={{ color: ENTITY_STYLES[selectedData.type].color }}
              >
                {ENTITY_STYLES[selectedData.type].label}
              </span>
              <h3>{selectedData.label}</h3>
              {(selectedData.type === "department" ||
                selectedData.type === "keyword") && (
                <button
                  className="kg-related-jump"
                  onClick={() => {
                    relatedRef.current?.focus({ preventScroll: true });
                    relatedRef.current?.scrollIntoView({
                      block: "start",
                      behavior: "auto",
                    });
                  }}
                >
                  관련 민원 목록 보기 ↓
                </button>
              )}
              <p className="kg-description">
                {selectedData.description || "집계 관계에 포함된 항목입니다."}
              </p>
              {Object.keys(selectedData.properties || {}).length > 0 && (
                <dl>
                  {Object.entries(selectedData.properties || {}).map(
                    ([key, value]) => (
                      <div key={key}>
                        <dt>{PROPERTY_NAMES[key] || key}</dt>
                        <dd>{formatProperty(key, value)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              )}
              <label className="kg-focus">
                <input
                  type="checkbox"
                  checked={focusOnly}
                  onChange={(e) => setFocusOnly(e.target.checked)}
                />
                이 항목의 연결만 보기
              </label>
              <h4>
                연결된 관계 <span>{connections.length}</span>
              </h4>
              <div className="kg-connection-list">
                {connections.map((l, i) => {
                  const otherId =
                      endpointId(l.source) === selected
                        ? endpointId(l.target)
                        : endpointId(l.source),
                    other = graph.nodes.find((n) => n.id === otherId)!;
                  return (
                    <button
                      key={`${otherId}-${l.type}-${i}`}
                      onClick={() => selectNode(other)}
                    >
                      <span className="kg-connection-title">
                        <i
                          style={{
                            background: ENTITY_STYLES[other.type].color,
                          }}
                        />
                        {other.label}
                        <ArrowRight size={13} />
                      </span>
                      <span className="kg-connection-meta">
                        {relationLabel(l)} · 점수 {l.strength.toFixed(2)}
                      </span>
                      <span className="kg-strength-bar">
                        <span style={{ width: `${l.strength * 100}%` }} />
                      </span>
                    </button>
                  );
                })}
                {!connections.length && (
                  <p>현재 필터에 해당하는 연결이 없습니다.</p>
                )}
              </div>
            </>
          ) : selectedLink ? (
            <>
              <span className="kg-kind">관계 상세</span>
              <h3>{relationLabel(selectedLink)}</h3>
              <p>
                {
                  graph.nodes.find(
                    (n) => n.id === endpointId(selectedLink.source),
                  )?.label
                }{" "}
                →{" "}
                {
                  graph.nodes.find(
                    (n) => n.id === endpointId(selectedLink.target),
                  )?.label
                }
              </p>
              <dl>
                <div>
                  <dt>관계 점수</dt>
                  <dd>{selectedLink.strength.toFixed(2)} / 1.00</dd>
                </div>
              </dl>
              <p className="kg-description">
                서버 집계 규칙의 상대 점수입니다. 유사도 확률이나 정확도, 개별
                민원 건수를 의미하지 않습니다.
              </p>
            </>
          ) : (
            <div className="kg-welcome">
              <Network size={32} />
              <h3>연결에서 맥락을 찾으세요</h3>
              <p>
                부서나 키워드를 선택하면 상세 정보와 연결된 항목을 확인할 수
                있습니다.
              </p>
              <h4>연결이 많은 항목</h4>
              {[...graph.nodes]
                .filter((n) => types.includes(n.type))
                .map((n) => ({
                  n,
                  count: visible.links.filter(
                    (l) =>
                      endpointId(l.source) === n.id ||
                      endpointId(l.target) === n.id,
                  ).length,
                }))
                .sort((a, b) => b.count - a.count)
                .slice(0, 5)
                .map(({ n, count }) => (
                  <button key={n.id} onClick={() => selectNode(n)}>
                    <span>{n.label}</span>
                    <b>{count}개</b>
                  </button>
                ))}
            </div>
          )}
        </aside>
      </div>
      {selectedData &&
        (selectedData.type === "department" ||
          selectedData.type === "keyword") && (
          <div ref={relatedRef} tabIndex={-1} className="kg-related-target">
            <GraphRelatedPetitions
              key={`${snapshotId}:${selectedData.id}`}
              node={selectedData}
              snapshotId={snapshotId}
              onRefreshGraph={onRefreshGraph}
            />
          </div>
        )}
      <div className="kg-footnote">
        <span>
          항목 선택 · 드래그로 이동 · 휠/버튼으로 확대 · 빈 공간 클릭으로 선택
          해제
        </span>
        <p>
          개별 민원이 아닌 집계 항목의 관계입니다. 선 굵기는 서버 관계 점수이며
          인과관계·정확도를 뜻하지 않습니다. 원 크기는 유형별 표시 크기이고 실제
          건수는 상세에서 확인합니다. 키워드는 최대 500건의 추출 결과를
          사용합니다.
        </p>
      </div>
    </div>
  );
}
