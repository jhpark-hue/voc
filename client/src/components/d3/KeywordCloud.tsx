import { useEffect, useRef } from 'react';
import * as d3 from 'd3';

interface TextMiningData extends d3.SimulationNodeDatum {
  term: string;
  type: 'topic' | 'keyword' | 'entity' | 'cooccurrence';
  frequency: number;
  department: string;
  trend: 'rising' | 'falling' | 'stable';
  sentiment_score: number;
  related_terms?: string[];
  context_summary?: string;
}

interface KeywordCloudProps {
  data: TextMiningData[];
  width?: number;
  height?: number;
}

export default function KeywordCloud({ data, width = 600, height = 400 }: KeywordCloudProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!data || data.length === 0 || !svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove(); // Clear previous content

    // 마진 설정
    const margin = { top: 20, right: 20, bottom: 20, left: 20 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    // 컨테이너 그룹 생성
    const g = svg.append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    // 스케일 설정 (더 큰 키워드)
    const maxFrequency = d3.max(data, d => d.frequency) || 1;
    const sizeScale = d3.scaleLinear()
      .domain([1, maxFrequency])
      .range([18, 50]);

    // 색상 스케일 (부서별)
    const departments = Array.from(new Set(data.map(d => d.department)));
    const colorScale = d3.scaleOrdinal(d3.schemeCategory10)
      .domain(departments);

    // 트렌드 아이콘 위치 계산
    const trendIconScale = d3.scaleOrdinal<string>()
      .domain(['rising', 'stable', 'falling'])
      .range(['↗', '→', '↘']);

    // 키워드 시뮬레이션 설정 (더 넓게 분산)
    const simulation = d3.forceSimulation(data)
      .force("charge", d3.forceManyBody().strength(-100))
      .force("center", d3.forceCenter(innerWidth / 2, innerHeight / 2))
      .force("collision", d3.forceCollide().radius((d: any) => sizeScale(d.frequency) + 10));

    // 노드 그룹 생성
    const nodes = g.selectAll(".keyword-node")
      .data(data)
      .enter().append("g")
      .attr("class", "keyword-node")
      .style("cursor", "pointer");

    // 키워드 배경 원
    nodes.append("circle")
      .attr("r", d => sizeScale(d.frequency))
      .attr("fill", d => colorScale(d.department))
      .attr("fill-opacity", 0.7)
      .attr("stroke", "#fff")
      .attr("stroke-width", 2);

    // 용어 텍스트 (더 큰 폰트)
    nodes.append("text")
      .text(d => d.term)
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .style("font-size", d => `${Math.max(12, sizeScale(d.frequency) / 2.2)}px`)
      .style("font-weight", "bold")
      .style("fill", "#fff")
      .style("pointer-events", "none");

    // 트렌드 아이콘 (더 큰 아이콘)
    nodes.append("text")
      .text(d => trendIconScale(d.trend))
      .attr("text-anchor", "middle")
      .attr("dy", d => -sizeScale(d.frequency) - 8)
      .style("font-size", "16px")
      .style("fill", d => {
        switch (d.trend) {
          case 'rising': return '#10b981';
          case 'falling': return '#ef4444';
          default: return '#6b7280';
        }
      })
      .style("pointer-events", "none");

    // 툴팁 생성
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
    nodes
      .on("mouseover", function(event, d) {
        d3.select(this).select("circle")
          .transition().duration(200)
          .attr("fill-opacity", 1);

        // XSS 방지: HTML 이스케이프 함수
        const escapeHtml = (text: string) => {
          const div = document.createElement('div');
          div.textContent = text;
          return div.innerHTML;
        };
        
        const typeLabel = {
          topic: '토픽',
          keyword: '키워드',
          entity: '개체명',
          cooccurrence: '연관어'
        }[d.type] || d.type;
        
        const safeTerm = escapeHtml(d.term);
        const safeType = escapeHtml(typeLabel);
        const safeDept = escapeHtml(d.department);
        const safeTrend = escapeHtml(d.trend);
        const relatedTermsHtml = d.related_terms && d.related_terms.length > 0
          ? `<br/>연관어: ${d.related_terms.slice(0, 3).map(t => escapeHtml(t)).join(', ')}`
          : '';
        
        const contextHtml = d.context_summary
          ? `<br/>컨텍스트: ${escapeHtml(d.context_summary.substring(0, 50))}...`
          : '';
        
        tooltip
          .style("visibility", "visible")
          .html(`
            <strong>${safeTerm}</strong><br/>
            유형: ${safeType}<br/>
            빈도: ${d.frequency}회<br/>
            부서: ${safeDept}<br/>
            트렌드: ${safeTrend}<br/>
            신뢰도: ${(d.sentiment_score * 100).toFixed(1)}%${relatedTermsHtml}${contextHtml}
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
          .attr("fill-opacity", 0.7);

        tooltip.style("visibility", "hidden");
      });

    // 시뮬레이션 업데이트
    simulation.on("tick", () => {
      nodes.attr("transform", (d: any) => `translate(${d.x || 0},${d.y || 0})`);
    });

    // 범례 추가
    const legend = g.append("g")
      .attr("class", "legend")
      .attr("transform", `translate(${innerWidth - 120}, 20)`);

    const legendItems = legend.selectAll(".legend-item")
      .data(departments)
      .enter().append("g")
      .attr("class", "legend-item")
      .attr("transform", (d, i) => `translate(0, ${i * 20})`);

    legendItems.append("circle")
      .attr("r", 6)
      .attr("fill", d => colorScale(d))
      .attr("cx", 0)
      .attr("cy", 0);

    legendItems.append("text")
      .text(d => d)
      .attr("x", 15)
      .attr("y", 0)
      .attr("dy", "0.35em")
      .style("font-size", "11px")
      .style("fill", "#374151");

    // 컴포넌트 언마운트 시 툴팁 제거
    return () => {
      d3.selectAll(".d3-tooltip").remove();
    };

  }, [data, width, height]);

  return (
    <div className="keyword-cloud-container">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        style={{ border: '1px solid #e5e7eb', borderRadius: '8px' }}
      />
    </div>
  );
}