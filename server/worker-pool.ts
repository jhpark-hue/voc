import { cpus } from 'os';
import pLimit from 'p-limit';
import { EventEmitter } from 'events';
import { performanceConfig } from './performance-config';
import type { CategoryClassification } from './gemini';

export interface WorkerTask {
  id: string;
  type: 'classify_department' | 'classify_category' | 'generate_embedding' | 'batch_classify';
  data: any;
  priority?: number;
}

export interface WorkerResult {
  id: string;
  success: boolean;
  result?: any;
  error?: string;
  processingTimeMs?: number;
}

interface DepartmentClassification {
  department: string;
  confidence: number;
  collaborativeDepartments: string[];
  reasoning: string;
  method: string;
}

type BatchClassificationResult =
  | {
      id: string;
      department: DepartmentClassification;
      category: CategoryClassification;
      success: true;
    }
  | {
      id: string;
      success: false;
      error: string;
    };

export interface WorkerPoolConfig {
  minWorkers: number;
  maxWorkers: number;
  taskTimeout: number;
  batchSize: number;
  embeddingBatchSize: number;
}

const DEFAULT_CONFIG: WorkerPoolConfig = {
  minWorkers: performanceConfig.workerPool.minWorkers,
  maxWorkers: performanceConfig.workerPool.maxWorkers,
  taskTimeout: performanceConfig.workerPool.taskTimeout,
  batchSize: performanceConfig.batchProcessing.batchSize,
  embeddingBatchSize: performanceConfig.batchProcessing.embeddingBatchSize,
};

class TaskQueue extends EventEmitter {
  private queue: WorkerTask[] = [];
  private processing = new Map<string, { task: WorkerTask; startTime: number }>();
  
  enqueue(task: WorkerTask): void {
    if (task.priority && task.priority > 0) {
      const insertIndex = this.queue.findIndex(t => (t.priority || 0) < task.priority!);
      if (insertIndex >= 0) {
        this.queue.splice(insertIndex, 0, task);
      } else {
        this.queue.push(task);
      }
    } else {
      this.queue.push(task);
    }
    this.emit('task-added', task);
  }
  
  dequeue(): WorkerTask | undefined {
    const task = this.queue.shift();
    if (task) {
      this.processing.set(task.id, { task, startTime: Date.now() });
    }
    return task;
  }
  
  complete(taskId: string): void {
    this.processing.delete(taskId);
    this.emit('task-completed', taskId);
  }
  
  get length(): number {
    return this.queue.length;
  }
  
  get processingCount(): number {
    return this.processing.size;
  }
  
  getStats() {
    return {
      queued: this.queue.length,
      processing: this.processing.size,
      oldest: this.queue[0]?.id,
    };
  }
}

class WorkerPool extends EventEmitter {
  private config: WorkerPoolConfig;
  private taskQueue: TaskQueue;
  private concurrencyLimit: ReturnType<typeof pLimit>;
  private isShuttingDown = false;
  private activeTaskCount = 0;
  private completedTaskCount = 0;
  private failedTaskCount = 0;
  private totalProcessingTimeMs = 0;
  
  constructor(config: Partial<WorkerPoolConfig> = {}) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.taskQueue = new TaskQueue();
    this.concurrencyLimit = pLimit(this.config.maxWorkers);
    
    console.log(`[worker-pool] Initialized with ${this.config.maxWorkers} max workers (${cpus().length} CPUs available)`);
    
