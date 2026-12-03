import { useEffect, useRef } from "react";
import * as d3 from "d3";
import cloud from "d3-cloud";
import type { WordCloudItem } from "@shared/schema";

interface WordCloudProps {
  data: WordCloudItem[];
  width?: number;
  height?: number;
}

interface CloudWord extends cloud.Word {
  term: string;
  score: number;
  frequency: number;
}

export function WordCloud({ data, width = 800, height = 600 }: WordCloudProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!svgRef.current || !data || data.length === 0) return;

    // SVG 초기화
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    // 스케일 설정: score (0-1) → 폰트 크기 (12-80px)
    const fontSize = d3.scaleSqrt()
      .domain([0, 1])
      .range([12, 80]);

    // 색상 팔레트 (KRDS 기반)
    const colorScale = d3.scaleOrdinal()
      .domain(data.map((_, i) => i.toString()))
      .range([
        "#1e3a8a", // 진한 파랑
        "#2563eb", // 파랑
        "#3b82f6", // 밝은 파랑
        "#60a5fa", // 하늘색
        "#6366f1", // 인디고
        "#8b5cf6", // 보라
        "#a855f7", // 밝은 보라
        "#ec4899", // 핑크
        "#f43f5e", // 빨강
        "#f97316", // 주황
        "#f59e0b", // 황금
        "#84cc16", // 라임
        "#22c55e", // 녹색
        "#14b8a6", // 청록
      ]);

    // XSS 방지: HTML 이스케이프
    const escapeHtml = (text: string) => {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    };

    // d3-cloud 레이아웃 설정
    const layout = cloud<CloudWord>()
      .size([width, height])
      .words(data.map((d, i) => ({
        text: d.term,
        term: d.term,
        score: d.score,
        frequency: d.frequency,
        size: fontSize(d.score),
        // 모든 텍스트 수평 정렬 (회전 없음)
        rotate: 0,
      })))
      .padding(5)
      .rotate(() => 0)
      .fontSize((d: CloudWord) => d.size || 20)
      .on("end", draw);

    layout.start();

    function draw(words: CloudWord[]) {
      const g = svg.append("g")
        .attr("transform", `translate(${width / 2},${height / 2})`);

      // 툴팁 생성
      const tooltip = d3.select("body")
        .selectAll(".wordcloud-tooltip")
        .data([null])
        .join("div")
        .attr("class", "wordcloud-tooltip")
        .style("position", "absolute")
        .style("visibility", "hidden")
        .style("background", "rgba(0, 0, 0, 0.85)")
        .style("color", "white")
        .style("padding", "12px 16px")
        .style("border-radius", "8px")
        .style("font-size", "13px")
        .style("pointer-events", "none")
        .style("z-index", "10000")
        .style("box-shadow", "0 4px 6px rgba(0, 0, 0, 0.1)")
        .style("max-width", "300px")
        .style("line-height", "1.5");

      // 텍스트 렌더링
      const text = g.selectAll("text")
        .data(words)
        .enter().append("text")
        .style("font-size", (d: CloudWord) => `${d.size}px`)
        .style("font-family", "'Pretendard Variable', 'Pretendard', sans-serif")
        .style("font-weight", (d: CloudWord) => d.size && d.size > 40 ? "bold" : "normal")
        .style("fill", (_: CloudWord, i: number) => colorScale(i.toString()) as string)
        .style("cursor", "default")
        .style("transition", "opacity 0.2s ease")
        .style("opacity", "0.9")
        .attr("text-anchor", "middle")
        .attr("data-testid", (d: CloudWord) => `wordcloud-term-${d.term}`)
        .attr("transform", (d: CloudWord) => `translate(${d.x || 0},${d.y || 0})rotate(${d.rotate || 0})`)
        .text((d: CloudWord) => d.text || "");

      // 인터랙션
      text
        .on("mouseover", function(event, d: CloudWord) {
          // 텍스트 강조
          d3.select(this)
            .style("opacity", "1");

          // 툴팁 표시
          const safeTerm = escapeHtml(d.term);
          const scorePercent = (d.score * 100).toFixed(1);
          
          tooltip
            .style("visibility", "visible")
            .html(`
              <div style="font-weight: bold; margin-bottom: 8px; font-size: 14px;">${safeTerm}</div>
              <div style="margin-bottom: 4px;">
                <span style="color: #93c5fd;">빈도:</span> ${d.frequency}회
              </div>
              <div>
                <span style="color: #93c5fd;">중요도:</span> ${scorePercent}%
              </div>
            `);
        })
        .on("mousemove", function(event) {
          tooltip
            .style("top", `${event.pageY - 10}px`)
            .style("left", `${event.pageX + 10}px`);
        })
        .on("mouseout", function() {
          d3.select(this)
            .style("opacity", "0.9");

          tooltip.style("visibility", "hidden");
        })
        .on("click", function(event) {
          // 클릭 이벤트 막기
          event.stopPropagation();
          event.preventDefault();
        });
    }

    // Cleanup
    return () => {
      d3.select("body").selectAll(".wordcloud-tooltip").remove();
    };
  }, [data, width, height]);

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <div className="text-center">
          <p className="text-lg font-medium">데이터가 없습니다</p>
          <p className="text-sm mt-2">민원이 접수되면 워드 클라우드가 표시됩니다</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center w-full h-full">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        style={{ maxWidth: "100%", height: "auto" }}
        data-testid="wordcloud-svg"
      />
    </div>
  );
}
