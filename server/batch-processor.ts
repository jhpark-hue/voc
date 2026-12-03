import pLimit from 'p-limit';
import { EventEmitter } from 'events';
import { pythonMLBridge } from './python-ml-bridge';
import { classifyCategoryHierarchy } from './gemini';
import { storage } from './storage';
import { insertPetitionSchema } from '@shared/schema';
import { performanceConfig } from './performance-config';

export interface BatchProcessingConfig {
  batchSize: number;
  concurrency: number;
  categoryBatchSize: number;
  progressInterval: number;
  yieldInterval: number;
}

const DEFAULT_CONFIG: BatchProcessingConfig = {
  batchSize: performanceConfig.batchProcessing.batchSize,
  concurrency: performanceConfig.batchProcessing.concurrency,
  categoryBatchSize: performanceConfig.batchProcessing.categoryBatchSize,
  progressInterval: performanceConfig.batchProcessing.progressInterval,
  yieldInterval: performanceConfig.batchProcessing.yieldInterval,
};

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

export interface ProcessingProgress {
  phase: 'parsing' | 'classifying' | 'saving' | 'complete' | 'error';
  current: number;
  total: number;
  percentage: number;
  stage: string;
  eta?: number;
  speed?: number;
}

export interface BatchResult {
  success: boolean;
  created: number;
  failed: number;
  errors: Array<{ index: number; title: string; error: string }>;
  processingTimeMs: number;
}

class BatchProcessor extends EventEmitter {
  private config: BatchProcessingConfig;
  private isProcessing = false;
  private processedCount = 0;
  private startTime = 0;
  
