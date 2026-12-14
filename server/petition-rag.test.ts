import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import express from "express";
import { registerPetitionResponseRoutes } from "./petition-response-routes";
import { splitRagChunks } from "./rag-chunks";

let api: any;
let state: any;
test.before(async () => {
  const directory = await mkdtemp(path.join(process.cwd(), "node_modules/.petition-rag-test-"));
  try {
    const outfile = path.join(directory, "isolated.mjs");
    await build({
      stdin: { contents: `
        export { generatePetitionResponse } from './server/gemini';
        export { MilvusVectorStore, milvusVectorStore, getSimilarPetitionContext, normalizeToCanonicalDepartment } from './server/milvus-vector-store';
        export * from './server/response-cache';
        export * from './server/hybrid-search';
        export { handleDeleteRagData, handleRagDataUpload } from './server/rag-api';
        export { state } from 'review:fixture';
        export { RemoteLLMUnavailableError } from './server/remote-llm';
      `, resolveDir: process.cwd(), loader: "ts" },
      outfile, bundle: true, platform: "node", format: "esm", packages: "external",
      plugins: [{ name: "isolate-services", setup(builder) {
        builder.onResolve({ filter: /^review:fixture$/ }, () => ({ path: "fixture", namespace: "review" }));
        builder.onResolve({ filter: /^\.\/(?:server\/)?(local-llm|local-llm-fallback|storage|remote-llm|pdf-utils)$/ }, args => ({
          path: args.path.split('/').at(-1)!, namespace: "review",
        }));
        builder.onLoad({ filter: /.*/, namespace: "review" }, args => {
          if (args.path === "fixture") return { contents: `export const state = {};` };
          const prefix = `import { state } from 'review:fixture';\n`;
          const modules: Record<string, string> = {
            "local-llm": `export const localLLM = {
              initialize: async () => {},
              getLoadedModelName: () => "synthetic-model",
              generateText: async (prompt, tokens, options) => { state.prompts.push({prompt,tokens,options}); if(state.primaryError) throw state.primaryError; return state.answer; },
              generateEmbedding: async () => state.embedding,
              analyzeSentiment: async () => { if(state.analysisError) throw state.analysisError; return {sentiment:'중립',confidence:0.83}; },
              assessUrgency: async () => '보통',
            };`,
            "local-llm-fallback": `export const fallbackLLM = { generateText: async () => { state.fallbackCalls++; if(state.fallbackError) throw state.fallbackError; return state.fallbackAnswer; } };`,
            "storage": `export const storage = new Proxy({}, { get(_target,key) {
              if(key === 'getAllLanguageModels') return async () => state.models;
              if(key === 'getAllResponseTemplates') return async () => state.templates;
              if(key === 'getRagData') return async () => state.ragRecord;
              if(key === 'createRagData') return async input => { state.ragCreates.push(input); return { ...input, id:'new-rag' }; };
              if(key === 'deleteRagData') return async () => { state.metadataDeletes++; return true; };
              throw new Error('Unexpected business storage access: '+String(key));
            }});`,
            "remote-llm": `export class RemoteLLMUnavailableError extends Error {}
              export function isReplitLLMConfigured() { return state.remoteConfigured; }`,
            "pdf-utils": `export const validatePdfFile = () => ({valid:true});
              export const extractTextFromPdf = async () => state.extractedText;`,
          };
          if (!modules[args.path]) throw new Error(`Unexpected stub ${args.path}`);
          return { contents: prefix + modules[args.path], loader: "js" };
        });
      }}],
    });
    api = await import(pathToFileURL(outfile).href);
    state = api.state;
  } finally { await rm(directory, { recursive: true, force: true }); }
});

