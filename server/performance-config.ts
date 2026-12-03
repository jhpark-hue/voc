import { cpus, freemem, totalmem } from 'os';

export interface PerformanceConfig {
  workerPool: {
    minWorkers: number;
    maxWorkers: number;
    taskTimeout: number;
    idleTimeout: number;
  };
  batchProcessing: {
    batchSize: number;
    concurrency: number;
    embeddingBatchSize: number;
    categoryBatchSize: number;
    progressInterval: number;
    yieldInterval: number;
  };
  pythonBridge: {
    maxConcurrentRequests: number;
    requestTimeout: number;
    healthCheckInterval: number;
    maxRestartAttempts: number;
  };
  memory: {
    maxHeapSize: number;
    gcInterval: number;
    cacheSize: number;
    milvusCacheSize: number;
  };
  system: {
    cpuCores: number;
    totalMemoryGB: number;
    tier: 'minimal' | 'standard' | 'high' | 'ultra';
  };
}

export type SystemTier = 'minimal' | 'standard' | 'high' | 'ultra';

function detectSystemTier(): { tier: SystemTier; cpuCores: number; totalMemoryGB: number } {
  const cpuCores = cpus().length;
  const totalMemoryGB = Math.round(totalmem() / (1024 * 1024 * 1024));
  
  let tier: SystemTier;
  if (cpuCores >= 8 && totalMemoryGB >= 24) {
    tier = 'ultra';       // 8Core/32GB+
  } else if (cpuCores >= 4 && totalMemoryGB >= 12) {
    tier = 'high';        // 4Core/16GB
  } else if (cpuCores >= 2 && totalMemoryGB >= 6) {
    tier = 'standard';    // 2Core/8GB
  } else {
    tier = 'minimal';     // 그 외
  }
  
  return { tier, cpuCores, totalMemoryGB };
}

const TIER_CONFIGS: Record<SystemTier, Omit<PerformanceConfig, 'system'>> = {
  minimal: {
    workerPool: { minWorkers: 1, maxWorkers: 2, taskTimeout: 90000, idleTimeout: 300000 },
    batchProcessing: { batchSize: 20, concurrency: 2, embeddingBatchSize: 8, categoryBatchSize: 5, progressInterval: 100, yieldInterval: 5 },
    pythonBridge: { maxConcurrentRequests: 2, requestTimeout: 15000, healthCheckInterval: 60000, maxRestartAttempts: 3 },
    memory: { maxHeapSize: 1536, gcInterval: 30000, cacheSize: 30, milvusCacheSize: 1024 },
  },
  standard: {
    workerPool: { minWorkers: 2, maxWorkers: 3, taskTimeout: 60000, idleTimeout: 300000 },
    batchProcessing: { batchSize: 30, concurrency: 3, embeddingBatchSize: 16, categoryBatchSize: 8, progressInterval: 100, yieldInterval: 8 },
    pythonBridge: { maxConcurrentRequests: 3, requestTimeout: 12000, healthCheckInterval: 60000, maxRestartAttempts: 3 },
    memory: { maxHeapSize: 2560, gcInterval: 45000, cacheSize: 60, milvusCacheSize: 2048 },
  },
  high: {
    workerPool: { minWorkers: 2, maxWorkers: 4, taskTimeout: 60000, idleTimeout: 300000 },
    batchProcessing: { batchSize: 50, concurrency: 4, embeddingBatchSize: 32, categoryBatchSize: 10, progressInterval: 100, yieldInterval: 10 },
    pythonBridge: { maxConcurrentRequests: 4, requestTimeout: 10000, healthCheckInterval: 60000, maxRestartAttempts: 3 },
    memory: { maxHeapSize: 3584, gcInterval: 60000, cacheSize: 100, milvusCacheSize: 4096 },
  },
  ultra: {
    workerPool: { minWorkers: 3, maxWorkers: 7, taskTimeout: 45000, idleTimeout: 300000 },
    batchProcessing: { batchSize: 80, concurrency: 6, embeddingBatchSize: 48, categoryBatchSize: 20, progressInterval: 100, yieldInterval: 15 },
    pythonBridge: { maxConcurrentRequests: 6, requestTimeout: 8000, healthCheckInterval: 60000, maxRestartAttempts: 3 },
    memory: { maxHeapSize: 6144, gcInterval: 90000, cacheSize: 200, milvusCacheSize: 8192 },
  },
};