    this.taskQueue.on('task-added', () => this.processQueue());
  }
  
  private async processQueue(): Promise<void> {
    if (this.isShuttingDown) return;
    
    while (this.taskQueue.length > 0 && this.activeTaskCount < this.config.maxWorkers) {
      const task = this.taskQueue.dequeue();
      if (!task) break;
      
      this.activeTaskCount++;
      this.concurrencyLimit(async () => {
        const startTime = Date.now();
        try {
          const result = await this.executeTask(task);
          this.completedTaskCount++;
          this.totalProcessingTimeMs += Date.now() - startTime;
          this.emit('task-result', result);
        } catch (error) {
          this.failedTaskCount++;
          this.emit('task-result', {
            id: task.id,
            success: false,
            error: error instanceof Error ? error.message : String(error),
          });
        } finally {
          this.activeTaskCount--;
          this.taskQueue.complete(task.id);
        }
      });
    }
  }
  
  private async executeTask(task: WorkerTask): Promise<WorkerResult> {
    const startTime = Date.now();
    
    try {
      let result: any;
      
      switch (task.type) {
        case 'classify_department':
          result = await this.classifyDepartment(task.data);
          break;
        case 'classify_category':
          result = await this.classifyCategory(task.data);
          break;
        case 'generate_embedding':
          result = await this.generateEmbedding(task.data);
          break;
        case 'batch_classify':
          result = await this.batchClassify(task.data);
          break;
        default:
          throw new Error(`Unknown task type: ${task.type}`);
      }
      
      return {
        id: task.id,
        success: true,
        result,
        processingTimeMs: Date.now() - startTime,
      };
    } catch (error) {
      return {
        id: task.id,
        success: false,
        error: error instanceof Error ? error.message : String(error),
        processingTimeMs: Date.now() - startTime,
      };
    }
  }
  
  private async classifyDepartment(data: { content: string }): Promise<any> {
    const { pythonMLBridge } = await import('./python-ml-bridge');
    return pythonMLBridge.classifyDepartment(data.content);
  }
  
  private async classifyCategory(data: { content: string }): Promise<any> {
    const { classifyCategoryHierarchy } = await import('./gemini');
    return classifyCategoryHierarchy(data.content);
  }
  
  private async generateEmbedding(data: { text: string }): Promise<any> {
    const { milvusVectorStore } = await import('./milvus-vector-store');
    return milvusVectorStore.embedText(data.text);
  }
  
  private async batchClassify(data: { petitions: Array<{ id: string; content: string }> }): Promise<BatchClassificationResult[]> {
    const { pythonMLBridge } = await import('./python-ml-bridge');
    const { classifyCategoryHierarchy } = await import('./gemini');
    
    const results: BatchClassificationResult[] = [];
    const batchLimit = pLimit(4);
    
    await Promise.all(
      data.petitions.map((petition) =>
        batchLimit(async () => {
          try {
            const [deptResult, categoryResult] = await Promise.all([
              pythonMLBridge.classifyDepartment(petition.content),
              Promise.resolve(classifyCategoryHierarchy(petition.content)),
            ]);
            
            results.push({
              id: petition.id,
              department: deptResult,
              category: categoryResult,
              success: true,
            });
          } catch (error) {
            results.push({
              id: petition.id,
              success: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        })
      )
    );
    
    return results;
  }
  
  async submitTask(task: WorkerTask): Promise<WorkerResult> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Task ${task.id} timed out after ${this.config.taskTimeout}ms`));
      }, this.config.taskTimeout);
      
      const handler = (result: WorkerResult) => {
        if (result.id === task.id) {
          clearTimeout(timeout);
          this.removeListener('task-result', handler);
          resolve(result);
        }
      };
      
      this.on('task-result', handler);
      this.taskQueue.enqueue(task);
    });
  }
  
  async submitBatch(tasks: WorkerTask[]): Promise<WorkerResult[]> {
    const results = await Promise.all(tasks.map(task => this.submitTask(task)));
    return results;
  }
  
  getStats() {
    return {
      config: this.config,
      queue: this.taskQueue.getStats(),
      active: this.activeTaskCount,
      completed: this.completedTaskCount,
      failed: this.failedTaskCount,
      avgProcessingTimeMs: this.completedTaskCount > 0 
        ? Math.round(this.totalProcessingTimeMs / this.completedTaskCount) 
        : 0,
      cpuCount: cpus().length,
    };
  }
  
  async shutdown(): Promise<void> {
    this.isShuttingDown = true;
    console.log('[worker-pool] Shutting down...');
    
    while (this.activeTaskCount > 0) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    
    console.log('[worker-pool] Shutdown complete');
  }
}

export const workerPool = new WorkerPool({
  maxWorkers: Math.max(2, Math.min(cpus().length - 1, 6)),
  batchSize: 50,
  embeddingBatchSize: 32,
  taskTimeout: 60000,
});

export async function processPetitionsBatch(
  petitions: Array<{ id: string; content: string; title: string }>,
  onProgress?: (progress: { current: number; total: number; percentage: number }) => void
): Promise<Array<{ id: string; department: any; category: any; success: boolean; error?: string }>> {
  const batchSize = 20;
  const results: Array<{ id: string; department: any; category: any; success: boolean; error?: string }> = [];
  const totalPetitions = petitions.length;
  
  console.log(`[worker-pool] Processing ${totalPetitions} petitions in batches of ${batchSize}`);
  
  for (let i = 0; i < petitions.length; i += batchSize) {
    const batch = petitions.slice(i, i + batchSize);
    
    const batchResults = await workerPool.submitTask({
      id: `batch-${Date.now()}-${i}`,
      type: 'batch_classify',
      data: { petitions: batch },
    });
    
    if (batchResults.success && Array.isArray(batchResults.result)) {
      results.push(...batchResults.result);
    } else {
      batch.forEach(p => {
        results.push({
          id: p.id,
          department: { department: '영업기획처', confidence: 0, collaborativeDepartments: [] },
          category: { petitionType: '기타', categoryMain: '기타', categorySub: '기타', categoryDetail: '기타' },
          success: false,
          error: batchResults.error || 'Batch processing failed',
        });
      });
    }
    
    if (onProgress) {
      onProgress({
        current: Math.min(i + batchSize, totalPetitions),
        total: totalPetitions,
        percentage: Math.round(((i + batchSize) / totalPetitions) * 100),
      });
    }
  }
  
  console.log(`[worker-pool] Completed processing ${results.length} petitions`);
  return results;
}

export function getWorkerPoolStats() {
  return workerPool.getStats();
}