const caseRecord = (id: string, content = "환불 신청 절차를 알려주세요") => ({
  id, petitionNumber: `TEST-${id}`, title: "합성 환불 사례", content, department: "영업기획처", category: "환불",
  response: "환불 신청은 신청 내역에서 환불 요청을 등록하고 접수 결과를 확인해야 합니다.", similarity: 0.91,
});
test.beforeEach(t => {
  Object.assign(state, { models: [], templates: [], prompts: [], primaryError: null, fallbackError: null,
    analysisError: null, embedding: [1,0,0], remoteConfigured: false, fallbackCalls: 0, metadataDeletes: 0, ragRecord: { id: "rag-1" },
    ragCreates: [], extractedText: { chunks: [{text:'SYNTHETIC_DOCUMENT_TEXT',chunkIndex:0,startPage:1,endPage:1}], totalPages:1, metadata:{} },
    answer: '{"selected":["E1"]}',
    fallbackAnswer: "합성 폴백 답변입니다. 고객님의 문의 사항을 확인했으며 담당 부서를 통한 확인 절차를 안내드립니다." });
  api.responseCache.clear();
  const vector = api.milvusVectorStore;
  t.mock.method(vector, "initialize", async () => {});
  t.mock.method(vector, "searchSimilarByDepartment", async () => [caseRecord("case-1")]);
  t.mock.method(vector, "searchSimilar", async () => [caseRecord("case-1")]);
  // Keep the real document-search method available to its contract tests.
  vector.documentStore = { search: async () => [], upsert: async () => { throw new Error("synthetic disk outage"); }, remove: async () => { throw new Error("synthetic disk outage"); } };
  vector.isInitialized = true; vector.isFallbackMode = false;
  vector.client = { search: async () => ({ results: [] }) };
});

test("answer generation selects immutable policy evidence and never uses arbitrary model prose", async () => {
  state.templates = [
    { department: "영업기획처", category: "환불", inquiryContent: "환불 접수", responseContent: "MATCHED_TEMPLATE 환불 신청은 관련 신청 내역을 확인해야 합니다." },
    { department: "인재경영처", category: "환불", inquiryContent: "타 부서", responseContent: "WRONG_DEPARTMENT_TEMPLATE" },
  ];
  const result = await api.generatePetitionResponse("환불 신청 절차 문의", "영업기획처", "환불", "empathetic", "long");
  assert.match(result.response, /환불 신청/);assert.doesNotMatch(result.response,/selected/);
  assert.equal(result.analysis.confidence, 83);
  assert.equal(result.explanationData.similarCases[0].petitionNumber, "TEST-case-1");
  assert.match(state.prompts[0].prompt, /MATCHED_TEMPLATE/);
  assert.doesNotMatch(state.prompts[0].prompt, /WRONG_DEPARTMENT_TEMPLATE/);
  assert.match(state.prompts[0].prompt, /근거 ID만 선택/);
  assert.equal(state.prompts[0].tokens, 96);
  assert.equal(state.prompts[0].options.temperature,0);assert.equal(state.prompts[0].options.context,8192);assert.equal(state.prompts[0].options.cpuOnly,true);
  assert.equal(state.prompts[0].options.format.type,'object');assert.equal(state.prompts[0].options.format.additionalProperties,false);
  assert.equal(result.explanationData.answerPolicy.reviewRequired,true);
  assert.equal(result.explanationData.answerPolicy.abstained,false);
});
test('external agency departments are preserved rather than reassigned to rail departments',()=>{
 assert.equal(api.normalizeToCanonicalDepartment('건설안전관리실'),'건설안전관리실');
 assert.equal(api.normalizeToCanonicalDepartment('상하수도과'),'상하수도과');
 assert.equal(api.normalizeToCanonicalDepartment('수서역'),'수서관리역');
 assert.equal(api.normalizeToCanonicalDepartment('  '),'미지정');
});

test("registered RAG document text and source reach the response prompt", async t => {
  t.mock.method(api.milvusVectorStore, "searchRagChunks", async () => [{ id: "chunk-1", ragDataId: "rag-1",
    department: "영업기획처", category: "환불", fileName: "synthetic-policy.txt", startPage: 2, endPage: 3,
    text: "RAG_GROUNDING_MARKER: 환불 접수 신청 시 신청 내역을 확인해야 합니다.", similarity: 0.9 }]);
  const result = await api.generatePetitionResponse("환불 접수 문의", "영업기획처", "환불");
  assert.match(state.prompts[0].prompt, /RAG_GROUNDING_MARKER/);
  assert.match(state.prompts[0].prompt, /synthetic-policy.txt/);
  assert.equal(result.explanationData.referencedDocuments[0].id, "chunk-1");
  assert.equal(result.explanationData.referencedDocuments[0].startPage, 2);
});

