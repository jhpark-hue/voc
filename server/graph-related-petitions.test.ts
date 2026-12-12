import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import {
  createGraphRelatedPetitionsRouter,
  graphPetitionFingerprint,
  type GraphPetitionIndex,
  type GraphPetitionRecord,
} from "./graph-related-petitions";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const petitions: GraphPetitionRecord[] = [
    {
      id: "1",
      title: "환불 요청",
      content: "환불 환불",
      department: "A",
      status: "처리중",
      createdAt: "2026-01-01",
      petitionNumber: "VOC-1",
    },
    {
      id: "2",
      title: "좌석 문의",
      content: "좌석",
      department: "A",
      status: "접수",
      createdAt: "2026-02-01",
    },
    {
      id: "3",
      title: "표본 밖 환불",
      content: "환불",
      department: "B",
      status: "완료",
    },
    {
      id: "4",
      title: "비공개 초안",
      content: "환불",
      department: "A",
      status: "임시저장",
    },
    {
      id: "5",
      title: "협의 부서만 A",
      content: "일반",
      department: "B",
      status: "처리중",
      collaborativeDepartments: ["A"],
    },
  ];
  const snapshotId = "debe9023-9e7a-4b47-9418-3369bf0ab87d";
  const responses = [{ petitionId: "3" }];
  const index: GraphPetitionIndex = {
    snapshotId,
    createdAt: Date.now(),
    sampledCount: 2,
    dataHash: graphPetitionFingerprint(
      petitions.filter((p) => p.status !== "임시저장"),
      responses.map((r) => r.petitionId),
    ),
    members: new Map([
      [
        "dept_A",
        { type: "department", label: "A", ids: new Set(["1", "2", "4"]) },
      ],
      ["kw_환불", { type: "keyword", label: "환불", ids: new Set(["1", "1"]) }],
    ]),
  };
  let reads = 0;
  const app = express();
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => !!req.headers["x-role"];
    (req as any).user = req.headers["x-role"]
      ? { role: req.headers["x-role"] }
      : undefined;
    next();
  });
  app.use(
    createGraphRelatedPetitionsRouter({
      getPetitions: async () => {
        reads++;
        return petitions;
      },
      getResponses: async () => responses,
      getIndex: () => index,
      ttl: 600000,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/knowledge-graph/petitions`;
  const request = async (
    query: Record<string, string> = {},
    role: string | null = "admin",
  ) => {
    const response = await fetch(
      `${base}?${new URLSearchParams({ nodeId: "dept_A", snapshotId, ...query })}`,
      { headers: role ? { "x-role": role } : {} },
    );
    return { status: response.status, body: await response.json() };
  };
  return { petitions, index, responses, request, reads: () => reads };
}

test("related case titles require authenticated administrators before reading storage", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request({}, null)).status, 401);
  assert.equal((await f.request({}, "department")).status, 403);
  assert.equal(f.reads(), 0);
});
test("department pagination excludes drafts and collaboration-only assignments and projects safe DTOs", async (t) => {
  const f = await fixture(t);
  const first = await f.request({ pageSize: "1" });
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 2);
  assert.equal(first.body.totalPages, 2);
  assert.deepEqual(
    first.body.items.map((p: any) => p.id),
    ["2"],
  );
  const second = await f.request({ pageSize: "1", page: "2" });
  assert.deepEqual(
    second.body.items.map((p: any) => p.id),
    ["1"],
  );
  assert.deepEqual(Object.keys(second.body.items[0]).sort(), [
    "createdAt",
    "department",
    "id",
    "petitionNumber",
    "status",
    "title",
  ]);
});
test("keyword cases use exact extraction membership, not unrestricted substring search", async (t) => {
  const f = await fixture(t);
  const result = await f.request({ nodeId: "kw_환불" });
  assert.equal(result.body.total, 1);
  assert.deepEqual(
    result.body.items.map((p: any) => p.id),
    ["1"],
  );
  assert.match(result.body.scope, /2건/);
  assert.match(result.body.scope, /민원 1건/);
});
test("invalid inputs and unknown nodes cannot bypass snapshot membership", async (t) => {
  const f = await fixture(t);
  for (const query of [
    { page: "0" },
    { pageSize: "51" },
    { page: "1.2" },
    { snapshotId: "bad" },
  ])
    assert.equal((await f.request(query)).status, 400);
  assert.equal((await f.request({ nodeId: "kw_임의검색어" })).status, 404);
  assert.equal(
    (await f.request({ snapshotId: "5e6b7613-497f-4c99-bbce-5cc70916cf12" }))
      .status,
    409,
  );
});
test("expiry and content edits with identical counts/timestamps require graph refresh", async (t) => {
  const f = await fixture(t);
  f.index.createdAt -= 600001;
  assert.equal((await f.request()).status, 409);
  f.index.createdAt = Date.now();
  f.petitions[0].content = "수정된 내용";
  assert.equal((await f.request()).status, 409);
});
test("fingerprint ignores response order/duplicates but tracks classification and collaboration edits", () => {
  const p = [
    {
      id: "a",
      title: "문의",
      content: "내용",
      department: "A",
      status: "접수",
    },
  ];
  assert.equal(
    graphPetitionFingerprint(p, ["1", "2"]),
    graphPetitionFingerprint(p, ["2", "1", "1"]),
  );
  assert.notEqual(
    graphPetitionFingerprint(p, []),
    graphPetitionFingerprint([{ ...p[0], department: "B" }], []),
  );
  assert.notEqual(
    graphPetitionFingerprint(p, []),
    graphPetitionFingerprint(
      [{ ...p[0], collaborativeDepartments: ["C"] }],
      [],
    ),
  );
});
