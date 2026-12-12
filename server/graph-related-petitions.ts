import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";

export interface GraphPetitionRecord {
  id: string;
  title: string;
  content: string;
  department: string;
  status: string;
  petitionNumber?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  collaborativeDepartments?: string[] | null;
}
export interface GraphPetitionIndex {
  snapshotId: string;
  dataHash: string;
  createdAt: number;
  sampledCount: number;
  members: Map<
    string,
    { label: string; type: "department" | "keyword"; ids: Set<string> }
  >;
}

/** Relevant content edits must invalidate the graph even if count/timestamps tie. */
export function graphPetitionFingerprint(
  petitions: GraphPetitionRecord[],
  respondedIds: string[],
) {
  const hash = createHash("sha256");
  for (const p of petitions)
    hash.update(
      JSON.stringify([
        p.id,
        p.title,
        p.content,
        p.department,
        p.status,
        p.collaborativeDepartments,
        p.createdAt,
        p.updatedAt,
      ]),
    );
  hash.update(JSON.stringify([...new Set(respondedIds)].sort()));
  return hash.digest("hex");
}

const querySchema = z.object({
  nodeId: z.string().min(1).max(500),
  snapshotId: z.string().uuid(),
  page: z
    .string()
    .regex(/^[1-9]\d{0,6}$/)
    .default("1")
    .transform(Number),
  pageSize: z
    .string()
    .regex(/^(?:[1-9]|[1-4]\d|50)$/)
    .default("10")
    .transform(Number),
});

export function createGraphRelatedPetitionsRouter(deps: {
  getPetitions: () => Promise<GraphPetitionRecord[]>;
  getResponses: () => Promise<{ petitionId: string }[]>;
  getIndex: () => GraphPetitionIndex | null;
  ttl: number;
}) {
  const router = Router();
  router.get("/knowledge-graph/petitions", async (req, res) => {
    // This endpoint returns actual case titles; never expose it with public aggregates.
    if (!req.isAuthenticated?.() || !req.user)
      return res.status(401).json({ message: "로그인이 필요합니다." });
    if ((req.user as { role?: string }).role !== "admin")
      return res
        .status(403)
        .json({ message: "관리자만 연관 민원을 조회할 수 있습니다." });
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success)
      return res
        .status(400)
        .json({ message: "항목·분석 식별값과 페이지 번호를 확인하세요." });
    const { nodeId, snapshotId, page, pageSize } = parsed.data;
    const index = deps.getIndex();
    if (
      !index ||
      index.snapshotId !== snapshotId ||
      Date.now() - index.createdAt > deps.ttl
    ) {
      return res
        .status(409)
        .json({
          message:
            "분석 결과가 만료되거나 갱신되었습니다. 연관 데이터를 새로고침해 주세요.",
        });
    }
    const membership = index.members.get(nodeId);
    if (!membership)
      return res
        .status(404)
        .json({ message: "현재 분석에 포함된 부서 또는 키워드가 아닙니다." });
    try {
      const [all, responses] = await Promise.all([
        deps.getPetitions(),
        deps.getResponses(),
      ]);
      const received = all.filter((p) => p.status !== "임시저장");
      if (
        graphPetitionFingerprint(
          received,
          responses.map((r) => r.petitionId),
        ) !== index.dataHash
      ) {
        return res
          .status(409)
          .json({
            message:
              "민원 데이터가 변경되었습니다. 연관 데이터를 새로고침해 주세요.",
          });
      }
      const related = received
        .filter((p) => membership.ids.has(p.id))
        .sort(
          (a, b) =>
            (new Date(b.createdAt || 0).getTime() || 0) -
              (new Date(a.createdAt || 0).getTime() || 0) ||
            a.id.localeCompare(b.id),
        );
      const total = related.length;
      const items = related
        .slice((page - 1) * pageSize, page * pageSize)
        .map((p) => ({
          id: p.id,
          petitionNumber: p.petitionNumber || "",
          title: p.title,
          department: p.department || "일반",
          status: p.status,
          createdAt: p.createdAt || null,
        }));
      return res.json({
        success: true,
        nodeId,
        snapshotId,
        label: membership.label,
        type: membership.type,
        items,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        scope:
          membership.type === "keyword"
            ? `키워드 분석에 사용한 ${index.sampledCount.toLocaleString("ko-KR")}건 중 해당 표현이 추출된 민원입니다. 반복 언급은 민원 1건으로 셉니다.`
            : "선택 부서가 주관 부서인 민원입니다. 임시저장은 제외하며 협의 부서만 일치하는 민원은 포함하지 않습니다.",
      });
    } catch (error) {
      console.error("[graph-related-petitions] Lookup failed:", error);
      return res
        .status(500)
        .json({ message: "관련 민원 목록을 불러오지 못했습니다." });
    }
  });
  return router;
}