test("empty retrieval returns no fake evidence text", async t => {
  t.mock.method(api.milvusVectorStore, "searchSimilarByDepartment", async () => []);
  t.mock.method(api.milvusVectorStore, "searchRagChunks", async () => []);
  assert.equal(await api.getSimilarPetitionContext("합성 검색어", "영업기획처"), "");
  state.answer = '근거 없이 만든 1주일 처리 기한과 전화번호 010-1234-5678';
  const result = await api.generatePetitionResponse("합성 검색어", "영업기획처", "일반");
  assert.equal(state.prompts.length, 0);
  assert.equal(state.fallbackCalls, 0);
  assert.match(result.response, /추가 확인/);
  assert.doesNotMatch(result.response, /1주일|010-1234|\[/);
  assert.equal(result.analysis.confidence, 0);
  assert.equal(result.analysis.processingTime, '담당 부서 확인 필요');
  assert.equal(result.explanationData.answerPolicy.abstained,true);
  assert.deepEqual(result.explanationData.similarCases, []);
  assert.equal(result.explanationData.departmentReasoning.confidence, 0);
});

test("RAG document filtering does not substitute unrelated department or category", async () => {
  api.milvusVectorStore.client.search = async () => ({ results: [{ id: "wrong", department: "인재경영처", category: "채용", text: "UNRELATED", score: 0.99 }] });
  const results = await api.milvusVectorStore.searchRagChunks("환불", { department: "영업기획처", category: "환불" });
  assert.deepEqual(results, []);
});

test("RAG document search sends the vector and cosine parameters accepted by the production SDK", async () => {
  let request: any;
  api.milvusVectorStore.client.search = async (params: any) => { request = params; return { results: [] }; };
  await api.milvusVectorStore.searchRagChunks("환불", { topK: 3 });
  assert.deepEqual(request.vectors, [[1, 0, 0]]);
  assert.equal(request.search_params.anns_field, "vector");
  assert.equal(request.search_params.metric_type, "COSINE");
});

test("cache separates long petitions with identical prefixes, punctuation, and categories", async () => {
  const prefix = "같은 민원 내용 ".repeat(35);
  assert.notEqual(api.buildCacheKey(prefix + "취소 요청", "영업기획처", "formal", "medium"),
    api.buildCacheKey(prefix + "유지 요청", "영업기획처", "formal", "medium"));
  assert.notEqual(api.buildCacheKey("금액 1.5", "영업기획처", "formal", "medium"),
    api.buildCacheKey("금액 15", "영업기획처", "formal", "medium"));
  await api.generatePetitionResponse("같은 환불 신청 내용", "영업기획처", "환불");
  await api.generatePetitionResponse("같은 환불 신청 내용", "영업기획처", "할인");
  assert.equal(state.prompts.length, 2);
});

test("cache hit preserves the generated analysis and grounding explanation", async () => {
  const first = await api.generatePetitionResponse("환불 신청 캐시 검사 문의", "영업기획처", "환불");
  const second = await api.generatePetitionResponse("환불 신청 캐시 검사 문의", "영업기획처", "환불");
  assert.equal(state.prompts.length, 1);
  assert.deepEqual(second.analysis, first.analysis);
  assert.deepEqual(second.explanationData, first.explanationData);
});

test("managed and explicitly configured remote models bypass local answer cache", async () => {
  state.remoteConfigured = true;
  await api.generatePetitionResponse("환불 신청 원격 문의", "영업기획처", "환불");
  await api.generatePetitionResponse("환불 신청 원격 문의", "영업기획처", "환불");
  assert.equal(state.prompts.length, 2);
});

test("local model failure abstains without falling back to uncontrolled prose", async () => {
  state.primaryError = new Error("synthetic local outage"); state.fallbackAnswer = "   ";
  const result = await api.generatePetitionResponse("환불 문의", "영업기획처", "환불");
  assert.ok(result.response.trim().length > 50);
  assert.equal(state.fallbackCalls,0);assert.equal(result.explanationData.answerPolicy.abstained,true);
  assert.equal(result.analysis.confidence,0);assert.equal(result.analysis.processingTime,'담당 부서 확인 필요');
});

test("remote outage remains an explicit failure rather than a fabricated success", async () => {
  state.primaryError = new api.RemoteLLMUnavailableError("synthetic remote outage");
  await assert.rejects(api.generatePetitionResponse("환불 문의", "영업기획처", "환불"), api.RemoteLLMUnavailableError);
  assert.equal(state.fallbackCalls, 0);
});

test("metadata deletion does not report success while its searchable document chunks remain", async t => {
  t.mock.method(api.milvusVectorStore, "deleteRagChunksByDataId", async () => ({ success: false, error: "synthetic vector outage" }));
  const response: any = { code: 200, body: null, status(code: number) { this.code = code; return this; }, json(body: any) { this.body = body; return this; } };
  await api.handleDeleteRagData({ params: { id: "rag-1" } }, response);
  assert.equal(response.code, 503); assert.equal(response.body.success, false);
  assert.equal(state.metadataDeletes, 0);
});

test("BM25 ranking and hybrid merge retain relevant Korean cases without duplicate IDs", () => {
  api.initBM25FromVocData([
    { id: "refund", department: "영업기획처", content: "환불 접수 신청 절차" },
    { id: "recruit", department: "인재경영처", content: "채용 지원 자격 안내" },
  ]);
  const keyword = api.bm25Search("환불 신청", 3);
  assert.equal(keyword[0].id, "refund");
  const merged = api.hybridMerge(keyword, [{ id: "refund", department: "영업기획처", content: "환불 접수 신청 절차", similarity: 0.9 }], 3);
  assert.equal(merged.length, 1); assert.equal(merged[0].id, "refund");
});

test("updated retrieval, templates and model registration invalidate an older cached answer", async t => {
  let revision = "FIRST_REVISION 환불 신청은 관련 신청 내역을 확인해야 합니다.";
  t.mock.method(api.milvusVectorStore, "searchRagChunks", async () => [{ id: "same-chunk", fileName: "synthetic.txt",
    startPage: 1, endPage: 1, department: "영업기획처", text: revision, similarity: 0.9 }]);
  const generate = () => api.generatePetitionResponse("환불 신청 지식 갱신 검사", "영업기획처", "환불");
  await generate(); revision = "SECOND_REVISION 환불 신청은 관련 신청 내역을 확인해야 합니다."; await generate();
  assert.equal(state.prompts.length, 2); assert.match(state.prompts[1].prompt, /SECOND_REVISION/);
  state.templates = [{ department: "영업기획처", category: "환불", inquiryContent: "test", responseContent: "NEW_TEMPLATE" }];
  await generate(); assert.equal(state.prompts.length, 3);
  state.models = [{ id: "new-local-model", isActive: "true", modelPath: "synthetic-local-model" }];
  await generate(); assert.equal(state.prompts.length, 4);
});

test("auxiliary analysis failure does not discard a successfully generated grounded answer", async () => {
  state.analysisError = new Error("synthetic sentiment outage");
  const result = await api.generatePetitionResponse("환불 신청 분석 장애 검사", "영업기획처", "환불");
  assert.match(result.response,/환불 신청/);assert.equal(result.explanationData.answerPolicy.abstained,false); assert.equal(result.analysis.confidence, 0);
  assert.equal(result.explanationData.similarCases[0].petitionNumber, "TEST-case-1");
});

test("temporary model fallback is not cached over a recovered model response", async () => {
  state.primaryError = new Error("temporary local outage");
  const fallback = await api.generatePetitionResponse("환불 신청 복구 검사", "영업기획처", "환불");
  assert.equal(fallback.explanationData.answerPolicy.abstained,true);assert.equal(state.fallbackCalls,0);
  state.primaryError = null;
  const recovered = await api.generatePetitionResponse("환불 신청 복구 검사", "영업기획처", "환불");
  assert.equal(recovered.explanationData.answerPolicy.abstained,false); assert.equal(state.prompts.length, 2);
});

test("zero or invalid query embeddings cannot return unrelated document matches", async () => {
  let searches = 0;
  api.milvusVectorStore.client.search = async () => { searches++; return { results: [{ id: "unrelated", text: "UNRELATED" }] }; };
  for (const embedding of [[0, 0, 0], [], [NaN, 0, 0]]) {
    state.embedding = embedding;
    assert.deepEqual(await api.milvusVectorStore.searchRagChunks("합성 검색어"), []);
  }
  assert.equal(searches, 0);
});

test("fallback cosine retrieval ranks known vectors and rejects a mismatched query dimension", async () => {
  const vector = new api.MilvusVectorStore();
  vector.isInitialized = true; vector.isFallbackMode = true;
  vector.documentStore = { search: async () => [] };
  vector.fallbackVectors = [
    { ...caseRecord("orthogonal", "합성 다른 문서"), embedding: [0, 1, 0] },
    { ...caseRecord("aligned", "합성 기준 문서"), embedding: [1, 0, 0] },
    { ...caseRecord("zero", "합성 빈 벡터"), embedding: [0, 0, 0] },
  ];
  const ranked = await vector.searchSimilar("합성 질의", 3);
  assert.equal(ranked[0].id, "aligned"); assert.ok(ranked.every((r: any) => Number.isFinite(r.similarity)));
  state.embedding = [1, 0]; assert.deepEqual(await vector.searchSimilar("합성 질의", 3), []);
  assert.deepEqual(await vector.searchRagChunks("합성 질의"), []);
});

test("cache expires at its TTL boundary and returns independent explanation objects", async t => {
  const originalNow = Date.now;
  let now = originalNow();
  t.mock.method(Date, "now", () => now);
  const first = await api.generatePetitionResponse("환불 신청 만료 검사", "영업기획처", "환불");
  first.explanationData.similarCases[0].title = "MUTATED_BY_CALLER";
  const cached = await api.generatePetitionResponse("환불 신청 만료 검사", "영업기획처", "환불");
  assert.notEqual(cached.explanationData.similarCases[0].title, "MUTATED_BY_CALLER");
  now += 60 * 60 * 1000;
  await api.generatePetitionResponse("환불 신청 만료 검사", "영업기획처", "환불");
  assert.equal(state.prompts.length, 2);
});

test("document upload reports searchable success versus metadata-only limited mode explicitly", async t => {
  const upsert = t.mock.method(api.milvusVectorStore, "upsertRagChunks", async () => ({ success: true, count: 1 }));
  const req = { file: { originalname: "synthetic.pdf", buffer: Buffer.from("synthetic fixture; parser is mocked"), size: 44 },
    body: { department: "영업기획처", category: "환불" }, user: { username: "test-admin" } };
  const response = () => ({ code: 200, body: null as any, status(code: number) { this.code=code; return this; }, json(body: any) { this.body=body; return this; } });
  const ok = response(); await api.handleRagDataUpload(req, ok);
  assert.equal(ok.body.vectorSearchEnabled, true); assert.equal(ok.body.data.chunkCount, 1);
  assert.equal(state.ragCreates.length, 1);
  assert.deepEqual(upsert.mock.calls[0].arguments, ["new-rag", state.extractedText.chunks, "영업기획처", "환불", "synthetic.pdf"]);
  upsert.mock.mockImplementation(async () => ({ success: false, count: 0, error: "synthetic offline mode" }));
  const limited = response(); await api.handleRagDataUpload(req, limited);
  assert.equal(limited.body.vectorSearchEnabled, false);
});

test("missing document upload and empty extracted text are rejected without saving metadata or vectors", async () => {
  const response = () => ({ code: 200, status(code: number) { this.code=code; return this; }, json() { return this; } });
  const missing = response(); await api.handleRagDataUpload({ body: {} }, missing); assert.equal(missing.code, 400);
  state.extractedText = { chunks: [], totalPages: 1 };
  const empty = response(); await api.handleRagDataUpload({ file: { originalname: "empty.pdf", buffer: Buffer.from("synthetic") }, body: { department: "영업기획처", category: "환불" } }, empty);
  assert.equal(empty.code, 400); assert.equal(state.ragCreates.length, 0);
});

test("full HTTP generation pipeline persists the same answer and document provenance returned to the caller", async t => {
  api.milvusVectorStore.client.search = async () => ({ results: [{ id:"real-path-chunk", rag_data_id:"synthetic-rag", chunk_index:0,
    department:"영업기획처", category:"환불", file_name:"synthetic-policy.txt", start_page:2, end_page:2, text:"HTTP_PIPELINE_GROUNDING 환불 신청은 관련 신청 내역을 확인해야 합니다.", score:0.9 }] });
  const writes: any[] = [];
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.isAuthenticated=(()=>true) as any; req.user={id:'test-admin',role:'admin'} as any; next(); });
  registerPetitionResponseRoutes(app, { storage: {
    getPetition: async () => ({ id:"pipeline-petition", content:"합성 환불 문의", department:"영업기획처", category:"환불" }),
    getResponseByPetitionId: async () => undefined, getAllResponseTemplates: async () => [],
    createResponse: async (input: any) => { writes.push(input); return {...input,id:"pipeline-response"}; },
  } as any, generatePetitionResponse: api.generatePetitionResponse, milvusVectorStore: api.milvusVectorStore });
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{ server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve())); });
  const result=await fetch(`http://127.0.0.1:${(server.address() as {port:number}).port}/api/petitions/pipeline-petition/generate-response`,{
    method:'POST',headers:{'content-type':'application/json'},body:'{}' });
  assert.equal(result.status,200); const body=await result.json();
  assert.match(body.content,/환불 신청/);assert.equal(body.explanationData.answerPolicy.abstained,false); assert.equal(writes.length,1);
  assert.match(state.prompts[0].prompt,/HTTP_PIPELINE_GROUNDING/);
  assert.equal(body.explanationData.referencedDocuments[0].id,'real-path-chunk');
  assert.deepEqual(body.explanationData,writes[0].explanationData);
});

