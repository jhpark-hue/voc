import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import type { KnowledgeNode } from "./KnowledgeGraph";

interface RelatedResult {
  items: {
    id: string;
    petitionNumber: string;
    title: string;
    department: string;
    status: string;
    createdAt: string | null;
  }[];
  total: number;
  page: number;
  totalPages: number;
  scope: string;
}
class RelatedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export default function GraphRelatedPetitions({
  node,
  snapshotId,
  onRefreshGraph,
}: {
  node: KnowledgeNode;
  snapshotId?: string;
  onRefreshGraph?: () => void;
}) {
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch, isFetching } = useQuery<
    RelatedResult,
    RelatedError
  >({
    queryKey: ["/api/knowledge-graph/petitions", snapshotId, node.id, page],
    enabled: !!snapshotId,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        nodeId: node.id,
        snapshotId: snapshotId!,
        page: String(page),
        pageSize: "10",
      });
      const response = await fetch(`/api/knowledge-graph/petitions?${params}`, {
        credentials: "include",
        signal,
      });
      const body = await response.json();
      if (!response.ok)
        throw new RelatedError(
          body.message || "목록을 불러오지 못했습니다.",
          response.status,
        );
      return body;
    },
    retry: (attempt, e) => e.status >= 500 && attempt < 1,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const refreshRequired =
    !snapshotId || error?.status === 409 || error?.status === 404;
  return (
    <section
      className="kg-related"
      aria-label="선택 항목의 관련 민원 목록"
      aria-busy={isFetching}
    >
      <header className="kg-related-header">
        <div>
          <h3>
            관련 민원{" "}
            {data && <span>{data.total.toLocaleString("ko-KR")}건</span>}
          </h3>
          <p>
            <strong>{node.label}</strong> ·{" "}
            {node.type === "department"
              ? "주관 부서 기준"
              : "그래프 키워드 분석 대상 기준"}
          </p>
        </div>
        <span className="kg-related-newtab">
          <ExternalLink size={13} aria-hidden="true" /> 제목을 선택하면 새
          탭에서 상세를 엽니다
        </span>
      </header>
      {data && <p className="kg-related-scope">{data.scope}</p>}
      {isLoading && (
        <p className="kg-related-state" role="status">
          관련 민원 목록을 불러오는 중입니다…
        </p>
      )}
      {(error || !snapshotId) && (
        <div className="kg-related-state" role="alert">
          <p>
            {error?.message ||
              "분석 식별 정보가 없습니다. 연관 데이터를 새로고침해 주세요."}
          </p>
          <button
            type="button"
            onClick={() => (refreshRequired ? onRefreshGraph?.() : refetch())}
          >
            {refreshRequired ? "연관 분석 새로고침" : "목록 다시 불러오기"}
          </button>
        </div>
      )}
      {data && !error && (
        <>
          {data.items.length ? (
            <ul className="kg-petition-list">
              {data.items.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/petition/${encodeURIComponent(p.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="kg-petition-link"
                    aria-label={`${p.title || "제목 없는 민원"} 상세 보기 (새 탭)`}
                  >
                    <div>
                      <span className="kg-petition-number">
                        {p.petitionNumber || "민원번호 없음"}
                      </span>
                      <strong>{p.title || "제목 없는 민원"}</strong>
                      <span className="kg-petition-meta">
                        {p.department} ·{" "}
                        {p.createdAt && Number.isFinite(Date.parse(p.createdAt))
                          ? new Date(p.createdAt).toLocaleDateString("ko-KR")
                          : "접수일 미상"}
                      </span>
                    </div>
                    <span className="kg-petition-status">{p.status}</span>
                    <ExternalLink size={15} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="kg-related-state">
              현재 분석 범위에서 관련 민원이 없습니다.
            </p>
          )}
          <nav className="kg-related-pagination" aria-label="관련 민원 페이지">
            <button
              aria-label="관련 민원 이전 페이지"
              disabled={data.page <= 1 || isFetching}
              onClick={() => setPage(data.page - 1)}
            >
              <ChevronLeft size={16} /> 이전
            </button>
            <span aria-live="polite">
              {data.page} / {data.totalPages} 페이지
            </span>
            <button
              aria-label="관련 민원 다음 페이지"
              disabled={data.page >= data.totalPages || isFetching}
              onClick={() => setPage(data.page + 1)}
            >
              다음 <ChevronRight size={16} />
            </button>
          </nav>
        </>
      )}
    </section>
  );
}
