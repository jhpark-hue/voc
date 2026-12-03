import { useEffect, useRef, useState, useMemo } from 'react';
import * as d3 from 'd3';

// 엔티티 타입 정의
export type EntityType = 'petition_type' | 'department' | 'keyword' | 'regulation' | 'process_step' | 'location';

// 관계 타입 정의
export type RelationType = 'handles' | 'contains' | 'regulated_by' | 'collaborates' | 'relates_to' | 'requires' | 'located_in';

// 노드 인터페이스
export interface KnowledgeNode extends d3.SimulationNodeDatum {
  id: string;
  label: string;
  type: EntityType;
  size: number;
  color?: string;
  description?: string;
  properties?: Record<string, any>;
}

// 링크 인터페이스
export interface KnowledgeLink extends d3.SimulationLinkDatum<KnowledgeNode> {
  source: string | KnowledgeNode;
  target: string | KnowledgeNode;
  type: RelationType;
  strength: number;
  label?: string;
}

interface KnowledgeGraphProps {
  nodes: KnowledgeNode[];
  links: KnowledgeLink[];
  width?: number;
  height?: number;
  onNodeClick?: (node: KnowledgeNode) => void;
  onLinkClick?: (link: KnowledgeLink) => void;
}

// 색상 스케일을 컴포넌트 외부로 이동 (재생성 방지)
const colorScale = d3.scaleOrdinal<string>()
  .domain(['petition_type', 'department', 'keyword', 'regulation', 'process_step', 'location'])
  .range(['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4']);

const linkColorScale = d3.scaleOrdinal<string>()
  .domain(['handles', 'contains', 'regulated_by', 'collaborates', 'relates_to', 'requires', 'located_in'])
  .range(['#374151', '#6b7280', '#9ca3af', '#d1d5db', '#e5e7eb', '#f3f4f6', '#f9fafb']);

