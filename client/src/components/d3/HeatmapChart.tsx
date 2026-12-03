import { useEffect, useRef } from 'react';
import * as d3 from 'd3';

interface HeatmapData {
  hour: number;
  day: string;
  value: number;
  urgency: 'low' | 'medium' | 'high';
}

interface HeatmapChartProps {
  data: HeatmapData[];
  width?: number;
  height?: number;
}

export default function HeatmapChart({ data, width = 600, height = 300 }: HeatmapChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!data || data.length === 0 || !svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    // 마진 설정
    const margin = { top: 60, right: 40, bottom: 60, left: 80 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg.append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    // 데이터 준비
    const days = ['월', '화', '수', '목', '금', '토', '일'];
    const hours = Array.from({length: 24}, (_, i) => i);

    // 스케일 설정
    const xScale = d3.scaleBand()
      .domain(hours.map(String))
      .range([0, innerWidth])
      .padding(0.1);

    const yScale = d3.scaleBand()
      .domain(days)
      .range([0, innerHeight])
      .padding(0.1);

    // 색상 스케일
    const maxValue = d3.max(data, d => d.value) || 1;
    const colorScale = d3.scaleSequential(d3.interpolateYlOrRd)
      .domain([0, maxValue]);

    // 긴급도별 색상
    const urgencyColorScale = d3.scaleOrdinal()
      .domain(['low', 'medium', 'high'])
      .range(['#10b981', '#f59e0b', '#ef4444']);

    // 히트맵 셀 생성
    const cells = g.selectAll(".heatmap-cell")
      .data(data)
      .enter().append("g")
      .attr("class", "heatmap-cell")
      .style("cursor", "pointer");

    // 메인 히트맵 셀
    cells.append("rect")
      .attr("x", d => xScale(d.hour.toString()) || 0)
      .attr("y", d => yScale(d.day) || 0)
      .attr("width", xScale.bandwidth())
      .attr("height", yScale.bandwidth())
      .attr("fill", d => colorScale(d.value))
      .attr("stroke", "#fff")
      .attr("stroke-width", 1)
      .attr("rx", 2);

    // 긴급도 표시 (작은 원)
    cells.append("circle")
      .attr("cx", d => (xScale(d.hour.toString()) || 0) + xScale.bandwidth() - 8)
      .attr("cy", d => (yScale(d.day) || 0) + 8)
      .attr("r", 4)
      .attr("fill", d => urgencyColorScale(d.urgency) as string)
      .attr("stroke", "#fff")
      .attr("stroke-width", 1);

    // 값 텍스트
    cells.append("text")
      .text(d => d.value)
      .attr("x", d => (xScale(d.hour.toString()) || 0) + xScale.bandwidth() / 2)
      .attr("y", d => (yScale(d.day) || 0) + yScale.bandwidth() / 2)
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .style("font-size", "10px")
      .style("font-weight", "bold")
      .style("fill", d => d.value > maxValue * 0.6 ? "#fff" : "#000")
      .style("pointer-events", "none");

    // X축 (시간)
    const xAxis = d3.axisBottom(xScale)
      .tickFormat(d => `${d}시`);

    g.append("g")
      .attr("class", "x-axis")
      .attr("transform", `translate(0, ${innerHeight})`)
      .call(xAxis)
      .selectAll("text")
      .style("font-size", "11px");

    // Y축 (요일)
    const yAxis = d3.axisLeft(yScale);

    g.append("g")
      .attr("class", "y-axis")
      .call(yAxis)
      .selectAll("text")
      .style("font-size", "11px");

    // 축 제목
    g.append("text")
      .attr("transform", "rotate(-90)")
      .attr("y", 0 - margin.left)
      .attr("x", 0 - (innerHeight / 2))
      .attr("dy", "1em")
      .style("text-anchor", "middle")
      .style("font-size", "12px")
      .style("font-weight", "bold")
      .text("요일");

    g.append("text")
      .attr("transform", `translate(${innerWidth / 2}, ${innerHeight + margin.bottom - 10})`)
      .style("text-anchor", "middle")
      .style("font-size", "12px")
      .style("font-weight", "bold")
      .text("시간");

    // 차트 제목
    g.append("text")
      .attr("x", innerWidth / 2)
      .attr("y", -30)
      .attr("text-anchor", "middle")
      .style("font-size", "14px")
      .style("font-weight", "bold")
      .text("시간대별 민원 접수 현황");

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
    cells
      .on("mouseover", function(event, d) {
        d3.select(this).select("rect")
          .transition().duration(200)
          .attr("stroke-width", 3);

        tooltip
          .style("visibility", "visible")
          .html(`
            <strong>${d.day}요일 ${d.hour}시</strong><br/>
            민원 수: ${d.value}건<br/>
            긴급도: ${d.urgency}<br/>
            평균 응답시간: ${Math.floor(Math.random() * 24 + 1)}시간
          `);
      })
      .on("mousemove", function(event) {
        tooltip
          .style("top", (event.pageY - 10) + "px")
          .style("left", (event.pageX + 10) + "px");
      })
      .on("mouseout", function() {
        d3.select(this).select("rect")
          .transition().duration(200)
          .attr("stroke-width", 1);

        tooltip.style("visibility", "hidden");
      });

    // 범례 그룹 (오른쪽 하단 배치)
    const legendGroup = g.append("g")
      .attr("class", "legend-group")
      .attr("transform", `translate(${innerWidth - 250}, ${innerHeight + 35})`);

    // 컬러 스케일 범례
    const legendWidth = 150;
    const legendHeight = 10;
    
    const legend = legendGroup.append("g")
      .attr("class", "color-legend")
      .attr("transform", `translate(0, 0)`);

    const legendScale = d3.scaleLinear()
      .domain([0, maxValue])
      .range([0, legendWidth]);

    const legendAxis = d3.axisBottom(legendScale)
      .ticks(3)
      .tickFormat(d => `${d}`);

    // 그라디언트 정의
    const gradient = svg.append("defs")
      .append("linearGradient")
      .attr("id", "color-gradient")
      .attr("x1", "0%")
      .attr("x2", "100%")
      .attr("y1", "0%")
      .attr("y2", "0%");

    gradient.selectAll("stop")
      .data(d3.range(0, 1.1, 0.1))
      .enter().append("stop")
      .attr("offset", d => `${d * 100}%`)
      .attr("stop-color", d => colorScale(d * maxValue));

    legend.append("text")
      .attr("x", 0)
      .attr("y", -5)
      .attr("text-anchor", "start")
      .style("font-size", "10px")
      .style("font-weight", "600")
      .text("민원 수");

    legend.append("rect")
      .attr("width", legendWidth)
      .attr("height", legendHeight)
      .style("fill", "url(#color-gradient)")
      .attr("stroke", "#ccc")
      .attr("rx", 2);

    legend.append("g")
      .attr("transform", `translate(0, ${legendHeight})`)
      .call(legendAxis)
      .selectAll("text")
      .style("font-size", "9px");

    // 긴급도 범례 (컬러 스케일 아래)
    const urgencyLegend = legendGroup.append("g")
      .attr("class", "urgency-legend")
      .attr("transform", `translate(0, 35)`);

    urgencyLegend.append("text")
      .attr("x", 0)
      .attr("y", -5)
      .attr("text-anchor", "start")
      .style("font-size", "10px")
      .style("font-weight", "600")
      .text("긴급도");

    const urgencyData = [
      { level: 'low', label: '낮음', color: '#10b981' },
      { level: 'medium', label: '보통', color: '#f59e0b' },
      { level: 'high', label: '높음', color: '#ef4444' }
    ];

    const urgencyItems = urgencyLegend.selectAll(".urgency-item")
      .data(urgencyData)
      .enter().append("g")
      .attr("class", "urgency-item")
      .attr("transform", (d, i) => `translate(${i * 50}, 5)`);

    urgencyItems.append("circle")
      .attr("r", 4)
      .attr("fill", d => d.color)
      .attr("stroke", "#fff")
      .attr("stroke-width", 1)
      .attr("cx", 0)
      .attr("cy", 0);

    urgencyItems.append("text")
      .text(d => d.label)
      .attr("x", 8)
      .attr("y", 0)
      .attr("dy", "0.35em")
      .style("font-size", "9px")
      .style("fill", "#374151");

    return () => {
      d3.selectAll(".d3-tooltip").remove();
    };

  }, [data, width, height]);

  return (
    <div className="heatmap-chart-container">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        style={{ border: '1px solid #e5e7eb', borderRadius: '8px' }}
      />
    </div>
  );
}