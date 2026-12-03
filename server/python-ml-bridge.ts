import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import pLimit from 'p-limit';
import { performanceConfig } from './performance-config';

interface MLRequest {
  id: string;
  type: 'classify_department' | 'batch_classify';
  content: string | string[];
}

interface MLResponse {
  id: string;
  success: boolean;
  department?: string;
  confidence?: number;
  topDepartments?: Array<{ department: string; confidence: number }>;
  collaborativeDepartments?: string[];
  results?: Array<{
    department: string;
    confidence: number;
    collaborativeDepartments: string[];
  }>;
  error?: string;
}

class PythonMLBridge extends EventEmitter {
  private process: ChildProcess | null = null;
  private isInitialized = false;
  private isInitializing = false;
  private requestQueue = new Map<string, { resolve: (value: MLResponse) => void; reject: (error: Error) => void; timeout: NodeJS.Timeout }>();
  private requestCounter = 0;
  private concurrencyLimit = pLimit(performanceConfig.pythonBridge.maxConcurrentRequests);
  private restartAttempts = 0;
  private maxRestartAttempts = performanceConfig.pythonBridge.maxRestartAttempts;
  private lastActivityTime = Date.now();
  private healthCheckInterval: NodeJS.Timeout | null = null;
  
  constructor() {
    super();
  }
  
  async initialize(): Promise<void> {
    if (this.isInitialized || this.isInitializing) return;
    
    this.isInitializing = true;
    
    try {
      await this.startPythonProcess();
      this.isInitialized = true;
      this.restartAttempts = 0;
      console.log('[python-ml-bridge] Initialized successfully');
      
      this.startHealthCheck();
    } catch (error) {
      console.error('[python-ml-bridge] Initialization failed:', error);
      this.isInitializing = false;
      throw error;
    }
    
    this.isInitializing = false;
  }
  
