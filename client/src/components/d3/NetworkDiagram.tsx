import { useEffect, useRef } from 'react';
import * as d3 from 'd3';

interface NetworkNode {
  id: string;
  type: 'department' | 'cluster';
  label: string;
  value: number;
  department?: string;
}

interface NetworkLink {
  source: string;
  target: string;
  value: number;
  type: 'cluster_relation' | 'dept_relation';
}

interface NetworkDiagramProps {
  nodes: NetworkNode[];
  links: NetworkLink[];
  width?: number;
  height?: number;
}

export default function NetworkDiagram({ nodes, links, width = 600, height = 400 }: NetworkDiagramProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!nodes || nodes.length === 0 || !svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    // 마진 설정
    const margin = { top: 20, right: 20, bottom: 20, left: 20 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg.append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    // 스케일 설정
    const maxValue = d3.max(nodes, d => d.value) || 1;
    const radiusScale = d3.scaleLinear()
      .domain([0, maxValue])
      .range([8, 25]);

    // 색상 스케일
    const colorScale = d3.scaleOrdinal()
      .domain(['department', 'cluster'])
      .range(['#3b82f6', '#10b981']);

    // 시뮬레이션 설정
    const simulation = d3.forceSimulation(nodes as any)
      .force("link", d3.forceLink(links as any).id((d: any) => d.id).distance(80))
      .force("charge", d3.forceManyBody().strength(-200))
      .force("center", d3.forceCenter(innerWidth / 2, innerHeight / 2))
      .force("collision", d3.forceCollide().radius((d: any) => radiusScale(d.value) + 5));

    // 링크 그리기
    const link = g.append("g")
      .selectAll("line")
      .data(links)
      .enter().append("line")
      .attr("stroke", "#999")
      .attr("stroke-opacity", 0.6)
      .attr("stroke-width", d => Math.sqrt(d.value * 2));

    // 노드 그룹 생성
    const node = g.append("g")
      .selectAll("g")
      .data(nodes)
      .enter().append("g")
      .attr("class", "network-node")
      .style("cursor", "pointer")
      .call(d3.drag<SVGGElement, any>()
        .on("start", dragstarted)
        .on("drag", dragged)
        .on("end", dragended));

    // 노드 원
    node.append("circle")
      .attr("r", d => radiusScale(d.value))
      .attr("fill", d => colorScale(d.type) as string)
      .attr("stroke", "#fff")
      .attr("stroke-width", 2);

    // 노드 레이블
    node.append("text")
      .text(d => d.label)
      .attr("text-anchor", "middle")
      .attr("dy", d => radiusScale(d.value) + 15)
      .style("font-size", "11px")
      .style("font-weight", "500")
      .style("fill", "#374151");

    // 노드 값 표시
    node.append("text")
      .text(d => d.value.toString())
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .style("font-size", "10px")
      .style("font-weight", "bold")
      .style("fill", "#fff");

    // 툴팁
    const tooltip = d3.select("body").append("div")
      .attr("class", "d3-tooltip")
      .style("position", "absolute")
      .style("visibility", "hidden")
      .style("background", "rgba(0, 0, 0, 0.8)")
      .style("color", "white")
      .style("padding", "8px")
      .style("border-radius", "4px")
      .style("font-size", "12px")
      .style("pointer-events", "none")
      .style("z-index", "1000");

    // 마우스 이벤트
    node
      .on("mouseover", function(event, d) {
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("r", radiusScale(d.value) + 3);

        tooltip
          .style("visibility", "visible")
          .html(`
            <strong>${d.label}</strong><br/>
            유형: ${d.type === 'department' ? '부서' : '클러스터'}<br/>
            연결수: ${d.value}<br/>
            ${d.department ? `부서: ${d.department}` : ''}
          `);
      })
      .on("mousemove", function(event) {
        tooltip
          .style("top", (event.pageY - 10) + "px")
          .style("left", (event.pageX + 10) + "px");
      })
      .on("mouseout", function(event, d) {
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("r", radiusScale(d.value));

        tooltip.style("visibility", "hidden");
      });

    // 시뮬레이션 업데이트 (경계 제한 적용)
    simulation.on("tick", () => {
      // 노드 위치를 경계 내로 제한
      nodes.forEach((d: any) => {
        const radius = radiusScale(d.value);
        d.x = Math.max(radius + 30, Math.min(innerWidth - radius - 30, d.x));
        d.y = Math.max(radius + 30, Math.min(innerHeight - radius - 30, d.y));
      });

      link
        .attr("x1", (d: any) => d.source.x)
        .attr("y1", (d: any) => d.source.y)
        .attr("x2", (d: any) => d.target.x)
        .attr("y2", (d: any) => d.target.y);

      node
        .attr("transform", (d: any) => `translate(${d.x},${d.y})`);
    });

    // 드래그 함수들
    function dragstarted(event: any, d: any) {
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

    // 범례
    const legend = g.append("g")
      .attr("class", "legend")
      .attr("transform", `translate(20, 20)`);

    const legendData = [
      { type: 'department', label: '부서', color: '#3b82f6' },
      { type: 'cluster', label: '클러스터', color: '#10b981' }
    ];

    const legendItems = legend.selectAll(".legend-item")
      .data(legendData)
      .enter().append("g")
      .attr("class", "legend-item")
      .attr("transform", (d, i) => `translate(0, ${i * 20})`);

    legendItems.append("circle")
      .attr("r", 6)
      .attr("fill", d => d.color)
      .attr("cx", 0)
      .attr("cy", 0);

    legendItems.append("text")
      .text(d => d.label)
      .attr("x", 15)
      .attr("y", 0)
      .attr("dy", "0.35em")
      .style("font-size", "11px")
      .style("fill", "#374151");

    return () => {
      d3.selectAll(".d3-tooltip").remove();
    };

  }, [nodes, links, width, height]);

  return (
    <div className="network-diagram-container" style={{ overflow: 'hidden', width: '100%', maxWidth: width }}>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        style={{ border: '1px solid #e5e7eb', borderRadius: '8px', display: 'block' }}
      />
    </div>
  );
}