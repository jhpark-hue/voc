import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { z } from "zod";
import type { LanguageModel } from "../shared/schema";

export const remoteConfigSchema = z.object({
  provider: z.enum(["replit", "openai-compatible"]),
  baseUrl: z.string().url().optional(),
  apiKeyEnv: z.string().max(100).regex(/^[A-Z][A-Z0-9_]*_API_KEY$/, "보안키 이름은 _API_KEY로 끝나야 합니다.").optional(),
}).strict().superRefine((config, ctx) => {
  if (config.provider === "openai-compatible") {
    if (!config.baseUrl || !config.apiKeyEnv) {
      ctx.addIssue({ code: "custom", message: "외부 LLM에는 HTTPS API 주소와 보안키 환경변수 이름이 필요합니다." });
    } else {
      try { validateExternalUrl(config.baseUrl); } catch {
        ctx.addIssue({ code: "custom", message: "공개 HTTPS 주소(443 포트, 인증정보·쿼리 제외)를 입력하세요." });
      }
    }
  }
});

export function isPublicAddress(address: string): boolean {
  // Only public IPv4 destinations are supported, including DNS resolution.
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || b === 2)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0));
}

export function validateExternalUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || (url.port && url.port !== "443") ||
      url.username || url.password || url.search || url.hash ||
      url.hostname === "localhost" || (isIP(url.hostname) && !isPublicAddress(url.hostname))) {
    throw new Error("공개 HTTPS API 주소가 필요합니다.");
  }
  return url;
}

export function isReplitLLMConfigured(): boolean {
  return Boolean(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL && process.env.AI_INTEGRATIONS_OPENAI_API_KEY);
}

/** Reject credentials in model JSON; secrets remain in server environment only. */
export function assertNoInlineSecrets(value: unknown): void {
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (/^(api[_-]?key|authorization|token|password|secret|access[_-]?token)$/i.test(key) && item) {
      throw new Error("API 키 값은 저장할 수 없습니다. 서버 Secrets에 저장하고 환경변수 이름만 입력하세요.");
    }
    assertNoInlineSecrets(item);
  }
}

export function publicModel(model: LanguageModel): LanguageModel {
  const redact = (value: any): any => {
    if (Array.isArray(value)) return value.map(redact);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, /^(api[_-]?key|authorization|token|password|secret|access[_-]?token)$/i.test(key) ? "[REDACTED]" : redact(item),
    ]));
  };
  return { ...model, config: redact(model.config) };
}

export function validateRemoteModel(model: { type: string; modelPath: string; config?: Record<string, any> | null }): void {
  assertNoInlineSecrets(model.config);
  if (!model.config?.provider || !["replit", "openai-compatible"].includes(model.config.provider)) return;
  remoteConfigSchema.parse(model.config);
  if (model.type !== "generation" || !model.modelPath.trim() || model.modelPath.length > 200) {
    throw new Error("외부 LLM은 생성(generation) 모델과 유효한 모델 ID가 필요합니다.");
  }
}