test("Korean and emoji document chunks respect UTF-8 byte limits without truncation or input mutation", async () => {
  const original = { text: "가".repeat(665) + "😀".repeat(15) + "한글 문서".repeat(300), chunkIndex: 7, startPage: 2, endPage: 4 };
  const snapshot = structuredClone(original);
  const chunks = splitRagChunks([original]);
  assert.ok(chunks.length > 1); assert.equal(chunks.map(c => c.text).join(""), original.text);
  assert.ok(chunks.every(c => Buffer.byteLength(c.text, "utf8") <= 2000));
  assert.ok(chunks.every(c => c.startPage === 2 && c.endPage === 4));
  assert.deepEqual(original, snapshot);
  let inserted: any;
  api.milvusVectorStore.client.insert = async (request: any) => {
    inserted = request;
    for (const row of request.data) assert.ok(Buffer.byteLength(row.text, "utf8") <= 2000);
    return { status: { error_code: "Success" } };
  };
  const result = await api.milvusVectorStore.upsertRagChunks("synthetic-rag", [original], "영업기획처", "환불", "synthetic.txt");
  assert.equal(result.success, true); assert.equal(result.count, chunks.length);
  assert.equal(inserted.data.map((row: any) => row.text).join(""), original.text);
  assert.equal(new Set(inserted.data.map((row: any) => row.id)).size, chunks.length);
});

test("Milvus mutation error statuses and offline deletion cannot masquerade as success", async () => {
  api.milvusVectorStore.client.insert = async () => ({ status: { error_code: "UnexpectedError", reason: "synthetic insert error" } });
  const upsert = await api.milvusVectorStore.upsertRagChunks("synthetic-rag", [{text:"text",chunkIndex:0,startPage:1,endPage:1}], "영업기획처", "환불", "synthetic.txt");
  assert.equal(upsert.success, false);
  let request: any;
  api.milvusVectorStore.client.delete = async (params: any) => { request = params; return { status: { error_code: "UnexpectedError", reason: "synthetic delete error" } }; };
  const id = 'synthetic" || true';
  assert.equal((await api.milvusVectorStore.deleteRagChunksByDataId(id)).success, false);
  assert.equal(request.filter, `rag_data_id == ${JSON.stringify(id)}`);
  api.milvusVectorStore.isFallbackMode = true;
  assert.equal((await api.milvusVectorStore.deleteRagChunksByDataId("synthetic")).success, false);
});