export default function KnowledgeGraph({ 
  nodes, 
  links, 
  width = 800, 
  height = 600,
  onNodeClick,
  onLinkClick 
}: KnowledgeGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const simulationRef = useRef<d3.Simulation<KnowledgeNode, KnowledgeLink> | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);

  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();
    if (!nodes || nodes.length === 0) return;
    let userAdjusted = false;

    // 마진 설정
    const margin = { top: 20, right: 20, bottom: 20, left: 20 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg.append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    // 줌 기능 설정
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .extent([[0, 0], [width, height]])
      .scaleExtent([0.01, 3])
      .on("zoom", (event) => {
        if (event.sourceEvent) userAdjusted = true;
        g.attr("transform", event.transform);
      });

    svg.call(zoom);
    const fit = () => {
      const bounds = g.node()?.getBBox();
      if (!bounds || !bounds.width || !bounds.height) return;
      const padding = 28;
      const scale = Math.min(1, Math.max(0.01,
        Math.min((width - padding * 2) / bounds.width, (height - padding * 2) / bounds.height)));
      svg.call(zoom.transform, d3.zoomIdentity
        .translate(width / 2 - (bounds.x + bounds.width / 2) * scale,
          height / 2 - (bounds.y + bounds.height / 2) * scale)
        .scale(scale));
    };
    fitRef.current = () => { userAdjusted = false; fit(); };

    // 화살표 마커 정의
    const defs = svg.append("defs");
    
    links.forEach(link => {
      const markerId = `arrow-${link.type}`;
      if (defs.select(`#${markerId}`).empty()) {
        defs.append("marker")
          .attr("id", markerId)
          .attr("viewBox", "0 -5 10 10")
          .attr("refX", 15)
          .attr("refY", 0)
          .attr("markerWidth", 6)
          .attr("markerHeight", 6)
          .attr("orient", "auto")
          .append("path")
          .attr("d", "M0,-5L10,0L0,5")
          .attr("fill", linkColorScale(link.type));
      }
    });

    // 존재하지 않는 노드를 참조하는 링크 제거 (D3 "node not found" 오류 방지)
    const nodeIds = new Set(nodes.map(n => n.id));
    const validLinks = links.filter(l => {
      const srcId = typeof l.source === 'string' ? l.source : (l.source as KnowledgeNode).id;
      const tgtId = typeof l.target === 'string' ? l.target : (l.target as KnowledgeNode).id;
      return nodeIds.has(srcId) && nodeIds.has(tgtId);
    });

    // 시뮬레이션 설정
    const simulation = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(validLinks)
        .id((d: any) => d.id)
        .distance(d => 80 + (d as KnowledgeLink).strength * 20)
        .strength(d => (d as KnowledgeLink).strength * 0.1))
      .force("charge", d3.forceManyBody().strength(-300))
      .force("center", d3.forceCenter(innerWidth / 2, innerHeight / 2))
      .force("collision", d3.forceCollide().radius((d: any) => d.size + 5));

    // 링크 그리기
    const link = g.append("g")
      .selectAll("line")
      .data(validLinks)
      .enter().append("line")
      .attr("stroke", d => linkColorScale(d.type))
      .attr("stroke-opacity", 0.6)
      .attr("stroke-width", d => Math.sqrt(d.strength * 3))
      .attr("marker-end", d => `url(#arrow-${d.type})`)
      .style("cursor", "pointer")
      .on("click", function(event, d) {
        event.stopPropagation();
        onLinkClick?.(d);
      });

    // 링크 레이블
    const linkLabel = g.append("g")
      .selectAll("text")
      .data(validLinks)
      .enter().append("text")
      .text(d => d.label || d.type)
      .attr("text-anchor", "middle")
      .attr("font-size", "10px")
      .attr("fill", "#6b7280")
      .attr("font-weight", "500")
      .style("pointer-events", "none")
      .style("opacity", 0);

    // 노드 그룹 생성
    const node = g.append("g")
      .selectAll("g")
      .data(nodes)
      .enter().append("g")
      .attr("class", "knowledge-node")
      .style("cursor", "pointer")
      .call(d3.drag<SVGGElement, KnowledgeNode>()
        .on("start", dragstarted)
        .on("drag", dragged)
        .on("end", dragended));

    // 노드 배경 원
    node.append("circle")
      .attr("r", d => d.size)
      .attr("fill", d => d.color || colorScale(d.type))
      .attr("stroke", "#fff")
      .attr("stroke-width", 2)
      .attr("opacity", 0.8);

    // 노드 아이콘/텍스트
    node.append("text")
      .text(d => getEntityIcon(d.type))
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .attr("font-size", d => `${Math.max(12, d.size / 2)}px`)
      .attr("font-weight", "bold")
      .attr("fill", "#fff")
      .style("pointer-events", "none");

    // 노드 레이블
    node.append("text")
      .text(d => d.label)
      .attr("text-anchor", "middle")
      .attr("dy", d => d.size + 15)
      .attr("font-size", "11px")
      .attr("font-weight", "500")
      .attr("fill", "#374151")
      .style("pointer-events", "none");

    // 툴팁
    const tooltip = d3.select("body").append("div")
      .attr("class", "d3-tooltip")
      .style("position", "absolute")
      .style("visibility", "hidden")
      .style("background", "rgba(0, 0, 0, 0.9)")
      .style("color", "white")
      .style("padding", "12px")
      .style("border-radius", "8px")
      .style("font-size", "12px")
      .style("max-width", "300px")
      .style("pointer-events", "none")
      .style("z-index", "1000");

    // 마우스 이벤트
    node
      .on("mouseover", function(event, d) {
        setHoveredNode(d.id);
        
        // 노드 하이라이트
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("stroke-width", 4)
          .attr("opacity", 1);

        // 연결된 링크 하이라이트
        link
          .style("opacity", l => (l.source as KnowledgeNode).id === d.id || (l.target as KnowledgeNode).id === d.id ? 1 : 0.3)
          .attr("stroke-width", l => {
            const isConnected = (l.source as KnowledgeNode).id === d.id || (l.target as KnowledgeNode).id === d.id;
            return isConnected ? Math.sqrt(l.strength * 5) : Math.sqrt(l.strength * 3);
          });

        // 관련 링크 레이블 표시
        linkLabel
          .style("opacity", l => (l.source as KnowledgeNode).id === d.id || (l.target as KnowledgeNode).id === d.id ? 1 : 0);

        // 연결된 노드 하이라이트
        node.select("circle")
          .style("opacity", n => {
            if (n.id === d.id) return 1;
            const isConnected = validLinks.some(l => 
              ((l.source as KnowledgeNode).id === d.id && (l.target as KnowledgeNode).id === n.id) ||
              ((l.target as KnowledgeNode).id === d.id && (l.source as KnowledgeNode).id === n.id)
            );
            return isConnected ? 0.8 : 0.3;
          });

        tooltip
          .style("visibility", "visible")
          .html(`
            <div style="margin-bottom: 8px;">
              <strong>${d.label}</strong>
            </div>
            <div style="margin-bottom: 4px;">타입: ${getEntityTypeName(d.type)}</div>
            <div style="margin-bottom: 4px;">크기: ${d.size}</div>
            ${d.description ? `<div style="margin-bottom: 8px;">${d.description}</div>` : ''}
            ${d.properties ? `<div style="font-size: 10px; color: #ccc;">
              ${Object.entries(d.properties).map(([key, value]) => `${key}: ${value}`).join('<br/>')}
            </div>` : ''}
          `);
      })
      .on("mousemove", function(event) {
        tooltip
          .style("top", (event.pageY - 10) + "px")
          .style("left", (event.pageX + 10) + "px");
      })
      .on("mouseout", function(event, d) {
        setHoveredNode(null);
        
        // 하이라이트 해제
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("stroke-width", 2)
          .attr("opacity", 0.8);

        // 모든 요소 원상복구
        link
          .style("opacity", 0.6)
          .attr("stroke-width", l => Math.sqrt(l.strength * 3));

        linkLabel.style("opacity", 0);

        node.select("circle").style("opacity", 0.8);

        tooltip.style("visibility", "hidden");
      })
      .on("click", function(event, d) {
        event.stopPropagation();
        setSelectedNode(selectedNode === d.id ? null : d.id);
        onNodeClick?.(d);
      });

    // 시뮬레이션 업데이트
    const renderPositions = () => {
      link
        .attr("x1", (d: any) => d.source.x)
        .attr("y1", (d: any) => d.source.y)
        .attr("x2", (d: any) => d.target.x)
        .attr("y2", (d: any) => d.target.y);

      linkLabel
        .attr("x", (d: any) => (d.source.x + d.target.x) / 2)
        .attr("y", (d: any) => (d.source.y + d.target.y) / 2);

      node
        .attr("transform", (d: any) => `translate(${d.x},${d.y})`);
      if (!userAdjusted) fit();
    };
    // Start with a settled layout so the first frame includes every node and
    // its actual text bounds; keep fitting until the user pans, zooms or drags.
    simulation.tick(180);
    renderPositions();
    simulation.on("tick", renderPositions);
    simulationRef.current = simulation;
    let disposed = false;
    document.fonts.ready.then(() => {
      if (!disposed && !userAdjusted) fit();
    });

    // 드래그 함수들
    function dragstarted(event: any, d: any) {
      userAdjusted = true;
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }

    function dragged(event: any, d: any) {
      d.fx = event.x;
      d.fy = event.y;
    }

    function dragended(event: any, d: any) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }


    return () => {
      disposed = true;
      simulation.stop();
      simulationRef.current = null;
      fitRef.current = () => {};
      svg.on(".zoom", null);
      tooltip.remove();
    };

  }, [nodes, links, width, height]);

  // 엔티티 타입별 아이콘
  function getEntityIcon(type: EntityType): string {
    switch (type) {
      case 'petition_type': return '📝';
      case 'department': return '🏢';
      case 'keyword': return '🏷️';
      case 'regulation': return '📋';
      case 'process_step': return '⚙️';
      case 'location': return '📍';
      default: return '●';
    }
  }

  // 엔티티 타입 한글명
  function getEntityTypeName(type: EntityType): string {
    switch (type) {
      case 'petition_type': return '민원유형';
      case 'department': return '부서';
      case 'keyword': return '키워드';
      case 'regulation': return '법규';
      case 'process_step': return '처리단계';
      case 'location': return '지역';
      default: return '기타';
    }
  }

  return (
    <div className="knowledge-graph-container" style={{ width: '100%', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button type="button" onClick={() => fitRef.current()}
          style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 12px', background: '#fff', fontSize: 13 }}>
          전체 보기
        </button>
      </div>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-label="민원 연관 관계 그래프"
        style={{ display: 'block', width: '100%', border: '1px solid #e5e7eb', borderRadius: '8px', background: '#fafafa' }}
      />
    </div>
  );
}