async function postCompletion(url: URL, key: string, body: object, trusted: boolean): Promise<any> {
  if (!trusted) validateExternalUrl(url.origin + url.pathname);
  // Pin DNS resolution to the validated public address to prevent DNS rebinding.
  const addresses = trusted ? [] : await lookup(url.hostname, { all: true, family: 4 });
  if (!trusted && (!addresses.length || addresses.some(a => !isPublicAddress(a.address)))) {
    throw new Error("내부망 또는 예약 주소에는 연결할 수 없습니다.");
  }
  if (url.protocol !== "https:") throw new Error("LLM 연결에는 HTTPS가 필요합니다.");
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = request(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
      ...(!trusted ? { lookup: ((_host: string, _options: unknown, cb: Function) =>
        cb(null, addresses[0].address, 4)) as any } : {}),
    }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", chunk => {
        size += chunk.length;
        if (size > 1_048_576) { req.destroy(new Error("LLM 응답 크기 제한을 초과했습니다.")); return; }
        chunks.push(chunk);
      });
      res.on("error", () => reject(new Error("LLM 응답 수신에 실패했습니다.")));
      res.on("end", () => {
        // Never include upstream body, credentials, or URLs in errors.
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`LLM 서비스가 HTTP ${res.statusCode ?? 0} 응답을 반환했습니다.`));
          return;
        }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch { reject(new Error("LLM 응답이 올바른 JSON이 아닙니다.")); }
      });
    });
    const deadline = setTimeout(() => req.destroy(new Error("LLM 연결 제한시간(30초)을 초과했습니다.")), 30_000);
    req.on("close", () => clearTimeout(deadline));
    req.on("error", () => reject(new Error("LLM 연결에 실패했습니다. 주소, 보안키 및 서비스 상태를 확인하세요.")));
    req.end(payload);
  });
}

export async function generateRemote(
  model: Pick<LanguageModel, "modelPath" | "config">, prompt: string, maxTokens = 512,
  transport: typeof postCompletion = postCompletion,
): Promise<string> {
  const config = remoteConfigSchema.parse(model.config);
  const managed = config.provider === "replit";
  const baseUrl = managed ? process.env.AI_INTEGRATIONS_OPENAI_BASE_URL : config.baseUrl;
  const key = managed ? process.env.AI_INTEGRATIONS_OPENAI_API_KEY : process.env[config.apiKeyEnv!];
  if (!baseUrl || !key) throw new Error(managed
    ? "Replit 관리형 AI 연결이 설정되지 않았습니다."
    : "지정한 API 키가 서버 Secrets에 없습니다. 배포 환경의 보안키도 확인하세요.");
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/chat/completions`);
  const result = await transport(url, key, {
    model: model.modelPath,
    messages: [{ role: "user", content: prompt }],
    max_completion_tokens: Math.max(1, Math.min(maxTokens, 4096)),
  }, managed);
  const text = result?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("LLM이 빈 응답 또는 지원하지 않는 응답을 반환했습니다.");
  return text.trim();
}

export class RemoteLLMUnavailableError extends Error {
  constructor() {
    super("활성 원격 LLM에 연결할 수 없습니다. 관리자에서 연결 시험과 보안키 설정을 확인하세요.");
    this.name = "RemoteLLMUnavailableError";
  }
}

export async function generateWithRegisteredLLM(prompt: string, maxTokens: number, dependencies?: {
  getModels: () => Promise<LanguageModel[]>;
  generate: typeof generateRemote;
}): Promise<string | null> {
  // Lazy import avoids a storage/local-model initialization cycle.
  const getModels = dependencies?.getModels ?? (async () => {
    const { storage } = await import("./storage");
    return storage.getAllLanguageModels();
  });
  const all = await getModels();
  const remote = all.filter(m => m.type === "generation" && ["replit", "openai-compatible"].includes(m.config?.provider));
  const priorities: Record<string, number> = { primary: 0, secondary: 1, fallback: 2 };
  const active: Array<Pick<LanguageModel, "modelPath" | "config">> = remote.filter(m => m.isActive === "true").sort((a, b) =>
    (priorities[a.priority] ?? 9) - (priorities[b.priority] ?? 9) || Number(a.order ?? 0) - Number(b.order ?? 0));
  if (!remote.some(m => m.config?.provider === "replit") && isReplitLLMConfigured()) {
    active.push({ modelPath: "gpt-4o-mini", config: { provider: "replit" } });
  }
  if (!active.length) return null;
  for (const model of active) {
    try { return await (dependencies?.generate ?? generateRemote)(model, prompt, maxTokens); }
    catch { console.warn("[remote-llm] 선택된 원격 모델 연결 실패; 다음 등록 모델 확인"); }
  }
  throw new RemoteLLMUnavailableError();
}