function getDefaultConfig(): PerformanceConfig {
  const { tier, cpuCores, totalMemoryGB } = detectSystemTier();
  const tierConfig = TIER_CONFIGS[tier];
  
  return {
    ...tierConfig,
    system: { cpuCores, totalMemoryGB, tier },
  };
}

function getConfigFromEnv(): Partial<PerformanceConfig> {
  const config: Partial<PerformanceConfig> = {};
  
  if (process.env.BATCH_PROCESSING_CONCURRENCY) {
    config.batchProcessing = {
      ...getDefaultConfig().batchProcessing,
      concurrency: parseInt(process.env.BATCH_PROCESSING_CONCURRENCY, 10),
    };
  }
  
  if (process.env.BATCH_SIZE) {
    config.batchProcessing = {
      ...(config.batchProcessing || getDefaultConfig().batchProcessing),
      batchSize: parseInt(process.env.BATCH_SIZE, 10),
    };
  }
  
  if (process.env.EMBEDDING_BATCH_SIZE) {
    config.batchProcessing = {
      ...(config.batchProcessing || getDefaultConfig().batchProcessing),
      embeddingBatchSize: parseInt(process.env.EMBEDDING_BATCH_SIZE, 10),
    };
  }
  
  return config;
}

export function getPerformanceConfig(): PerformanceConfig {
  const defaultConfig = getDefaultConfig();
  const envConfig = getConfigFromEnv();
  
  return {
    ...defaultConfig,
    ...envConfig,
    workerPool: {
      ...defaultConfig.workerPool,
      ...(envConfig.workerPool || {}),
    },
    batchProcessing: {
      ...defaultConfig.batchProcessing,
      ...(envConfig.batchProcessing || {}),
    },
    pythonBridge: {
      ...defaultConfig.pythonBridge,
      ...(envConfig.pythonBridge || {}),
    },
    memory: {
      ...defaultConfig.memory,
      ...(envConfig.memory || {}),
    },
  };
}

export function logPerformanceConfig(): void {
  const config = getPerformanceConfig();
  
  console.log('[performance] System detected:');
  console.log(`  CPUs: ${config.system.cpuCores}`);
  console.log(`  RAM: ${config.system.totalMemoryGB}GB`);
  console.log(`  Tier: ${config.system.tier.toUpperCase()}`);
  console.log('[performance] Configuration:');
  console.log(`  Worker Pool: ${config.workerPool.minWorkers}-${config.workerPool.maxWorkers} workers`);
  console.log(`  Batch Size: ${config.batchProcessing.batchSize}`);
  console.log(`  Concurrency: ${config.batchProcessing.concurrency}`);
  console.log(`  ML Bridge Concurrency: ${config.pythonBridge.maxConcurrentRequests}`);
  console.log(`  Embedding Batch: ${config.batchProcessing.embeddingBatchSize}`);
  console.log(`  Category Batch: ${config.batchProcessing.categoryBatchSize}`);
  console.log(`  Node Heap: ${config.memory.maxHeapSize}MB`);
  console.log(`  Milvus Cache: ${config.memory.milvusCacheSize}MB`);
}

export function generateEnvConfig(): Record<string, string> {
  const config = getPerformanceConfig();
  
  return {
    BATCH_PROCESSING_CONCURRENCY: String(config.batchProcessing.concurrency),
    BATCH_SIZE: String(config.batchProcessing.batchSize),
    EMBEDDING_BATCH_SIZE: String(config.batchProcessing.embeddingBatchSize),
    CATEGORY_BATCH_SIZE: String(config.batchProcessing.categoryBatchSize),
    ML_BRIDGE_CONCURRENCY: String(config.pythonBridge.maxConcurrentRequests),
    NODE_HEAP_SIZE: String(config.memory.maxHeapSize),
    MILVUS_CACHE_SIZE: String(config.memory.milvusCacheSize),
    SYSTEM_TIER: config.system.tier,
    CPU_CORES: String(config.system.cpuCores),
    TOTAL_MEMORY_GB: String(config.system.totalMemoryGB),
  };
}

export { detectSystemTier };
export const performanceConfig = getPerformanceConfig();