  constructor(config: Partial<BatchProcessingConfig> = {}) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
  }
  
  private emitProgress(progress: ProcessingProgress): void {
    this.emit('progress', progress);
  }
  
  async processPetitions(
    csvPetitions: Array<{ 민원제목?: string; 민원내용?: string; [key: string]: any }>,
    onProgress?: (progress: ProcessingProgress) => void
  ): Promise<BatchResult> {
    if (this.isProcessing) {
      throw new Error('Batch processing already in progress');
    }
    
    this.isProcessing = true;
    this.processedCount = 0;
    this.startTime = Date.now();
    
    const createdPetitions: any[] = [];
    const errors: Array<{ index: number; title: string; error: string }> = [];
    const totalPetitions = csvPetitions.length;
    
    const progressCallback = onProgress || ((p: ProcessingProgress) => this.emitProgress(p));
    
    console.log(`[batch-processor] Starting batch processing of ${totalPetitions} petitions`);
    
    try {
      progressCallback({
        phase: 'parsing',
        current: 0,
        total: totalPetitions,
        percentage: 0,
        stage: '데이터 파싱 중...',
      });
      
      await pythonMLBridge.initialize().catch(err => {
        console.warn('[batch-processor] ML Bridge initialization failed, using fallback:', err.message);
      });
      
      const concurrencyLimit = pLimit(this.config.concurrency);
      
      // 진행률 계산: 분류(40%) + 저장(60%)
      const CLASSIFY_WEIGHT = 0.4;
      const SAVE_WEIGHT = 0.6;
      let classifiedCount = 0;
      
      for (let batchStart = 0; batchStart < totalPetitions; batchStart += this.config.batchSize) {
        const batchEnd = Math.min(batchStart + this.config.batchSize, totalPetitions);
        const batch = csvPetitions.slice(batchStart, batchEnd);
        
        // 부서 분류 시작 - 현재 배치까지 분류된 건수 기준
        const classifyProgress = Math.round((classifiedCount / totalPetitions) * CLASSIFY_WEIGHT * 100);
        progressCallback({
          phase: 'classifying',
          current: classifiedCount,
          total: totalPetitions,
          percentage: classifyProgress,
          stage: `AI 부서 분류 중... (${classifiedCount}/${totalPetitions})`,
          speed: this.calculateSpeed(),
          eta: this.calculateETA(classifiedCount, totalPetitions),
        });
        
        const batchContents = batch.map(p => p.민원내용 || '');
        let departmentResults: Array<{
          department: string;
          confidence: number;
          collaborativeDepartments: string[];
        }>;
        
        try {
          departmentResults = await pythonMLBridge.batchClassifyDepartments(batchContents);
        } catch (error) {
          console.warn('[batch-processor] ML Bridge classification failed, using fallback');
          departmentResults = batchContents.map(() => ({
            department: '영업기획처',
            confidence: 0,
            collaborativeDepartments: [],
          }));
        }
        
        // 배치 분류 완료 - classifiedCount 업데이트
        classifiedCount = batchEnd;
        
        await yieldToEventLoop();
        
        // 분류 코드 분류
        const categoryResults: Array<{ petitionType: string; categoryMain: string; categorySub: string; categoryDetail: string }> = [];
        
        for (let i = 0; i < batch.length; i++) {
          const petition = batch[i];
          try {
            categoryResults.push(classifyCategoryHierarchy(petition.민원내용 || ''));
          } catch {
            categoryResults.push({
              petitionType: '기타',
              categoryMain: '기타',
              categorySub: '기타',
              categoryDetail: '기타',
            });
          }
          
          if (i % this.config.yieldInterval === 0) {
            await yieldToEventLoop();
          }
        }
        
        // 데이터베이스 저장
        for (let idx = 0; idx < batch.length; idx++) {
          const csvPetition = batch[idx];
          const globalIdx = batchStart + idx;
          
          try {
            const deptResult = departmentResults[idx] || {
              department: '영업기획처',
              confidence: 0,
              collaborativeDepartments: [],
            };
            const categoryResult = categoryResults[idx];
            
            const petitionData = {
              name: 'CSV 신청자',
              contact: '000-0000-0000',
              title: csvPetition.민원제목 || `민원 ${globalIdx + 1}`,
              content: csvPetition.민원내용 || '',
              category: categoryResult.petitionType,
              categoryMain: categoryResult.categoryMain,
              categorySub: categoryResult.categorySub,
              categoryDetail: categoryResult.categoryDetail,
              department: deptResult.department,
              collaborativeDepartments: deptResult.collaborativeDepartments,
              status: '처리중',
            };
            
            const validatedData = insertPetitionSchema.parse(petitionData);
            const petition = await storage.createPetition(validatedData);
            createdPetitions.push(petition);
            this.processedCount++;
            
            // 진행률 업데이트 (실제 저장 완료된 건수 기준, 가중치 적용)
            if (this.processedCount % 10 === 0 || this.processedCount === totalPetitions) {
              // 분류 40% 완료 + 저장 진행률 (60%의 비율)
              const saveProgress = Math.round(
                (CLASSIFY_WEIGHT * 100) + 
                ((this.processedCount / totalPetitions) * SAVE_WEIGHT * 100)
              );
              progressCallback({
                phase: 'saving',
                current: this.processedCount,
                total: totalPetitions,
                percentage: saveProgress,
                stage: `저장 중... (${this.processedCount}/${totalPetitions})`,
                speed: this.calculateSpeed(),
                eta: this.calculateETA(this.processedCount, totalPetitions),
              });
            }
            
          } catch (error) {
            errors.push({
              index: globalIdx + 1,
              title: csvPetition.민원제목 || `민원 ${globalIdx + 1}`,
              error: error instanceof Error ? error.message : '알 수 없는 오류',
            });
          }
          
          if (idx % this.config.yieldInterval === 0) {
            await yieldToEventLoop();
          }
        }
        
        await yieldToEventLoop();
      }
      
      const processingTimeMs = Date.now() - this.startTime;
      
      progressCallback({
        phase: 'complete',
        current: totalPetitions,
        total: totalPetitions,
        percentage: 100,
        stage: `처리 완료! (${createdPetitions.length}건 저장, ${errors.length}건 실패)`,
        speed: this.calculateSpeed(),
      });
      
      console.log(`[batch-processor] Completed: ${createdPetitions.length} created, ${errors.length} failed in ${processingTimeMs}ms`);
      
      return {
        success: true,
        created: createdPetitions.length,
        failed: errors.length,
        errors,
        processingTimeMs,
      };
      
    } catch (error) {
      console.error('[batch-processor] Fatal error:', error);
      
      progressCallback({
        phase: 'error',
        current: this.processedCount,
        total: totalPetitions,
        percentage: Math.round((this.processedCount / totalPetitions) * 100),
        stage: `오류 발생: ${error instanceof Error ? error.message : '알 수 없는 오류'}`,
      });
      
      return {
        success: false,
        created: createdPetitions.length,
        failed: errors.length + (totalPetitions - this.processedCount),
        errors,
        processingTimeMs: Date.now() - this.startTime,
      };
      
    } finally {
      this.isProcessing = false;
    }
  }
  
  private calculateSpeed(): number {
    const elapsedSeconds = (Date.now() - this.startTime) / 1000;
    return elapsedSeconds > 0 ? Math.round(this.processedCount / elapsedSeconds) : 0;
  }
  
  private calculateETA(current: number, total: number): number {
    const speed = this.calculateSpeed();
    if (speed === 0) return 0;
    return Math.round((total - current) / speed);
  }
  
  getStatus() {
    return {
      isProcessing: this.isProcessing,
      processedCount: this.processedCount,
      elapsedMs: this.isProcessing ? Date.now() - this.startTime : 0,
      speed: this.calculateSpeed(),
    };
  }
}

export const batchProcessor = new BatchProcessor({
  batchSize: 50,
  concurrency: 4,
  categoryBatchSize: 10,
});

export async function processPetitionsBatchOptimized(
  csvPetitions: Array<{ 민원제목?: string; 민원내용?: string; [key: string]: any }>,
  onProgress?: (progress: ProcessingProgress) => void
): Promise<BatchResult> {
  return batchProcessor.processPetitions(csvPetitions, onProgress);
}
