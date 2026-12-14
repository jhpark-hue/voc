/**
 * Ollama API Client for CPU-based LLM inference
 * Replaces GPT-2 in local-llm.ts to improve Korean answer quality
 */

export interface OllamaResponse {
  model: string;
  created_at: string;
  response: string;
  done: boolean;
  done_reason?: string;
  context?: number[];
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

export interface OllamaRequest {
  model: string;
  prompt: string;
  format?: Record<string,unknown>;
  stream?: boolean;
  options?: {
    temperature?: number;
    top_p?: number;
    num_predict?: number;
    num_gpu?: number;
    stop?: string[];
    // V3 CPU 최적화 파라미터
    num_ctx?: number;
    num_thread?: number;
    num_batch?: number;
    repeat_penalty?: number;
  };
}

// V3 CPU 최적화 기본값 (64GB RAM, 8+ Core)
export const CPU_OPTIMIZED_OPTIONS = {
  num_ctx: parseInt(process.env.OLLAMA_NUM_CTX || '2048'),
  num_thread: parseInt(process.env.OLLAMA_NUM_THREAD || '8'),
  num_batch: parseInt(process.env.OLLAMA_NUM_BATCH || '128'),
  temperature: 0.2,          // 낮은 temperature로 일관성 향상
  top_p: 0.9,
  repeat_penalty: 1.1,
} as const;

export class OllamaClient {
  private host: string;
  private model: string;
  private timeout: number;
  private isAvailable: boolean = false;
  private lastHealthCheck: number = 0;
  private readonly healthCheckInterval = 30000; // 30 seconds

  constructor(
    host: string = "http://127.0.0.1:11434",
    model: string = "qwen2.5:7b-instruct-q4_K_M",
    timeout: number = 180000
  ) {
    this.host = host.replace(/\/$/, ''); // Remove trailing slash
    this.model = model;
    this.timeout = timeout;
    console.log(`[ollama] Initialized: host=${this.host}, model=${this.model}, timeout=${this.timeout}ms`);
  }

  /**
   * Check if Ollama is running and accessible
   */
  async healthCheck(): Promise<boolean> {
    const now = Date.now();
    
    // Use cached result if recent
    if (now - this.lastHealthCheck < this.healthCheckInterval && this.isAvailable) {
      return true;
    }

    try {
      console.log('[ollama] Performing health check...');
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      
      const response = await fetch(`${this.host}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }
      });
      
      clearTimeout(timeoutId);
      
      if (response.ok) {
        const data = await response.json();
        console.log('[ollama] ✓ Health check passed. Available models:', data.models?.length || 0);
        this.isAvailable = true;
        this.lastHealthCheck = now;
        return true;
      } else {
        console.log('[ollama] ✗ Health check failed with status:', response.status);
        this.isAvailable = false;
        return false;
      }
    } catch (error) {
      console.log('[ollama] ✗ Health check failed:', error instanceof Error ? error.message : String(error));
      this.isAvailable = false;
      return false;
    }
  }

  /**
   * Pull a model if it doesn't exist
   */
  async pullModel(modelName: string): Promise<boolean> {
    try {
      console.log(`[ollama] Checking if model '${modelName}' exists...`);
      
      // Check if model already exists
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      
      const tagsResponse = await fetch(`${this.host}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }
      });
      
      clearTimeout(timeoutId);
      
      if (tagsResponse.ok) {
        const tagsData = await tagsResponse.json();
        const modelExists = tagsData.models?.some((model: any) => 
          model.name === modelName || model.name === `${modelName}:latest`
        );
        
        if (modelExists) {
          console.log(`[ollama] ✓ Model '${modelName}' already exists`);
          return true;
        }
      }
      
      console.log(`[ollama] Pulling model '${modelName}'... This may take several minutes.`);
      
      // Pull the model
      const pullController = new AbortController();
      const pullTimeoutId = setTimeout(() => pullController.abort(), 600000); // 10 minute timeout
      