  private async startPythonProcess(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.process = spawn('python3', ['server/python/ml_bridge_server.py'], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONUNBUFFERED: '1' },
        });
        
        let stdout = '';
        let initTimeout: NodeJS.Timeout;
        
        this.process.stdout?.on('data', (data) => {
          const lines = data.toString().split('\n');
          
          for (const line of lines) {
            if (!line.trim()) continue;
            
            if (line.includes('ML_BRIDGE_READY')) {
              clearTimeout(initTimeout);
              resolve();
              continue;
            }
            
            try {
              const response: MLResponse = JSON.parse(line);
              this.handleResponse(response);
            } catch {
              stdout += line;
            }
          }
        });
        
        this.process.stderr?.on('data', (data) => {
          const msg = data.toString();
          if (!msg.includes('tensorflow') && !msg.includes('WARNING')) {
            console.error('[python-ml-bridge] stderr:', msg);
          }
        });
        
        this.process.on('close', (code) => {
          console.log(`[python-ml-bridge] Process exited with code ${code}`);
          this.isInitialized = false;
          
          this.requestQueue.forEach(({ reject, timeout }) => {
            clearTimeout(timeout);
            reject(new Error('Python process terminated'));
          });
          this.requestQueue.clear();
          
          if (code !== 0 && this.restartAttempts < this.maxRestartAttempts) {
            this.restartAttempts++;
            console.log(`[python-ml-bridge] Attempting restart (${this.restartAttempts}/${this.maxRestartAttempts})`);
            setTimeout(() => this.initialize(), 1000 * this.restartAttempts);
          }
        });
        
        this.process.on('error', (error) => {
          console.error('[python-ml-bridge] Process error:', error);
          reject(error);
        });
        
        initTimeout = setTimeout(() => {
          reject(new Error('Python process initialization timeout'));
        }, 30000);
        
      } catch (error) {
        reject(error);
      }
    });
  }
  
  private handleResponse(response: MLResponse): void {
    const pending = this.requestQueue.get(response.id);
    if (pending) {
      clearTimeout(pending.timeout);
      this.requestQueue.delete(response.id);
      pending.resolve(response);
    }
    this.lastActivityTime = Date.now();
  }
  
  private startHealthCheck(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
    
    this.healthCheckInterval = setInterval(() => {
      if (Date.now() - this.lastActivityTime > 300000) {
        console.log('[python-ml-bridge] Idle timeout, keeping alive');
        this.sendRequest({ id: 'health', type: 'classify_department', content: 'health check' })
          .catch(() => {});
      }
    }, 60000);
  }
  
  private async sendRequest(request: MLRequest): Promise<MLResponse> {
    if (!this.isInitialized) {
      await this.initialize();
    }
    
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.requestQueue.delete(request.id);
        reject(new Error(`Request ${request.id} timed out`));
      }, 10000);
      
      this.requestQueue.set(request.id, { resolve, reject, timeout });
      
      try {
        // stdin 쓰기 가능 여부 확인
        if (!this.process?.stdin?.writable) {
          clearTimeout(timeout);
          this.requestQueue.delete(request.id);
          reject(new Error('stdin is not writable'));
          return;
        }
        
        // EPIPE 에러 핸들링
        const stdinErrorHandler = (err: NodeJS.ErrnoException) => {
          if (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') {
            console.warn('[python-ml-bridge] stdin EPIPE error, process may have terminated');
            clearTimeout(timeout);
            this.requestQueue.delete(request.id);
            this.isInitialized = false; // 재초기화 필요
            reject(new Error('Process stdin closed unexpectedly'));
          }
        };
        
        this.process.stdin.once('error', stdinErrorHandler);
        this.process.stdin.write(JSON.stringify(request) + '\n', (err) => {
          this.process?.stdin?.removeListener('error', stdinErrorHandler);
          if (err) {
            clearTimeout(timeout);
            this.requestQueue.delete(request.id);
            reject(err);
          }
        });
      } catch (error) {
        clearTimeout(timeout);
        this.requestQueue.delete(request.id);
        reject(error);
      }
    });
  }
  
  async classifyDepartment(content: string): Promise<{
    department: string;
    confidence: number;
    collaborativeDepartments: string[];
    reasoning: string;
    method: string;
  }> {
    return this.concurrencyLimit(async () => {
      const requestId = `req-${++this.requestCounter}-${Date.now()}`;
      
      try {
        const response = await this.sendRequest({
          id: requestId,
          type: 'classify_department',
          content,
        });
        
        if (response.success) {
          return {
            department: response.department || '영업기획처',
            confidence: response.confidence || 0,
            collaborativeDepartments: response.collaborativeDepartments || [],
            reasoning: `ML 모델 분류 (신뢰도: ${((response.confidence || 0) * 100).toFixed(1)}%)`,
            method: 'Persistent ML Bridge',
          };
        } else {
          throw new Error(response.error || 'Classification failed');
        }
      } catch (error) {
        console.error('[python-ml-bridge] Classification error:', error);
        return this.fallbackClassification(content);
      }
    });
  }
  
  async batchClassifyDepartments(contents: string[]): Promise<Array<{
    department: string;
    confidence: number;
    collaborativeDepartments: string[];
  }>> {
    const requestId = `batch-${++this.requestCounter}-${Date.now()}`;
    
    try {
      const response = await this.sendRequest({
        id: requestId,
        type: 'batch_classify',
        content: contents,
      });
      
      if (response.success && response.results) {
        return response.results;
      } else {
        throw new Error(response.error || 'Batch classification failed');
      }
    } catch (error) {
      console.error('[python-ml-bridge] Batch classification error:', error);
      return contents.map(() => {
        const fallback = this.fallbackClassification('');
        return {
          department: fallback.department,
          confidence: fallback.confidence,
          collaborativeDepartments: fallback.collaborativeDepartments,
        };
      });
    }
  }
  
  private fallbackClassification(content: string): {
    department: string;
    confidence: number;
    collaborativeDepartments: string[];
    reasoning: string;
    method: string;
  } {
    const keywords: Record<string, string[]> = {
      '영업기획처': ['운임', '요금', '예매', '할인', '결제', '취소', '환불', '마일리지'],
      '수송관리처': ['열차', '운행', '지연', '시간표', '노선', '정차', '배차'],
      '시설처': ['승강장', '화장실', '에스컬레이터', '엘리베이터', '시설', '역사'],
      '고객서비스처': ['고객', '서비스', '안내', '불만', '친절', '응대'],
      '안전관리처': ['안전', '사고', '비상', '대피', '소방', '점검'],
    };
    
    const contentLower = content.toLowerCase();
    let bestDepartment = '영업기획처';
    let bestScore = 0;
    
    for (const [dept, words] of Object.entries(keywords)) {
      const score = words.filter(word => contentLower.includes(word)).length;
      if (score > bestScore) {
        bestScore = score;
        bestDepartment = dept;
      }
    }
    
    return {
      department: bestDepartment,
      confidence: bestScore > 0 ? 0.5 + (bestScore * 0.1) : 0.3,
      collaborativeDepartments: [],
      reasoning: 'Keyword-based fallback classification',
      method: 'Fallback Keywords',
    };
  }
  
  async shutdown(): Promise<void> {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
    
    this.requestQueue.forEach(({ reject, timeout }) => {
      clearTimeout(timeout);
      reject(new Error('Bridge shutting down'));
    });
    this.requestQueue.clear();
    
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
    }
    
    this.isInitialized = false;
    console.log('[python-ml-bridge] Shutdown complete');
  }
  
  getStats() {
    return {
      initialized: this.isInitialized,
      pendingRequests: this.requestQueue.size,
      totalRequests: this.requestCounter,
      restartAttempts: this.restartAttempts,
      processAlive: this.process !== null && !this.process.killed,
    };
  }
}

export const pythonMLBridge = new PythonMLBridge();
