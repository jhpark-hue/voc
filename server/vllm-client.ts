/**
 * vLLM / OpenAI-Compatible API Client (폐쇄망 오프라인 전용)
 *
 * 지원 서버:
 *   - vLLM        : vllm serve <model> --host 0.0.0.0 --port 8000 --device cpu
 *   - llama.cpp   : llama-server -m model.gguf --port 8000
 *   - LM Studio   : 로컬 서버 모드
 *   - Ollama      : OLLAMA_HOST에서 /v1 엔드포인트 활성화 시
 *
 * 환경변수:
 *   VLLM_HOST      - vLLM 서버 주소 (예: http://192.0.2.10:8000)
 *   VLLM_MODEL     - 사용할 모델명 (예: Qwen/Qwen2.5-72B-Instruct)
 *   VLLM_API_KEY   - API 키 (불필요 시 "EMPTY" 입력, 기본값 "EMPTY")
 *   VLLM_TIMEOUT_MS - 타임아웃 ms (기본 300000 = 5분, CPU 추론은 느림)
 *
 * 64GB RAM CPU 환경 권장 모델 (Ollama/vLLM 공통):
 *   - Qwen/Qwen2.5-72B-Instruct-GGUF  Q4_K_M (~45GB) ★ 한국어 최고 품질
 *   - LGAI-EXAONE/EXAONE-3.5-32B-Instruct Q4_K_M (~20GB) ★ 한국어 특화
 *   - Qwen/Qwen2.5-32B-Instruct-GGUF  Q4_K_M (~20GB) 균형
 *   - Qwen/Qwen2.5-14B-Instruct-GGUF  Q8_0   (~15GB) 경량
 */

export interface VLLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface VLLMRequest {
  model: string;
  messages: VLLMMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stop?: string[];
  stream?: boolean;
}

export interface VLLMResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: VLLMMessage;
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export class VLLMClient {
  private host: string;
  private model: string;
  private apiKey: string;
  private timeout: number;
  private isAvailable: boolean = false;
  private lastHealthCheck: number = 0;
  private readonly healthCheckInterval = 60000;

  constructor(
    host: string = "http://127.0.0.1:8000",
    model: string = "Qwen/Qwen2.5-72B-Instruct",
    apiKey: string = "EMPTY",
    timeout: number = 300000
  ) {
    this.host = host.replace(/\/$/, "");
    this.model = model;
    this.apiKey = apiKey;
    this.timeout = timeout;
    console.log(
      `[vllm] Initialized: host=${this.host}, model=${this.model}, timeout=${this.timeout}ms`
    );
  }

  async healthCheck(): Promise<boolean> {
    const now = Date.now();
    if (
      now - this.lastHealthCheck < this.healthCheckInterval &&
      this.isAvailable
    ) {
      return true;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      // vLLM /v1/models endpoint로 헬스체크
      const response = await fetch(`${this.host}/v1/models`, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
        const models = data.data?.map((m: any) => m.id) || [];
        console.log(
          `[vllm] ✓ 서버 연결 성공. 사용 가능한 모델: ${models.join(", ")}`
        );
        this.isAvailable = true;
        this.lastHealthCheck = now;
        return true;
      } else {
        console.log(`[vllm] ✗ 헬스체크 실패: ${response.status}`);
        this.isAvailable = false;
        return false;
      }
    } catch (error) {
      console.log(
        `[vllm] ✗ 서버 연결 불가: ${error instanceof Error ? error.message : String(error)}`
      );
      this.isAvailable = false;
      return false;
    }
  }

  async generateText(
    prompt: string,
    options: {
      systemPrompt?: string;
      temperature?: number;
      maxTokens?: number;
      stop?: string[];
    } = {}
  ): Promise<string> {
    if (!(await this.healthCheck())) {
      throw new Error("vLLM 서버에 연결할 수 없습니다");
    }

    const messages: VLLMMessage[] = [];
    if (options.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }
    messages.push({ role: "user", content: prompt });

    const requestBody: VLLMRequest = {
      model: this.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 1024,
      top_p: 0.9,
      stream: false,
    };
    if (options.stop) requestBody.stop = options.stop;

    try {
      console.log(
        `[vllm] 텍스트 생성 중... 모델: ${this.model}, max_tokens: ${requestBody.max_tokens}`
      );
      const startTime = Date.now();

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const response = await fetch(`${this.host}/v1/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(requestBody),
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`vLLM API 오류 ${response.status}: ${errText}`);
      }

      const data: VLLMResponse = await response.json();
      const text = data.choices?.[0]?.message?.content?.trim() || "";

      if (!text) {
        throw new Error("vLLM 빈 응답");
      }

      const elapsed = Date.now() - startTime;
      const tokens = data.usage?.completion_tokens || 0;
      console.log(
        `[vllm] ✓ 생성 완료: ${text.length}자, ${tokens} 토큰, ${elapsed}ms`
      );
      return text;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        this.isAvailable = false;
        throw new Error(`vLLM 타임아웃 (${this.timeout}ms 초과)`);
      }
      throw error;
    }
  }

  async generateChatResponse(
    messages: VLLMMessage[],
    options: {
      temperature?: number;
      maxTokens?: number;
    } = {}
  ): Promise<string> {
    if (!(await this.healthCheck())) {
      throw new Error("vLLM 서버에 연결할 수 없습니다");
    }

    const requestBody: VLLMRequest = {
      model: this.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 1024,
      top_p: 0.9,
      stream: false,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    const response = await fetch(`${this.host}/v1/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(requestBody),
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`vLLM API 오류: ${response.status}`);
    }

    const data: VLLMResponse = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || "";
  }

  setModel(model: string): void {
    console.log(`[vllm] 모델 변경: '${this.model}' → '${model}'`);
    this.model = model;
    this.isAvailable = false;
    this.lastHealthCheck = 0;
  }

  getConfig() {
    return {
      host: this.host,
      model: this.model,
      timeout: this.timeout,
      isAvailable: this.isAvailable,
    };
  }

  markUnavailable(): void {
    this.isAvailable = false;
    this.lastHealthCheck = 0;
  }
}

const vllmHost = process.env.VLLM_HOST || "";
const vllmModel =
  process.env.VLLM_MODEL || "Qwen/Qwen2.5-72B-Instruct";
const vllmApiKey = process.env.VLLM_API_KEY || "EMPTY";
const vllmTimeout = parseInt(process.env.VLLM_TIMEOUT_MS || "300000");

if (vllmHost) {
  console.log(
    `[vllm] 환경 설정: VLLM_HOST=${vllmHost}, VLLM_MODEL=${vllmModel}, timeout=${vllmTimeout}ms`
  );
} else {
  console.log(
    "[vllm] VLLM_HOST 미설정 → vLLM 비활성화 (Ollama 폴백 사용)"
  );
}

export const vllmClient = vllmHost
  ? new VLLMClient(vllmHost, vllmModel, vllmApiKey, vllmTimeout)
  : null;

export function isVLLMAvailable(): boolean {
  return vllmClient !== null;
}