      const pullResponse = await fetch(`${this.host}/api/pull`, {
        method: 'POST',
        signal: pullController.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName })
      });
      
      clearTimeout(pullTimeoutId);
      
      if (pullResponse.ok) {
        console.log(`[ollama] ✓ Successfully pulled model '${modelName}'`);
        return true;
      } else {
        console.error(`[ollama] ✗ Failed to pull model '${modelName}':`, pullResponse.status);
        return false;
      }
    } catch (error) {
      console.error(`[ollama] ✗ Error pulling model '${modelName}':`, error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  /**
   * Generate text using Ollama
   */
  async generateDetailed(
    prompt: string,
    options: {
      temperature?: number;
      top_p?: number;
      num_predict?: number;
      stop?: string[];
      num_ctx?: number;
      num_gpu?: number;
      format?: Record<string,unknown>;
    } = {}
  ): Promise<OllamaResponse> {
    // Check if Ollama is available
    if (!(await this.healthCheck())) {
      throw new Error('Ollama is not available');
    }

    try {
      console.log(`[ollama] Generating text with model '${this.model}'...`);
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);
      
      const request: OllamaRequest = {
        model: this.model,
        prompt: prompt,
        stream: false,
        ...(options.format ? {format:options.format} : {}),
        options: {
          // V3: CPU 최적화 기본값 적용 후 호출자 옵션으로 덮어쓰기
          ...CPU_OPTIMIZED_OPTIONS,
          ...(options.num_ctx ? {num_ctx:options.num_ctx} : {}),
          ...(options.num_gpu !== undefined ? {num_gpu:options.num_gpu} : {}),
          num_predict: options.num_predict ?? 600,
          stop: options.stop,
          temperature: options.temperature ?? CPU_OPTIMIZED_OPTIONS.temperature,
          top_p: options.top_p ?? CPU_OPTIMIZED_OPTIONS.top_p,
        }
      };
      
      const response = await fetch(`${this.host}/api/generate`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
      });
      
      clearTimeout(timeoutId);
      
      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
      }
      
      const data: OllamaResponse = await response.json();
      
      if (!data.response) {
        throw new Error('Empty response from Ollama');
      }
      
      console.log(`[ollama] ✓ Generated ${data.response.length} characters in ${(data.total_duration || 0) / 1000000}ms`);
      return data;
      
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Ollama request timed out after ${this.timeout}ms`);
      }
      throw error;
    }
  }

  async generateText(prompt:string, options:Parameters<OllamaClient['generateDetailed']>[1]={}):Promise<string> {
    return (await this.generateDetailed(prompt,options)).response.trim();
  }

  /**
   * Set the model to use for generation
   */
  setModel(model: string): void {
    console.log(`[ollama] Switching model from '${this.model}' to '${model}'`);
    this.model = model;
  }

  /**
   * Get current configuration
   */
  getConfig(): { host: string; model: string; timeout: number; isAvailable: boolean } {
    return {
      host: this.host,
      model: this.model,
      timeout: this.timeout,
      isAvailable: this.isAvailable
    };
  }
}

/**
 * 폐쇄망 64GB RAM CPU 환경 권장 모델 (Ollama 기준)
 *
 * 한국어 민원 처리 최적 순위:
 *   1. qwen2.5:72b-instruct-q4_K_M   (~45GB) ★ 최고품질 - 64GB 환경 권장
 *   2. exaone3.5:32b-instruct-q4_K_M (~20GB) ★ 한국어 특화 (LG AI Research)
 *   3. qwen2.5:32b-instruct-q4_K_M   (~20GB)   균형 (속도/품질)
 *   4. qwen2.5:14b-instruct-q4_K_M   (~9GB)    경량 (16GB 환경)
 *
 * Ollama 설치 및 모델 다운로드:
 *   curl -fsSL https://ollama.com/install.sh | sh
 *   ollama pull qwen2.5:72b-instruct-q4_K_M
 *   ollama pull exaone3.5:32b-instruct-q4_K_M
 *
 * 환경변수:
 *   OLLAMA_HOST       = http://127.0.0.1:11434 (기본값)
 *   OLLAMA_MODEL      = qwen2.5:72b-instruct-q4_K_M (기본값)
 *   OLLAMA_TIMEOUT_MS = 300000 (5분, CPU 추론은 느림)
 */
const ollamaHost = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
// OLLAMA_MODEL_OVERRIDE > OLLAMA_MODEL 우선순위 적용 (setup.sh에서 두 값 모두 동일하게 설정됨)
const ollamaModel = process.env.OLLAMA_MODEL_OVERRIDE || process.env.OLLAMA_MODEL || "qwen2.5:7b-instruct-q4_K_M";
const ollamaTimeout = parseInt(process.env.OLLAMA_TIMEOUT_MS || "300000");

console.log(`[ollama] 환경설정: OLLAMA_HOST=${ollamaHost}, OLLAMA_MODEL=${ollamaModel}, OLLAMA_TIMEOUT_MS=${ollamaTimeout}ms`);

export const ollamaClient = new OllamaClient(ollamaHost, ollamaModel, ollamaTimeout);
