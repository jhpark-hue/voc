import { useEffect, useRef } from 'react';
import * as d3 from 'd3';

interface ClusterData {
  cluster_id: string;
  center_topic: string;
  petitions_count: number;
  avg_urgency: number;
  main_keywords: string[];
  departments: string[];
  representative_petition: {
    title: string;
    content: string;
    department: string;
  };
}

interface ClusterAnalysisProps {
  data: ClusterData[];
  width?: number;
  height?: number;
}

export default function ClusterAnalysis({ data, width = 600, height = 400 }: ClusterAnalysisProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!data || data.length === 0 || !svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    // 마진 설정
    const margin = { top: 20, right: 20, bottom: 20, left: 20 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg.append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    // 스케일 설정 (더 큰 원으로)
    const maxCount = d3.max(data, d => d.petitions_count) || 1;
    const radiusScale = d3.scaleLinear()
      .domain([0, maxCount])
      .range([30, 80]);

    // 긴급도에 따른 색상 스케일
    const urgencyColorScale = d3.scaleLinear<string>()
      .domain([0, 1])
      .range(['#10b981', '#ef4444']);

    // 포스 시뮬레이션을 위한 노드 데이터 변환
    const nodes = data.map(d => ({
      ...d,
      id: d.cluster_id,
      r: radiusScale(d.petitions_count)
    }));

    // 포스 시뮬레이션 설정
    const simulation = d3.forceSimulation(nodes as any)
      .force("charge", d3.forceManyBody().strength(-500))
      .force("center", d3.forceCenter(innerWidth / 2, innerHeight / 2))
      .force("collision", d3.forceCollide().radius((d: any) => d.r + 10));

    // 클러스터 그룹 생성
    const clusters = g.selectAll(".cluster")
      .data(nodes)
      .enter().append("g")
      .attr("class", "cluster")
      .style("cursor", "pointer");

    // 메인 원
    clusters.append("circle")
      .attr("r", d => d.r)
      .attr("fill", d => urgencyColorScale(d.avg_urgency))
      .attr("fill-opacity", 0.7)
      .attr("stroke", "#fff")
      .attr("stroke-width", 2);

    // 클러스터 ID 표시 (더 큰 글씨)
    clusters.append("text")
      .text(d => d.cluster_id.replace('cluster_', 'C'))
      .attr("text-anchor", "middle")
      .attr("dy", "-0.8em")
      .style("font-size", "16px")
      .style("font-weight", "bold")
      .style("fill", "#fff")
      .style("pointer-events", "none");

    // 민원 수 표시 (더 큰 글씨)
    clusters.append("text")
      .text(d => `${d.petitions_count}건`)
      .attr("text-anchor", "middle")
      .attr("dy", "1.2em")
      .style("font-size", "14px")
      .style("font-weight", "bold")
      .style("fill", "#fff")
      .style("pointer-events", "none");

    // 중심 토픽 표시 (더 큰 글씨와 여유 공간)
    clusters.append("text")
      .text(d => d.center_topic.length > 15 ? d.center_topic.substring(0, 15) + '...' : d.center_topic)
      .attr("text-anchor", "middle")
      .attr("dy", d => d.r + 25)
      .style("font-size", "13px")
      .style("font-weight", "600")
      .style("fill", "#1f2937")
      .style("pointer-events", "none");

    // 키워드 표시 (더 큰 원들과 전체 키워드 표시)
    clusters.each(function(d) {
      const cluster = d3.select(this);
      const keywordPositions = d.main_keywords.slice(0, 5).map((keyword, i) => {
        const angle = (i / 5) * 2 * Math.PI;
        const distance = d.r + 30;
        return {
          keyword,
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance
        };
      });

      const keywordGroups = cluster.selectAll(".keyword")
        .data(keywordPositions)
        .enter().append("g")
        .attr("class", "keyword");

      keywordGroups.append("circle")
        .attr("cx", k => k.x)
        .attr("cy", k => k.y)
        .attr("r", 12)
        .attr("fill", "#6366f1")
        .attr("fill-opacity", 0.9)
        .attr("stroke", "#fff")
        .attr("stroke-width", 2);

      keywordGroups.append("text")
        .text(k => k.keyword.length > 4 ? k.keyword.substring(0, 4) : k.keyword)
        .attr("x", k => k.x)
        .attr("y", k => k.y)
        .attr("text-anchor", "middle")
        .attr("dy", "0.35em")
        .style("font-size", "9px")
        .style("font-weight", "bold")
        .style("fill", "#fff")
        .style("pointer-events", "none");
    });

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
    clusters
      .on("mouseover", function(event, d) {
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("fill-opacity", 1)
          .attr("stroke-width", 4);

        tooltip
          .style("visibility", "visible")
          .html(`
            <div style="margin-bottom: 8px;">
              <strong>${d.center_topic} 클러스터</strong>
            </div>
            <div style="margin-bottom: 4px;">민원 수: ${d.petitions_count}건</div>
            <div style="margin-bottom: 4px;">평균 긴급도: ${(d.avg_urgency * 100).toFixed(1)}%</div>
            <div style="margin-bottom: 4px;">관련 부서: ${d.departments.join(', ')}</div>
            <div style="margin-bottom: 8px;">주요 키워드: ${d.main_keywords.slice(0, 3).join(', ')}</div>
            <div style="padding: 8px; background: rgba(255,255,255,0.1); border-radius: 4px;">
              <div style="font-weight: bold; margin-bottom: 4px;">대표 민원:</div>
              <div style="font-size: 11px;">${d.representative_petition.title}</div>
            </div>
          `);
      })
      .on("mousemove", function(event) {
        tooltip
          .style("top", (event.pageY - 10) + "px")
          .style("left", (event.pageX + 10) + "px");
      })
      .on("mouseout", function() {
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("fill-opacity", 0.7)
          .attr("stroke-width", 2);

        tooltip.style("visibility", "hidden");
      });

    // 시뮬레이션 업데이트
    simulation.on("tick", () => {
      clusters.attr("transform", (d: any) => `translate(${d.x},${d.y})`);
    });

    // 범례
    const legend = g.append("g")
      .attr("class", "legend")
      .attr("transform", `translate(20, 20)`);

    // 긴급도 범례
    const urgencyGradient = svg.append("defs")
      .append("linearGradient")
      .attr("id", "urgency-gradient")
      .attr("x1", "0%")
      .attr("x2", "100%")
      .attr("y1", "0%")
      .attr("y2", "0%");

    urgencyGradient.selectAll("stop")
      .data([
        { offset: "0%", color: "#10b981" },
        { offset: "50%", color: "#f59e0b" },
        { offset: "100%", color: "#ef4444" }
      ])
      .enter().append("stop")
      .attr("offset", d => d.offset)
      .attr("stop-color", d => d.color);

    legend.append("rect")
      .attr("width", 100)
      .attr("height", 10)
      .style("fill", "url(#urgency-gradient)")
      .attr("stroke", "#ccc");

    legend.append("text")
      .attr("x", 0)
      .attr("y", -5)
      .style("font-size", "10px")
      .style("font-weight", "bold")
      .text("긴급도: 낮음");

    legend.append("text")
      .attr("x", 100)
      .attr("y", -5)
      .attr("text-anchor", "end")
      .style("font-size", "10px")
      .style("font-weight", "bold")
      .text("높음");

    return () => {
      d3.selectAll(".d3-tooltip").remove();
    };

  }, [data, width, height]);

  return (
    <div className="cluster-analysis-container">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        style={{ border: '1px solid #e5e7eb', borderRadius: '8px' }}
      />
    </div>
  );
}