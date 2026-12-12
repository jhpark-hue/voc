import { lstmTrainingReadiness } from "./ml-readiness";
import { registerPetitionResponseRoutes } from "./petition-response-routes";
import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer } from "ws";
import { storage } from "./storage";
import { sql as dbSql } from "./db";
import { trainingProgressBroadcaster } from "./training-progress";
import { subscribeToJob, getJob, getActiveJobs } from "./import-jobs";
import { generatePetitionTitle, classifyDepartment, classifyCategoryHierarchy, generatePetitionResponse } from "./gemini";
import { insertPetitionSchema, insertResponseSchema, insertLanguageModelSchema, insertUserSchema, insertApprovalLineSchema, insertDepartmentChangeHistorySchema, insertDeadlineExtensionSchema, insertUserSignatureSchema, insertApprovalHistorySchema } from "@shared/schema";
import { getVectorStoreStats, reloadVectorData, searchSimilarPetitions, clearVectorData } from "./milvus-api";
import { milvusVectorStore, getDepartmentRecommendation } from "./milvus-vector-store";
import { getDepartmentRecommendationML } from "./ml-classifier";
import { generatePetitionStatistics } from "./statistics";
import { vocAnalyzeService, type VocAnalysisRequest } from "./voc-analyze-api";
import aiAnalyticsRouter from "./ai-analytics-api";
import benchmarkRouter from "./benchmark-api";
import { handleAdminLogin, handleEmbeddingModelTraining, handleDepartmentClassificationAccuracy, handleTrainingDataUpload, handleAnswerKeyUpload, handleAnswerKeyEvaluation, handleMeasureAccuracy, handleGetAccuracyHistory, handleExportTrainingData, handlePretrainFromDataset, handleVocDataImport, handleVocTrainingStats, handleResponseQualityMeasurement, handleVocEmbeddingTraining, handleGetVocTrainingStats, trainingDataUploadMiddleware, answerKeyUploadMiddleware } from "./admin-api";
import { setupIntegrationAPI } from "./integration-api";
import { setupOutlierDetectionAPI, setupSatisfactionAPI } from "./outlier-detection";
import { registerLicenseRoutes } from "./license-routes";
import { createAiccRouter } from "./aicc-routes";
import callCenterRouter from "./call-center-routes";
import { getWebSocketServer, initializeChatWebSocket } from "./websocket";
import { 
  uploadMiddleware, 
  parquetUploadMiddleware,
  csvUploadMiddleware,
  handleRagDataUpload, 
  handleGetRagData, 
  handleGetRagDataByDepartment, 
  handleDeleteRagData,
  handleVocParquetImport,
  handleVocCsvImport,
  handleLocalVocImport
} from "./rag-api";
import { z } from "zod";
import { generateWordCloud, getWordCloudFromCache, saveWordCloudToCache } from "./wordcloud-service";
import { wordCloudResponseSchema } from "@shared/schema";
import passport from "passport";
import type { User, Petition, DeadlineExtension } from "@shared/schema";
import { requireAuth, requireRole } from "./middleware";
import * as fs from "fs";
import * as path from "path";
import { executeDepartmentChange } from "./department-change-scheduler";
import { processPetitionsBatchOptimized, batchProcessor, type ProcessingProgress } from "./batch-processor";
import { getWorkerPoolStats } from "./worker-pool";
import { pythonMLBridge } from "./python-ml-bridge";

// Concurrency-safe file writer queue
class FileWriterQueue {
  private queue: Array<{ filePath: string; content: string; resolve: () => void; reject: (error: Error) => void }> = [];
  private processing = false;

  async append(filePath: string, content: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.queue.push({ filePath, content, resolve, reject });
      this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.queue.length === 0) {
      return;
    }

    this.processing = true;

    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      try {
        await fs.promises.appendFile(task.filePath, task.content, 'utf-8');
        task.resolve();
      } catch (error) {
        task.reject(error instanceof Error ? error : new Error('Unknown error'));
      }
    }

    this.processing = false;
  }
}

const fileWriterQueue = new FileWriterQueue();

// Auto-labeling: Create training data when petition is completed (feedback-driven)
async function autoGenerateTrainingData(petition: Petition): Promise<void> {
  try {
    // Check if response exists for this petition
    const response = await storage.getResponseByPetitionId(petition.id);
    if (!response) {
      console.log(`[Auto-labeling] No response found for petition ${petition.id}, skipping`);
      return;
    }

    // REQUIREMENT: Explicit user feedback required (사용자 피드백 기반)
    const petitionFeedback = await storage.getFeedbackByPetitionId(petition.id);
    
    if (!petitionFeedback) {
      console.log(`[Auto-labeling] No feedback found for petition ${petition.id}, skipping (explicit feedback required)`);
      return;
    }

    // Only save if feedback is explicitly approved for training
    if (petitionFeedback.usedForTraining !== "approved") {
      console.log(`[Auto-labeling] Petition ${petition.id} feedback not approved (status: ${petitionFeedback.usedForTraining}), skipping`);
      return;
    }

    // Create training data in JSON format
    const trainingRecord = {
      title: petition.title,
      content: petition.content,
      department: petition.department,
      collaborativeDepartments: petition.collaborativeDepartments || [],
      category: petition.category,
      petitionNumber: petition.petitionNumber,
      feedbackType: petitionFeedback.feedbackType,
      usedForTraining: petitionFeedback.usedForTraining,
      createdAt: new Date().toISOString(),
      source: "auto_labeled"
    };

    // Ensure upload directory exists
    const uploadDir = path.join(process.cwd(), "data", "uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    // Use a stable aggregated JSONL file (one file per day)
    const today = new Date().toISOString().split('T')[0];
    const filename = `auto_training_${today}.jsonl`;
    const filePath = path.join(uploadDir, filename);

    // Append to JSON Lines file using concurrency-safe queue
    try {
      const jsonLine = JSON.stringify(trainingRecord) + '\n';
      await fileWriterQueue.append(filePath, jsonLine);
    } catch (fsError) {
      console.error(`[Auto-labeling] File write error for ${filePath}:`, fsError);
      throw new Error(`Failed to write training data: ${fsError instanceof Error ? fsError.message : 'Unknown error'}`);
    }

    // Create or update training dataset record using targeted lookup
    const existingDataset = await storage.getTrainingDatasetByPath(filePath);

    if (existingDataset) {
      // Update existing dataset record count
      const currentCount = parseInt(existingDataset.recordCount) || 0;
      await storage.updateTrainingDataset(existingDataset.id, {
        recordCount: (currentCount + 1).toString(),
        updatedAt: new Date()
      });
      console.log(`[Auto-labeling] Updated dataset ${existingDataset.id}, count: ${currentCount} → ${currentCount + 1}`);
    } else {
      // Create new training dataset record
      await storage.createTrainingDataset({
        name: `자동 라벨링 데이터 ${new Date().toLocaleString('ko-KR')}`,
        description: `민원 처리 완료 시 자동 생성 (명시적 피드백 기반)`,
        fileType: 'json',
        filePath,
        recordCount: '1',
        status: 'uploaded'
      });
      console.log(`[Auto-labeling] Created new dataset: ${filename}`);
    }

    console.log(`[Auto-labeling] ✓ Training data saved: ${filename}, Department: ${petition.department}, Feedback: ${petitionFeedback.feedbackType}`);
  } catch (error) {
    console.error('[Auto-labeling] Error creating training data:', error);
    throw error;
  }
}

const routeConnectionClosers = new WeakMap<Server, () => void>();
export function closeRouteConnections(server: Server) {
  routeConnectionClosers.get(server)?.();
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth routes
  app.post("/api/auth/login", (req, res, next) => {
    passport.authenticate("local", (err: any, user: User | false, info: any) => {
      if (err) {
        return res.status(500).json({ message: "로그인 처리 중 오류가 발생했습니다." });
      }
      if (!user) {
        return res.status(401).json({ message: info?.message || "로그인에 실패했습니다." });
      }
      // Regenerate session to prevent session fixation attacks
      req.session.regenerate((err) => {
        if (err) {
          return res.status(500).json({ message: "세션 생성 중 오류가 발생했습니다." });
        }
        req.logIn(user, (err) => {
          if (err) {
            return res.status(500).json({ message: "세션 생성 중 오류가 발생했습니다." });
          }
          // Don't send password to client
          const { password, ...userWithoutPassword } = user;
          return res.json({ user: userWithoutPassword });
        });
      });
    })(req, res, next);
  });

  app.post("/api/auth/logout", (req, res) => {
    req.logout((err) => {
      if (err) {
        return res.status(500).json({ message: "로그아웃 처리 중 오류가 발생했습니다." });
      }
      req.session.destroy((err) => {
        if (err) {
          return res.status(500).json({ message: "세션 삭제 중 오류가 발생했습니다." });
        }
        res.clearCookie('connect.sid');
        res.json({ message: "로그아웃되었습니다." });
      });
    });
  });

  app.get("/api/auth/me", (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "인증되지 않았습니다." });
    }
    const user = req.user as User;
    const { password, ...userWithoutPassword } = user;
    res.json({ user: userWithoutPassword });
  });

  // Get pending petitions count for D-N days (department users only)
  app.get("/api/petitions/pending-count", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const daysThreshold = parseInt(req.query.daysThreshold as string) || 3;
      
      if (user.role !== "department" || !user.department) {
        return res.status(403).json({ message: "부서 사용자만 접근할 수 있습니다." });
      }
      
      const count = await storage.getPendingPetitionsCount(user.department, daysThreshold);
      res.json({ count, daysThreshold, department: user.department });
    } catch (error) {
      console.error("Failed to get pending petitions count:", error);
      res.status(500).json({ message: "미처리 민원 건수 조회에 실패했습니다." });
    }
  });

  // Get all petitions (with department filtering for department users)
  app.get("/api/petitions", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      let petitions = await storage.getAllPetitions();
      
      // 어드민 외 계정: 담당 부서로 배정된 '처리중' 민원만 노출
      if ((user.role === "department" || user.role === "approver") && user.department) {
        console.log(`[민원 목록 조회] ${user.role}: ${user.username}, 담당 부서: ${user.department}, 전체 민원: ${petitions.length}개`);
        petitions = petitions.filter(
          (p) =>
            (p.department === user.department ||
              p.collaborativeDepartments?.includes(user.department!)) &&
            (p.status === "처리중" || p.status === "완료")
        );
        console.log(`[민원 목록 필터링] 필터링 후: ${petitions.length}개`);
      } else {
        console.log(`[민원 목록 조회] 관리자: ${user.username}, 전체 민원: ${petitions.length}개`);
      }
      
      res.json(petitions);
    } catch (error) {
      res.status(500).json({ message: "문의 목록을 가져오는데 실패했습니다." });
    }
  });

  // Get petition by ID (with department access check)
  app.get("/api/petitions/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const petition = await storage.getPetition(req.params.id);
      
      if (!petition) {
        return res.status(404).json({ message: "문의를 찾을 수 없습니다." });
      }
      
      // Check department access
      if (user.role === "department" && user.department) {
        const hasAccess = petition.department === user.department || 
                         petition.collaborativeDepartments?.includes(user.department);
        if (!hasAccess) {
          return res.status(403).json({ message: "이 민원에 대한 접근 권한이 없습니다." });
        }
      }
      
      res.json(petition);
    } catch (error) {
      res.status(500).json({ message: "문의를 가져오는데 실패했습니다." });
    }
  });

  // Create new petition
  app.post("/api/petitions", requireAuth, async (req, res) => {
    
    try {
      const validatedData = insertPetitionSchema.parse(req.body);
      
      // Generate title if not provided
      if (!validatedData.title && validatedData.content) {
        try {
          validatedData.title = await generatePetitionTitle(validatedData.content);
        } catch (error) {
          console.error("Title generation failed:", error);
          validatedData.title = "문의 제목";
        }
      }
      
      // ML-based department classification with collaborative departments if not provided
      if (!validatedData.department || validatedData.department.trim() === '') {
        try {
          const departmentRecommendation = await getDepartmentRecommendationML(validatedData.content);
          validatedData.department = departmentRecommendation.department;
          validatedData.collaborativeDepartments = departmentRecommendation.collaborativeDepartments || [];
          console.log(`ML 분류: ${departmentRecommendation.department} (신뢰도: ${(departmentRecommendation.confidence * 100).toFixed(1)}%)`);
        } catch (error) {
          console.error("ML department classification failed:", error);
          validatedData.department = "영업기획처"; // Default fallback department
          validatedData.collaborativeDepartments = [];
        }
      } else {
        console.log(`[민원 생성] 사용자 지정 부서: ${validatedData.department}`);
      }

      // Category classification (petition type + main/sub/detail categories)
      if (!validatedData.category || validatedData.category === '일반민원') {
        try {
          const categoryClassification = classifyCategoryHierarchy(validatedData.content);
          validatedData.category = categoryClassification.petitionType;
          validatedData.categoryMain = categoryClassification.categoryMain;
          validatedData.categorySub = categoryClassification.categorySub;
          validatedData.categoryDetail = categoryClassification.categoryDetail;
          console.log(`카테고리 분류: ${categoryClassification.petitionType} > ${categoryClassification.categoryMain} > ${categoryClassification.categorySub} (신뢰도: ${(categoryClassification.confidence * 100).toFixed(1)}%)`);
        } catch (error) {
          console.error("Category classification failed:", error);
          validatedData.category = "기타";
          validatedData.categoryMain = "기타";
          validatedData.categorySub = "기타";
          validatedData.categoryDetail = "기타";
        }
      }
      
      const petition = await storage.createPetition(validatedData);
      console.log(`[민원 생성 완료] ID: ${petition.id}, 부서: ${petition.department}, 협의부서: ${JSON.stringify(petition.collaborativeDepartments || [])}, 상태: ${petition.status}`);
      res.status(201).json(petition);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "입력 데이터가 올바르지 않습니다.", errors: error.errors });
      }
      console.error("Petition creation failed:", error);
      res.status(500).json({ message: "문의 생성에 실패했습니다." });
    }
  });

  // Clear all petitions (admin only)
  app.delete("/api/petitions", requireRole("admin"), async (req, res) => {
    try {
      await storage.clearAllPetitions();
      res.json({ message: "모든 민원 데이터가 삭제되었습니다." });
    } catch (error) {
      console.error("Clear all petitions failed:", error);
      res.status(500).json({ message: "민원 데이터 삭제에 실패했습니다." });
    }
  });

  // Clear all admin data (training datasets, answer keys, language models, feedbacks, integrations) (admin only)
  app.delete("/api/admin/clear-all", requireRole("admin"), async (req, res) => {
    try {
      await storage.clearAllAdminData();
      res.json({ message: "모든 관리자 데이터가 초기화되었습니다." });
    } catch (error) {
      console.error("Clear all admin data failed:", error);
      res.status(500).json({ message: "관리자 데이터 초기화에 실패했습니다." });
    }
  });

  // Clear all petition statuses (reset to empty) (admin only)
  app.patch("/api/petitions/clear-status", requireRole("admin"), async (req, res) => {
    try {
      const allPetitions = await storage.getAllPetitions();
      let updatedCount = 0;
      
      for (const petition of allPetitions) {
        if (petition.status === "접수") {
          await storage.updatePetition(petition.id, { status: "" });
          updatedCount++;
        }
      }
      
      res.json({ 
        message: `${updatedCount}건의 민원 접수가 취소되었습니다.`,
        count: updatedCount 
      });
    } catch (error) {
      console.error("Clear petition statuses failed:", error);
      res.status(500).json({ message: "민원 접수 취소에 실패했습니다." });
    }
  });

  // 일괄 임포트된 '신청' 상태 민원을 '처리중'으로 전환 (admin 전용)
  app.patch("/api/admin/petitions/activate-bulk", requireRole("admin"), async (req, res) => {
    try {
      const allPetitions = await storage.getAllPetitions();
      let updatedCount = 0;
      const BATCH = 200;

      for (let i = 0; i < allPetitions.length; i += BATCH) {
        const chunk = allPetitions.slice(i, i + BATCH);
        await Promise.all(
          chunk
            .filter(p => p.status === "신청")
            .map(p => {
              updatedCount++;
              return storage.updatePetition(p.id, { status: "처리중" });
            })
        );
      }

      console.log(`[activate-bulk] '신청' → '처리중' 전환 완료: ${updatedCount}건`);
      res.json({
        message: `${updatedCount.toLocaleString()}건의 민원이 '처리중' 상태로 전환되었습니다.`,
        count: updatedCount,
      });
    } catch (error) {
      console.error("[activate-bulk] 오류:", error);
      res.status(500).json({ message: "상태 전환에 실패했습니다." });
    }
  });

  // Bulk create petitions from CSV (requires authentication)
  app.post("/api/petitions/bulk", requireAuth, async (req, res) => {
    try {
      const { petitions: csvPetitions } = req.body;
      
      if (!Array.isArray(csvPetitions) || csvPetitions.length === 0) {
        return res.status(400).json({ message: "민원 데이터가 올바르지 않습니다." });
      }

      const createdPetitions = [];
      const errors = [];
      
      for (let i = 0; i < csvPetitions.length; i++) {
        const csvPetition = csvPetitions[i];
        
        try {
          // Convert CSV format to petition format
          const petitionData = {
            name: "CSV 신청자",
            contact: "000-0000-0000", 
            title: csvPetition.민원제목 || `민원 ${i + 1}`,
            content: csvPetition.민원내용 || '',
            category: "일반민원",
            status: "접수", // 신규 민원 기본 상태: 접수
            // department will be auto-classified by AI
          };
          
          const validatedData = insertPetitionSchema.parse(petitionData);
          
          // ML-based department classification with collaborative departments
          try {
            const departmentRecommendation = await getDepartmentRecommendationML(validatedData.content);
            validatedData.department = departmentRecommendation.department;
            validatedData.collaborativeDepartments = departmentRecommendation.collaborativeDepartments || [];
          } catch (error) {
            console.error(`ML department classification failed for petition ${i + 1}:`, error);
            validatedData.department = "영업기획처"; // Default fallback department
            validatedData.collaborativeDepartments = [];
          }

          // Category classification
          try {
            const categoryClassification = classifyCategoryHierarchy(validatedData.content);
            validatedData.category = categoryClassification.petitionType;
            validatedData.categoryMain = categoryClassification.categoryMain;
            validatedData.categorySub = categoryClassification.categorySub;
            validatedData.categoryDetail = categoryClassification.categoryDetail;
          } catch (error) {
            console.error(`Category classification failed for petition ${i + 1}:`, error);
            validatedData.category = "기타";
            validatedData.categoryMain = "기타";
            validatedData.categorySub = "기타";
            validatedData.categoryDetail = "기타";
          }
          
          const petition = await storage.createPetition(validatedData);
          createdPetitions.push(petition);
          
        } catch (error) {
          console.error(`Failed to create petition ${i + 1}:`, error);
          errors.push({
            index: i + 1,
            title: csvPetition.민원제목,
            error: error instanceof Error ? error.message : "알 수 없는 오류"
          });
        }
      }
      
      res.status(201).json({
        message: `${createdPetitions.length}개의 민원이 성공적으로 신청되었습니다.`,
        created: createdPetitions.length,
        failed: errors.length,
        errors: errors,
        petitions: createdPetitions
      });
      
    } catch (error) {
      console.error("Bulk petition creation failed:", error);
      res.status(500).json({ message: "민원 일괄 신청에 실패했습니다." });
    }
  });

  // Bulk create petitions with real-time progress via Server-Sent Events (Optimized with batch processing)
  app.post("/api/petitions/bulk-stream", async (req, res) => {
    try {
      const { petitions: csvPetitions } = req.body;
      
      if (!Array.isArray(csvPetitions) || csvPetitions.length === 0) {
        return res.status(400).json({ message: "민원 데이터가 올바르지 않습니다." });
      }

      // Set up Server-Sent Events
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Cache-Control'
      });

      const sendProgress = (data: any) => {
        try {
          res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch (e) {
          console.error('[bulk-stream] Failed to send progress:', e);
        }
      };

      console.log(`[bulk-stream] Starting optimized batch processing for ${csvPetitions.length} petitions`);
      
      // Send initial progress
      sendProgress({
        type: 'progress',
        current: 0,
        total: csvPetitions.length,
        percentage: 0,
        stage: '멀티 CPU 배치 처리 시작...'
      });
      
      // Use optimized batch processor
      const result = await processPetitionsBatchOptimized(
        csvPetitions,
        (progress: ProcessingProgress) => {
          sendProgress({
            type: 'progress',
            current: progress.current,
            total: progress.total,
            percentage: progress.percentage,
            stage: progress.stage,
            speed: progress.speed,
            eta: progress.eta,
            phase: progress.phase,
          });
        }
      );
      
      // Send completion
      sendProgress({
        type: 'complete',
        message: `${result.created}개의 민원이 성공적으로 신청되었습니다.`,
        created: result.created,
        failed: result.failed,
        errors: result.errors,
        percentage: 100,
        stage: '신청 완료!',
        processingTimeMs: result.processingTimeMs,
      });
      
      console.log(`[bulk-stream] Batch processing completed: ${result.created} created, ${result.failed} failed in ${result.processingTimeMs}ms`);
      
      res.end();
      
    } catch (error) {
      console.error("Bulk petition creation failed:", error);
      res.write(`data: ${JSON.stringify({
        type: 'error',
        message: '민원 일괄 신청에 실패했습니다.',
        error: error instanceof Error ? error.message : '알 수 없는 오류'
      })}\n\n`);
      res.end();
    }
  });

  // Get batch processing status (for monitoring)
  app.get("/api/admin/batch-status", requireRole("admin"), async (req, res) => {
    try {
      const status = {
        batchProcessor: batchProcessor.getStatus(),
        workerPool: getWorkerPoolStats(),
        pythonBridge: pythonMLBridge.getStats(),
      };
      res.json(status);
    } catch (error) {
      console.error("Failed to get batch status:", error);
      res.status(500).json({ message: "상태 조회에 실패했습니다." });
    }
  });

  // Get integration monitoring status (AICC, Language Models, Vector DB)
  app.get("/api/admin/integration-status", requireRole("admin"), async (req, res) => {
    try {
      // AICC Settings Status
      const aiccSettings = await storage.getAllAiccSettings();
      const realTimeChatSetting = aiccSettings.find((s: any) => s.featureName === 'realtime_chat');
      const sttSetting = aiccSettings.find((s: any) => s.featureName === 'stt');
      const ttsSetting = aiccSettings.find((s: any) => s.featureName === 'tts');

      // Language Models Status
      const languageModels = await storage.getAllLanguageModels();
      const localLLM = languageModels.find((m: any) => m.type === 'local') || null;
      const geminiModel = languageModels.find((m: any) => m.type === 'gemini') || null;
      const ollamaModel = languageModels.find((m: any) => m.type === 'ollama') || null;
      
      // 폐쇄망 오프라인 LLM 상태 확인
      const hasVLLMHost = !!process.env.VLLM_HOST;
      const hasOllamaHost = !!process.env.OLLAMA_HOST;
      
      // Vector Database Status
      const vectorStats = milvusVectorStore.getStats();
      const milvusStatus = {
        connected: vectorStats.connected || false,
        fallbackMode: vectorStats.fallbackMode || false,
        vectorCount: vectorStats.vectorCount || 0,
        collectionName: vectorStats.collectionName || 'petition_vectors',
      };

      // Python ML Bridge Status
      const pythonBridgeStats = pythonMLBridge.getStats();

      // Active Chat Sessions
      const activeSessions = await storage.getActiveChatSessions();

      // Helper to check if AICC feature is enabled
      const isAiccEnabled = (setting: any) => setting?.isEnabled === 'true' || setting?.isEnabled === true;

      res.json({
        aicc: {
          realTimeChat: {
            enabled: isAiccEnabled(realTimeChatSetting),
            status: isAiccEnabled(realTimeChatSetting) ? 'active' : 'inactive',
            activeSessions: activeSessions.length,
          },
          stt: {
            enabled: isAiccEnabled(sttSetting),
            status: isAiccEnabled(sttSetting) ? 'active' : 'inactive',
            modelPath: sttSetting?.config?.modelPath || 'vosk-model-small-ko-0.22',
          },
          tts: {
            enabled: isAiccEnabled(ttsSetting),
            status: isAiccEnabled(ttsSetting) ? 'active' : 'inactive',
            modelPath: ttsSetting?.config?.modelPath || 'tts_models/ko/css10/vits',
          },
        },
        languageModels: {
          local: {
            available: !!localLLM,
            enabled: localLLM?.isActive === 'true',
            name: localLLM?.name || 'Local LLM',
            priority: localLLM?.priority || 0,
          },
          vllm: {
            available: hasVLLMHost,
            enabled: hasVLLMHost,
            name: `vLLM (${process.env.VLLM_MODEL || 'Qwen2.5-72B'})`,
            host: process.env.VLLM_HOST || '미설정',
            model: process.env.VLLM_MODEL || 'Qwen/Qwen2.5-72B-Instruct',
            note: '폐쇄망 OpenAI 호환 API 서버',
          },
          ollama: {
            available: !!ollamaModel || hasOllamaHost,
            enabled: ollamaModel?.isActive === 'true' || true,
            name: ollamaModel?.name || `Ollama (${process.env.OLLAMA_MODEL_OVERRIDE || process.env.OLLAMA_MODEL || 'qwen2.5:7b'})`,
            priority: ollamaModel?.priority || 1,
            host: process.env.OLLAMA_HOST || 'http://localhost:11434',
            model: process.env.OLLAMA_MODEL_OVERRIDE || process.env.OLLAMA_MODEL || 'qwen2.5:7b-instruct-q4_K_M',
          },
        },
        vectorDatabase: {
          type: 'Milvus',
          connected: milvusStatus.connected,
          fallbackMode: milvusStatus.fallbackMode,
          vectorCount: milvusStatus.vectorCount,
          collectionName: milvusStatus.collectionName,
          status: milvusStatus.connected ? 'connected' : (milvusStatus.fallbackMode ? 'fallback' : 'disconnected'),
        },
        pythonBridge: {
          running: pythonBridgeStats.processAlive,
          requestCount: pythonBridgeStats.totalRequests || 0,
          pendingRequests: pythonBridgeStats.pendingRequests || 0,
          restartAttempts: pythonBridgeStats.restartAttempts || 0,
          status: pythonBridgeStats.processAlive ? 'running' : 'stopped',
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error("Failed to get integration status:", error);
      res.status(500).json({ message: "연계 상태 조회에 실패했습니다." });
    }
  });

  // Update petition (requires authentication)
  app.patch("/api/petitions/:id", requireAuth, async (req, res) => {
    try {
      const oldPetition = await storage.getPetition(req.params.id);
      if (!oldPetition) {
        return res.status(404).json({ message: "문의를 찾을 수 없습니다." });
      }

      const petition = await storage.updatePetition(req.params.id, req.body);
      if (!petition) {
        return res.status(404).json({ message: "문의를 찾을 수 없습니다." });
      }

      // Auto-labeling: If status changed to "완료", create training data
      if (oldPetition.status !== "완료" && petition.status === "완료") {
        try {
          await autoGenerateTrainingData(petition);
          console.log(`[Auto-labeling] Training data created for petition ${petition.id}`);
        } catch (autoLabelError) {
          console.error(`[Auto-labeling] Failed to create training data for petition ${petition.id}:`, autoLabelError);
          // Don't fail the update request if training data creation fails
        }
      }

      res.json(petition);
    } catch (error) {
      res.status(500).json({ message: "문의 업데이트에 실패했습니다." });
    }
  });

  // Reclassify departments for all existing petitions (admin only)
  app.post("/api/petitions/reclassify-departments", requireRole("admin"), async (req, res) => {
    try {
      
      // Get all existing petitions
      const allPetitions = await storage.getAllPetitions();
      
      let successCount = 0;
      let errorCount = 0;
      const errors = [];
      const reclassifiedPetitions = [];
      
      for (let i = 0; i < allPetitions.length; i++) {
        const petition = allPetitions[i];
        
        try {
          
          // AI department classification based on content with collaborative departments
          const originalDepartment = petition.department;
          const originalCollaborativeDepartments = petition.collaborativeDepartments || [];
          const departmentRecommendation = await getDepartmentRecommendation(petition.content);
          
          // Update the petition with new department classification and collaborative departments
          const updatedPetition = await storage.updatePetition(petition.id, {
            department: departmentRecommendation.department,
            collaborativeDepartments: departmentRecommendation.collaborativeDepartments || []
          });
          
          if (updatedPetition) {
            successCount++;
            reclassifiedPetitions.push({
              id: petition.id,
              petitionNumber: petition.petitionNumber,
              title: petition.title,
              originalDepartment,
              newDepartment: departmentRecommendation.department,
              originalCollaborativeDepartments,
              newCollaborativeDepartments: departmentRecommendation.collaborativeDepartments || [],
              changed: originalDepartment !== departmentRecommendation.department || 
                      JSON.stringify(originalCollaborativeDepartments) !== JSON.stringify(departmentRecommendation.collaborativeDepartments || [])
            });
            
            if (originalDepartment !== departmentRecommendation.department) {
            } else {
            }
          }
          
        } catch (error) {
          errorCount++;
          console.error(`[reclassify-departments] ❌ Failed to reclassify petition ${petition.petitionNumber}:`, error);
          errors.push({
            petitionNumber: petition.petitionNumber,
            title: petition.title,
            error: error instanceof Error ? error.message : "알 수 없는 오류"
          });
        }
      }
      
      const changedCount = reclassifiedPetitions.filter(p => p.changed).length;
      
      
      res.json({
        success: true,
        message: `${allPetitions.length}개 민원의 부서 재분류가 완료되었습니다.`,
        results: {
          total: allPetitions.length,
          successful: successCount,
          errors: errorCount,
          changed: changedCount,
          unchanged: successCount - changedCount
        },
        reclassifiedPetitions,
        errors: errors.length > 0 ? errors : undefined
      });
      
    } catch (error) {
      console.error("[reclassify-departments] Fatal error:", error);
      res.status(500).json({ 
        success: false, 
        message: "부서 재분류 처리에 실패했습니다.",
        error: error instanceof Error ? error.message : "알 수 없는 오류"
      });
    }
  });

  registerPetitionResponseRoutes(app, { storage, generatePetitionResponse, milvusVectorStore });

  // Get response for petition
  app.get("/api/petitions/:id/response", async (req, res) => {
    try {
      const response = await storage.getResponseByPetitionId(req.params.id);
      if (!response) {
        return res.status(404).json({ message: "답변을 찾을 수 없습니다." });
      }
      res.json(response);
    } catch (error) {
      res.status(500).json({ message: "답변을 가져오는데 실패했습니다." });
    }
  });

  // Update response (requires authentication)
  app.patch("/api/responses/:id", requireAuth, async (req, res) => {
    try {
      const response = await storage.updateResponse(req.params.id, req.body);
      if (!response) {
        return res.status(404).json({ message: "답변을 찾을 수 없습니다." });
      }
      res.json(response);
    } catch (error) {
      res.status(500).json({ message: "답변 업데이트에 실패했습니다." });
    }
  });

  // Vector search endpoint
  app.post("/api/search", async (req, res) => {
    try {
      const { query, limit = 5 } = req.body;
      
      if (!query || typeof query !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'Query parameter is required and must be a string'
        });
      }

      const results = await milvusVectorStore.searchSimilar(query, parseInt(limit));
      
      res.json({
        success: true,
        data: {
          query,
          results: results.map(r => ({
            id: r.id,
            title: r.title,
            content: r.content.substring(0, 200) + '...',
            department: r.department,
            category: r.category,
            similarity: r.similarity,
          })),
          total_found: results.length
        }
      });
    } catch (error) {
      console.error('[api/search] Search failed:', error);
      res.status(500).json({
        success: false,
        error: 'Search operation failed'
      });
    }
  });

  // Auto-generate title endpoint
  app.post("/api/generate-title", async (req, res) => {
    try {
      const { content } = req.body;
      
      if (!content || typeof content !== 'string' || content.trim().length < 10) {
        return res.status(400).json({ 
          success: false, 
          error: "내용이 너무 짧습니다. 최소 10자 이상 입력해주세요." 
        });
      }

      const title = await generatePetitionTitle(content.trim());
      
      res.json({ 
        success: true, 
        title: title || "문의 제목" 
      });
    } catch (error) {
      console.error("Title generation failed:", error);
      res.status(500).json({ 
        success: false, 
        error: "제목 생성에 실패했습니다." 
      });
    }
  });

  // Statistics dashboard endpoint (admin only)
  app.get("/api/statistics", requireRole("admin"), async (req, res) => {
    try {
      const period = typeof req.query.period === "string" ? req.query.period : undefined;
      const from = typeof req.query.from === "string" ? req.query.from : undefined;
      const to = typeof req.query.to === "string" ? req.query.to : undefined;
      const stats = await generatePetitionStatistics(period, from, to);
      res.json({
        success: true,
        data: stats,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error("Statistics generation failed:", error);
      res.status(500).json({
        success: false,
        error: "통계 데이터 생성에 실패했습니다."
      });
    }
  });

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ 
      status: "healthy", 
      timestamp: new Date().toISOString(),
      version: "1.0.0"
    });
  });

  // Real-time dashboard statistics endpoint (accessible to all authenticated users)
  app.get("/api/realtime-dashboard", requireAuth, async (req, res) => {
    try {
      const petitions = await storage.getAllPetitions();
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      // Status counts
      const statusCounts = {
        received: petitions.filter(p => p.status === "접수").length,
        inProgress: petitions.filter(p => p.status === "처리중").length,
        pendingApproval: petitions.filter(p => p.status === "결재중").length,
        completed: petitions.filter(p => p.status === "완료").length,
        rejected: petitions.filter(p => p.status === "재배정").length,
        total: petitions.length
      };

      // Today's petitions
      const todayPetitions = petitions.filter(p => new Date(p.createdAt) >= today);
      const todayCompleted = todayPetitions.filter(p => p.status === "완료").length;

      // Recent activity (last hour)
      const recentPetitions = petitions.filter(p => new Date(p.createdAt) >= oneHourAgo);
      
      // Last 24 hours activity
      const last24hPetitions = petitions.filter(p => new Date(p.createdAt) >= oneDayAgo);

      // Department workload (top 10) with overdue breakdown — 오늘 00:00 이후 접수 기준
      const deptWorkloadMap: Record<string, { total: number; pending: number; inProgress: number; notOverdue: number; overdue: number }> = {};
      for (const p of todayPetitions) {
        if (!deptWorkloadMap[p.department]) {
          deptWorkloadMap[p.department] = { total: 0, pending: 0, inProgress: 0, notOverdue: 0, overdue: 0 };
        }
        deptWorkloadMap[p.department].total++;
        if (p.status === "접수") deptWorkloadMap[p.department].pending++;
        if (p.status === "처리중") deptWorkloadMap[p.department].inProgress++;
        const isPetOverdue = p.dueDate && new Date(p.dueDate) < now && p.status !== "완료";
        if (p.status !== "완료") {
          if (isPetOverdue) deptWorkloadMap[p.department].overdue++;
          else deptWorkloadMap[p.department].notOverdue++;
        }
      }
      const departmentStats = Object.entries(deptWorkloadMap)
        .map(([department, stats]) => ({ department, ...stats }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 10);

      // Recent petitions (last 10)
      const recentPetitionsList = [...petitions]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 10)
        .map(p => ({
          id: p.id,
          petitionNumber: p.petitionNumber,
          title: p.title,
          department: p.department,
          status: p.status,
          category: p.category,
          createdAt: p.createdAt
        }));

      // Overdue petitions detail — 오늘 00:00 이후 접수 기준
      const overdueList = todayPetitions
        .filter(p => p.dueDate && new Date(p.dueDate) < now && p.status !== "완료")
        .map(p => {
          const delayMs = now.getTime() - new Date(p.dueDate!).getTime();
          const delayDays = Math.floor(delayMs / (1000 * 60 * 60 * 24));
          const delayHours = Math.floor((delayMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
          return { id: p.id, title: p.title, department: p.department, createdAt: p.createdAt, delayDays, delayHours };
        })
        .sort((a, b) => (b.delayDays * 24 + b.delayHours) - (a.delayDays * 24 + a.delayHours));
      const overduePetitions = overdueList.length;
      const maxDelayDays = overdueList.length > 0 ? overdueList[0].delayDays : 0;
      const maxDelayHours = overdueList.length > 0 ? overdueList[0].delayHours : 0;
      const avgTotalHours = overdueList.length > 0
        ? Math.round(overdueList.reduce((s, p) => s + p.delayDays * 24 + p.delayHours, 0) / overdueList.length) : 0;
      const avgDelayDays = Math.floor(avgTotalHours / 24);
      const avgDelayHours = avgTotalHours % 24;
      const overdueTop10 = overdueList.slice(0, 10).map(p => ({
        id: p.id,
        title: p.title.length > 14 ? p.title.substring(0, 14) + "..." : p.title,
        department: p.department,
        createdAt: p.createdAt,
        delayDays: p.delayDays,
        delayHours: p.delayHours,
      }));

      // Today's rejected
      const todayRejected = todayPetitions.filter(p => p.status === "재배정" || p.status === "반려").length;

      // Yesterday stats for percentage comparison
      const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
      const yesterdayPetitions = petitions.filter(p => {
        const d = new Date(p.createdAt);
        return d >= yesterday && d < today;
      });
      const ydayReceived = yesterdayPetitions.length;
      const ydayCompleted = yesterdayPetitions.filter(p => p.status === "완료").length;
      const ydayRejected = yesterdayPetitions.filter(p => p.status === "재배정" || p.status === "반려").length;
      const calcPct = (curr: number, prev: number) =>
        prev === 0 ? (curr > 0 ? 100 : 0) : Math.round(((curr - prev) / prev) * 100);

      // Processing rate
      const processingRate = statusCounts.total > 0 
        ? Math.round((statusCounts.completed / statusCounts.total) * 100) 
        : 0;

      // Category distribution
      const categoryDist: Record<string, number> = {};
      for (const p of petitions) {
        categoryDist[p.category] = (categoryDist[p.category] || 0) + 1;
      }
      const categoryDistribution = Object.entries(categoryDist)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count);

      res.json({
        success: true,
        data: {
          statusCounts,
          todayStats: {
            received: todayPetitions.length,
            completed: todayCompleted,
            rejected: todayRejected,
          },
          changeRates: {
            receivedPct: calcPct(todayPetitions.length, ydayReceived),
            completedPct: calcPct(todayCompleted, ydayCompleted),
            rejectedPct: calcPct(todayRejected, ydayRejected),
            inProgressPct: 0,
            overduePct: 0,
          },
          recentActivity: {
            lastHour: recentPetitions.length,
            last24Hours: last24hPetitions.length
          },
          departmentStats,
          recentPetitions: recentPetitionsList,
          overduePetitions,
          overdueStats: {
            total: overduePetitions,
            maxDelayDays,
            maxDelayHours,
            avgDelayDays,
            avgDelayHours,
            top10: overdueTop10,
          },
          processingRate,
          categoryDistribution
        },
        timestamp: now.toISOString()
      });
    } catch (error) {
      console.error("Realtime dashboard failed:", error);
      res.status(500).json({
        success: false,
        error: "실시간 대시보드 데이터를 가져오는데 실패했습니다."
      });
    }
  });

  // VOC Analysis endpoint - 새로운 VOC Processing Process
  app.post("/api/analyze", async (req, res) => {
    try {
      const analysisRequest: VocAnalysisRequest = {
        query: req.body.query,
        department: req.body.department,
        userId: req.body.userId,
        requestId: req.body.requestId || `req_${Date.now()}`
      };

      if (!analysisRequest.query || analysisRequest.query.trim() === '') {
        return res.status(400).json({ message: "문의 내용이 필요합니다." });
      }

      // VOC 분석 요청 처리
      
      const analysisResult = await vocAnalyzeService.analyzeVocQuery(analysisRequest);
      
      // VOC 분석 완료
      // 신뢰도 점수 기록됨
      // 검토 상태 기록됨
      
      res.json(analysisResult);
    } catch (error) {
      console.error("[api/analyze] VOC analysis failed:", error);
      res.status(500).json({ 
        message: "VOC 분석 중 오류가 발생했습니다.",
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  // Vector store management endpoints (admin only for destructive operations)
  app.get("/api/vector-store/stats", requireRole("admin"), getVectorStoreStats);
  app.post("/api/vector-store/reload", requireRole("admin"), reloadVectorData);
  app.post("/api/vector-store/search", requireAuth, searchSimilarPetitions);
  app.delete("/api/vector-store/clear", requireRole("admin"), clearVectorData);

  // Single petition department classification endpoint
  app.post("/api/classify-department", async (req, res) => {
    try {
      const { content, type } = req.body;
      
      if (!content) {
        return res.status(400).json({ 
          success: false, 
          error: "content is required"
        });
      }

      const department = await classifyDepartment(content, type || '');
      
      res.json({
        success: true,
        department
      });
    } catch (error) {
      console.error("Department classification failed:", error);
      res.status(500).json({
        success: false,
        error: "부서 분류에 실패했습니다.",
        department: '영업기획처' // Default fallback
      });
    }
  });

  // CSV department classification endpoint
  app.post("/api/classify-departments", async (req, res) => {
    try {
      // Validate request body with zod
      const requestSchema = z.object({
        petitions: z.array(z.object({
          민원제목: z.string().optional(),
          민원유형: z.string().optional(),
          민원내용: z.string().optional(),
          처리부서: z.string().optional(),
        }).passthrough()) // Allow additional fields
      });

      const validationResult = requestSchema.safeParse(req.body);
      if (!validationResult.success) {
        return res.status(400).json({ 
          success: false, 
          error: "요청 데이터 형식이 올바르지 않습니다.",
          details: validationResult.error.errors
        });
      }

      const { petitions } = validationResult.data;

      const classifiedPetitions = await Promise.all(
        petitions.map(async (petition: any) => {
          try {
            const content = petition.민원내용 || petition.민원제목 || '';
            const type = petition.민원유형 || '';
            
            const department = await classifyDepartment(content, type);
            
            return {
              ...petition,
              처리부서: department
            };
          } catch (error) {
            console.error('Department classification error for petition:', error);
            return {
              ...petition,
              처리부서: '영업기획처' // Default department on error
            };
          }
        })
      );

      res.json({
        success: true,
        data: classifiedPetitions
      });
    } catch (error) {
      console.error("Department classification failed:", error);
      res.status(500).json({
        success: false,
        error: "부서 분류에 실패했습니다."
      });
    }
  });

  // Save response feedback for training
  app.post("/api/responses/:responseId/feedback", async (req, res) => {
    try {
      const { responseId } = req.params;
      const { 
        petitionId,
        petitionContent,
        department,
        category,
        aiGeneratedResponse,
        humanEditedResponse,
        feedbackType,
        rating,
        comments
      } = req.body;

      // Validate required fields
      if (!petitionId || !petitionContent || !department || !category || !aiGeneratedResponse || !feedbackType) {
        return res.status(400).json({ message: "필수 필드가 누락되었습니다." });
      }

      const feedback = await storage.saveResponseFeedback({
        responseId,
        petitionId,
        petitionContent,
        department,
        category,
        aiGeneratedResponse,
        humanEditedResponse: humanEditedResponse || null,
        feedbackType,
        rating: rating || null,
        comments: comments || null,
        usedForTraining: "pending"
      });

      res.status(201).json(feedback);
    } catch (error) {
      console.error("Save feedback failed:", error);
      res.status(500).json({ message: "피드백 저장에 실패했습니다." });
    }
  });

  // Get all feedbacks for training review (admin only)
  app.get("/api/training/feedbacks", requireRole("admin"), async (req, res) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      res.json(feedbacks);
    } catch (error) {
      console.error("Get feedbacks failed:", error);
      res.status(500).json({ message: "피드백 목록을 가져오는데 실패했습니다." });
    }
  });

  // Update feedback training status (admin only)
  app.patch("/api/training/feedbacks/:id/status", requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      const { usedForTraining } = req.body;

      if (!["pending", "approved", "rejected"].includes(usedForTraining)) {
        return res.status(400).json({ message: "잘못된 상태값입니다." });
      }

      const updated = await storage.updateFeedbackStatus(id, usedForTraining);
      res.json(updated);
    } catch (error) {
      console.error("Update feedback status failed:", error);
      res.status(500).json({ message: "상태 업데이트에 실패했습니다." });
    }
  });

  // Get satisfaction rating for a petition
  app.get("/api/petitions/:petitionId/satisfaction", requireAuth, async (req, res) => {
    try {
      const { petitionId } = req.params;
      
      const feedback = await storage.getFeedbackByPetitionId(petitionId);
      
      if (!feedback || !feedback.satisfactionScore) {
        return res.status(404).json({ message: "만족도 평가가 없습니다." });
      }

      res.json({
        satisfactionScore: feedback.satisfactionScore,
        satisfactionComments: feedback.satisfactionComments,
      });
    } catch (error) {
      console.error("Get satisfaction failed:", error);
      res.status(500).json({ message: "만족도 조회에 실패했습니다." });
    }
  });

  // Submit satisfaction rating for AI response
  app.post("/api/petitions/:petitionId/satisfaction", requireAuth, async (req, res) => {
    try {
      const { petitionId } = req.params;
      const { score, comments } = req.body;

      if (!score || !["1", "2", "3", "4", "5"].includes(score)) {
        return res.status(400).json({ message: "유효한 만족도 점수(1-5)를 입력해주세요." });
      }

      // Check if petition exists and is completed
      const petition = await storage.getPetition(petitionId);
      if (!petition) {
        return res.status(404).json({ message: "해당 민원을 찾을 수 없습니다." });
      }
      if (petition.status !== "완료") {
        return res.status(400).json({ message: "완료된 민원에만 만족도 평가가 가능합니다." });
      }

      // Find or create feedback for this petition
      let feedback = await storage.getFeedbackByPetitionId(petitionId);
      
      if (!feedback) {
        // Create a new feedback record for satisfaction rating
        const response = await storage.getResponseByPetitionId(petitionId);
        feedback = await storage.saveResponseFeedback({
          responseId: response?.id || petitionId,
          petitionId,
          petitionContent: petition.content,
          department: petition.department,
          category: petition.category,
          aiGeneratedResponse: response?.content || "",
          humanEditedResponse: null,
          feedbackType: "positive",
          rating: null,
          comments: null,
          usedForTraining: "pending",
          satisfactionScore: score,
          satisfactionComments: comments || null,
        });
        
        res.json({ success: true, satisfaction: { score, comments } });
        return;
      }

      const updated = await storage.updateFeedbackSatisfaction(feedback.id, score, comments || null);
      
      if (!updated) {
        return res.status(500).json({ message: "만족도 저장에 실패했습니다." });
      }

      res.json({ success: true, satisfaction: { score, comments } });
    } catch (error) {
      console.error("Submit satisfaction failed:", error);
      res.status(500).json({ message: "만족도 저장에 실패했습니다." });
    }
  });

  // Get satisfaction statistics (admin only)
  app.get("/api/satisfaction/statistics", requireRole("admin"), async (req, res) => {
    try {
      const stats = await storage.getSatisfactionStatistics();
      res.json(stats);
    } catch (error) {
      console.error("Get satisfaction statistics failed:", error);
      res.status(500).json({ message: "만족도 통계를 가져오는데 실패했습니다." });
    }
  });

  // Export approved training data to JSON (admin only)
  app.get("/api/training/export", requireRole("admin"), async (req, res) => {
    try {
      const approvedFeedbacks = await storage.getApprovedFeedbacks();
      
      const trainingData = approvedFeedbacks.map(fb => ({
        text: fb.petitionContent,
        department: fb.department,
        response: fb.humanEditedResponse || fb.aiGeneratedResponse,
        category: fb.category
      }));

      res.json({
        totalSamples: trainingData.length,
        samples: trainingData
      });
    } catch (error) {
      console.error("Export training data failed:", error);
      res.status(500).json({ message: "학습 데이터 내보내기에 실패했습니다." });
    }
  });

  // Word Cloud endpoint for text mining visualization (admin only)
  app.get("/api/wordcloud", requireRole("admin"), async (req, res) => {
    try {
      const maxFeatures = parseInt(req.query.max_features as string) || 50;

      // Get ALL petitions (no date filtering per user request)
      const allPetitions = await storage.getAllPetitions();

      // Extract documents (title + content)
      const documents = allPetitions.map(p => `${p.title} ${p.content}`);

      console.log(`[wordcloud] Generating word cloud for ${documents.length} petitions (all data, no filtering)`);

      // Check cache
      const cached = getWordCloudFromCache(documents, maxFeatures);
      if (cached) {
        return res.json(cached);
      }

      // Generate word cloud
      const result = await generateWordCloud(documents, maxFeatures);

      // Validate with zod
      const validated = wordCloudResponseSchema.parse(result);

      // Save to cache
      saveWordCloudToCache(documents, maxFeatures, validated);

      res.json(validated);
    } catch (error) {
      console.error("[wordcloud] Failed to generate word cloud:", error);
      res.status(500).json({ 
        message: "워드 클라우드 생성에 실패했습니다.",
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  // AI Analytics routes
  app.use("/api", aiAnalyticsRouter);

  // Performance Benchmark routes
  app.use("/api/benchmark", benchmarkRouter);

  // Integration Settings API
  setupIntegrationAPI(app);

  // Outlier Detection API
  setupOutlierDetectionAPI(app);

  // Satisfaction Rating API
  setupSatisfactionAPI(app);

  // User management API
  app.get("/api/users", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const users = await storage.getAllUsers();
      const usersWithoutPasswords = users.map(({ password, ...user }) => user);
      
      // Admin can see all users, department users only see approvers
      if (user.role === "admin") {
        res.json(usersWithoutPasswords);
      } else if (user.role === "department") {
        const approvers = usersWithoutPasswords.filter(u => u.role === "approver");
        res.json(approvers);
      } else {
        res.status(403).json({ message: "권한이 없습니다." });
      }
    } catch (error) {
      console.error("Failed to get users:", error);
      res.status(500).json({ message: "사용자 목록 조회에 실패했습니다." });
    }
  });

  app.post("/api/users/check-username", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { username } = req.body;
      
      if (!username || username.length < 3) {
        return res.status(400).json({ message: "아이디는 3자 이상이어야 합니다." });
      }

      const existingUser = await storage.getUserByUsername(username);
      
      res.json({ available: !existingUser });
    } catch (error) {
      console.error("Failed to check username:", error);
      res.status(500).json({ message: "아이디 중복 확인에 실패했습니다." });
    }
  });

  app.post("/api/users", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const userData = insertUserSchema.parse(req.body);
      
      const existingUser = await storage.getUserByUsername(userData.username);
      if (existingUser) {
        return res.status(400).json({ message: "이미 사용 중인 아이디입니다." });
      }

      const newUser = await storage.createUser(userData);
      const { password, ...userWithoutPassword } = newUser;
      
      res.json({
        message: "사용자가 성공적으로 추가되었습니다.",
        user: userWithoutPassword
      });
    } catch (error) {
      console.error("Failed to create user:", error);
      res.status(500).json({ message: "사용자 추가에 실패했습니다." });
    }
  });

  app.patch("/api/users/:id", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;

      // Don't allow changing username
      if (updates.username) {
        delete updates.username;
      }

      const updatedUser = await storage.updateUser(id, updates);
      const { password, ...userWithoutPassword } = updatedUser;
      
      res.json({
        message: "사용자 정보가 성공적으로 수정되었습니다.",
        user: userWithoutPassword
      });
    } catch (error) {
      console.error("Failed to update user:", error);
      res.status(500).json({ message: "사용자 수정에 실패했습니다." });
    }
  });

  app.patch("/api/users/:id/toggle-active", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      
      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ message: "사용자를 찾을 수 없습니다." });
      }

      const updatedUser = await storage.updateUser(id, {
        isActive: user.isActive === "true" ? "false" : "true"
      });
      
      const { password, ...userWithoutPassword } = updatedUser;
      
      res.json({
        message: `사용자가 ${updatedUser.isActive === "true" ? "활성화" : "비활성화"}되었습니다.`,
        user: userWithoutPassword
      });
    } catch (error) {
      console.error("Failed to toggle user active status:", error);
      res.status(500).json({ message: "사용자 상태 변경에 실패했습니다." });
    }
  });

  app.delete("/api/users/:id", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      
      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ message: "사용자를 찾을 수 없습니다." });
      }

      await storage.deleteUser(id);
      
      res.json({
        message: "사용자가 성공적으로 삭제되었습니다.",
        userId: id
      });
    } catch (error) {
      console.error("Failed to delete user:", error);
      res.status(500).json({ message: "사용자 삭제에 실패했습니다." });
    }
  });

  // Initialize departments from CSV file (admin only)
  app.post("/api/admin/initialize-departments", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { departments, password = "1234" } = req.body;
      
      if (!departments || !Array.isArray(departments) || departments.length === 0) {
        return res.status(400).json({ message: "부서 목록이 필요합니다." });
      }

      const results = {
        deleted: [] as string[],
        created: [] as string[],
        skipped: [] as string[],
      };

      // 1. Delete existing department users (keep admin)
      const existingUsers = await storage.getAllUsers();
      for (const user of existingUsers) {
        if (user.role !== "admin") {
          await storage.deleteUser(user.id);
          results.deleted.push(user.username);
        }
      }

      // 2. Create new department accounts
      for (const dept of departments) {
        const username = dept;
        const existingUser = await storage.getUserByUsername(username);
        if (existingUser) {
          results.skipped.push(username);
          continue;
        }

        await storage.createUser({
          username: username,
          password: password,
          role: "department",
          department: dept,
          isActive: "true",
        });
        results.created.push(username);
      }

      res.json({
        success: true,
        message: `부서 초기화 완료: ${results.created.length}개 생성, ${results.deleted.length}개 삭제`,
        results,
      });
    } catch (error) {
      console.error("Failed to initialize departments:", error);
      res.status(500).json({ message: "부서 초기화에 실패했습니다." });
    }
  });

  // Register training dataset from file path (admin only)
  app.post("/api/admin/register-training-dataset", requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const { filePath, name, description, recordCount } = req.body;
      
      if (!filePath) {
        return res.status(400).json({ message: "파일 경로가 필요합니다." });
      }

      const dataset = await storage.createTrainingDataset({
        name: name || `학습 데이터 ${new Date().toLocaleString('ko-KR')}`,
        description: description || null,
        fileType: filePath.endsWith('.json') ? 'json' : 'csv',
        filePath: filePath,
        recordCount: recordCount ? String(recordCount) : '0',
        status: "uploaded",
      });

      res.json({
        success: true,
        message: "학습 데이터셋이 등록되었습니다.",
        dataset,
      });
    } catch (error) {
      console.error("Failed to register training dataset:", error);
      res.status(500).json({ message: "학습 데이터셋 등록에 실패했습니다." });
    }
  });

  // Approval line routes
  app.get("/api/approval-lines", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const approvalLines = await storage.getAllApprovalLines();
      
      // Admin can see all approval lines, department users only see their own
      if (user.role === "admin") {
        res.json(approvalLines);
      } else if (user.role === "department") {
        const userDepartmentLines = approvalLines.filter(line => line.department === user.department);
        res.json(userDepartmentLines);
      } else {
        res.status(403).json({ message: "권한이 없습니다." });
      }
    } catch (error) {
      console.error("Failed to get approval lines:", error);
      res.status(500).json({ message: "결재 라인 목록 조회에 실패했습니다." });
    }
  });

  app.get("/api/approval-lines/department/:department", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { department } = req.params;
      
      // Department users can only view their own department
      if (user.role === "department" && user.department !== department) {
        return res.status(403).json({ message: "자신의 부서만 조회할 수 있습니다." });
      }
      
      const approvalLine = await storage.getApprovalLineByDepartment(department);
      
      if (!approvalLine) {
        return res.status(404).json({ message: "결재 라인을 찾을 수 없습니다." });
      }
      
      res.json(approvalLine);
    } catch (error) {
      console.error("Failed to get approval line:", error);
      res.status(500).json({ message: "결재 라인 조회에 실패했습니다." });
    }
  });

  app.post("/api/approval-lines", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const validatedData = insertApprovalLineSchema.parse(req.body);
      
      // Department users can only create approval lines for their own department
      if (user.role === "department" && user.department !== validatedData.department.trim()) {
        return res.status(403).json({ message: "자신의 부서만 관리할 수 있습니다." });
      }
      
      // Check if approval line for this department already exists
      const existing = await storage.getApprovalLineByDepartment(validatedData.department.trim());
      if (existing) {
        return res.status(409).json({ message: "이 부서의 결재 라인이 이미 존재합니다." });
      }
      
      const approvalLine = await storage.createApprovalLine({ ...validatedData, department: validatedData.department.trim() });
      res.status(201).json({
        message: "결재 라인이 성공적으로 생성되었습니다.",
        approvalLine
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "입력 데이터가 올바르지 않습니다.", errors: error.errors });
      }
      console.error("Failed to create approval line:", error);
      res.status(500).json({ message: "결재 라인 생성에 실패했습니다." });
    }
  });

  app.patch("/api/approval-lines/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      const validatedData = insertApprovalLineSchema.partial().parse(req.body);
      
      // Get the existing approval line to check permissions
      const existingLine = await storage.getAllApprovalLines().then(lines => lines.find(line => line.id === id));
      if (!existingLine) {
        return res.status(404).json({ message: "결재 라인을 찾을 수 없습니다." });
      }
      
      // Department users can only update their own department's approval line
      if (user.role === "department" && user.department !== existingLine.department) {
        return res.status(403).json({ message: "자신의 부서만 관리할 수 있습니다." });
      }
      
      // Department users cannot change the department field
      if (user.role === "department" && validatedData.department && validatedData.department.trim() !== existingLine.department) {
        return res.status(403).json({ message: "부서명을 변경할 수 없습니다." });
      }
      
      // If department is being updated, check for duplicates
      if (validatedData.department) {
        const trimmedDept = validatedData.department.trim();
        const existing = await storage.getApprovalLineByDepartment(trimmedDept);
        if (existing && existing.id !== id) {
          return res.status(409).json({ message: "이 부서의 결재 라인이 이미 존재합니다." });
        }
        validatedData.department = trimmedDept;
      }
      
      // Coerce undefined to null for approver IDs to maintain type safety
      const normalizedData = {
        ...validatedData,
        step1ApproverId: 'step1ApproverId' in validatedData ? (validatedData.step1ApproverId ?? null) : undefined,
        step2ApproverId: 'step2ApproverId' in validatedData ? (validatedData.step2ApproverId ?? null) : undefined,
        step3ApproverId: 'step3ApproverId' in validatedData ? (validatedData.step3ApproverId ?? null) : undefined,
      };
      
      // Remove undefined fields
      Object.keys(normalizedData).forEach(key => normalizedData[key as keyof typeof normalizedData] === undefined && delete normalizedData[key as keyof typeof normalizedData]);
      
      const approvalLine = await storage.updateApprovalLine(id, normalizedData);
      
      res.json({
        message: "결재 라인이 성공적으로 수정되었습니다.",
        approvalLine
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "입력 데이터가 올바르지 않습니다.", errors: error.errors });
      }
      console.error("Failed to update approval line:", error);
      res.status(500).json({ message: "결재 라인 수정에 실패했습니다." });
    }
  });

  app.delete("/api/approval-lines/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      
      // Get the existing approval line to check permissions
      const existingLine = await storage.getAllApprovalLines().then(lines => lines.find(line => line.id === id));
      if (!existingLine) {
        return res.status(404).json({ message: "결재 라인을 찾을 수 없습니다." });
      }
      
      // Department users can only delete their own department's approval line
      if (user.role === "department" && user.department !== existingLine.department) {
        return res.status(403).json({ message: "자신의 부서만 관리할 수 있습니다." });
      }
      
      await storage.deleteApprovalLine(id);
      
      res.json({
        message: "결재 라인이 성공적으로 삭제되었습니다.",
        id
      });
    } catch (error) {
      console.error("Failed to delete approval line:", error);
      res.status(500).json({ message: "결재 라인 삭제에 실패했습니다." });
    }
  });

  // ==================== 처리기한 연장 API ====================
  
  // Get all deadline extensions (admin only)
  app.get("/api/deadline-extensions", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      
      let extensions: DeadlineExtension[];
      if (user.role === "admin") {
        extensions = await storage.getAllDeadlineExtensions();
      } else if (user.role === "department" && user.department) {
        extensions = await storage.getDeadlineExtensionsByDepartment(user.department);
      } else {
        return res.status(403).json({ message: "권한이 없습니다." });
      }
      
      // Enrich with petition title
      const enrichedExtensions = await Promise.all(extensions.map(async (ext) => {
        const petition = await storage.getPetition(ext.petitionId);
        return {
          ...ext,
          petitionTitle: petition?.title || "알 수 없음",
          petitionDepartment: petition?.department || "알 수 없음",
        };
      }));
      
      res.json(enrichedExtensions);
    } catch (error) {
      console.error("Failed to get deadline extensions:", error);
      res.status(500).json({ message: "처리기한 연장 목록 조회에 실패했습니다." });
    }
  });

  // Get pending deadline extensions (admin only - for notifications)
  app.get("/api/deadline-extensions/pending", requireRole("admin"), async (req, res) => {
    try {
      const extensions = await storage.getPendingDeadlineExtensions();
      res.json(extensions);
    } catch (error) {
      console.error("Failed to get pending deadline extensions:", error);
      res.status(500).json({ message: "대기 중인 처리기한 연장 요청 조회에 실패했습니다." });
    }
  });

  // Get deadline extension history for a petition
  app.get("/api/petitions/:petitionId/deadline-extensions", requireAuth, async (req, res) => {
    try {
      const { petitionId } = req.params;
      const extensions = await storage.getDeadlineExtensionsByPetition(petitionId);
      res.json(extensions);
    } catch (error) {
      console.error("Failed to get petition deadline extensions:", error);
      res.status(500).json({ message: "민원 처리기한 연장 이력 조회에 실패했습니다." });
    }
  });

  // Request deadline extension (department user)
  app.post("/api/deadline-extensions", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      
      if (user.role !== "department" || !user.department) {
        return res.status(403).json({ message: "부서 담당자만 처리기한 연장을 요청할 수 있습니다." });
      }
      
      const { petitionId, requestedDeadline, reason } = req.body;
      
      if (!petitionId || !requestedDeadline || !reason) {
        return res.status(400).json({ message: "민원 ID, 요청 기한, 사유가 필요합니다." });
      }
      
      // Get petition to verify ownership and get original deadline
      const petition = await storage.getPetition(petitionId);
      if (!petition) {
        return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      }
      
      // Check if petition belongs to user's department
      if (petition.department !== user.department && 
          !petition.collaborativeDepartments?.includes(user.department)) {
        return res.status(403).json({ message: "자신의 부서 민원만 연장 요청할 수 있습니다." });
      }
      
      // Calculate original deadline (default 7 days from creation if not set)
      const originalDeadline = petition.dueDate || new Date(petition.createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);
      
      const extension = await storage.createDeadlineExtension({
        petitionId,
        department: user.department,
        requestedBy: user.id,
        originalDeadline,
        requestedDeadline: new Date(requestedDeadline),
        reason,
        status: "pending",
      });
      
      // Update petition status
      await storage.updatePetition(petitionId, {
        deadlineExtensionStatus: "requested",
      });
      
      res.status(201).json({
        message: "처리기한 연장 요청이 제출되었습니다.",
        extension
      });
    } catch (error) {
      console.error("Failed to create deadline extension:", error);
      res.status(500).json({ message: "처리기한 연장 요청에 실패했습니다." });
    }
  });

  // Approve deadline extension (admin only)
  app.post("/api/deadline-extensions/:id/approve", requireRole("admin"), async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      const { approvedDeadline, comment } = req.body;
      
      if (!approvedDeadline) {
        return res.status(400).json({ message: "승인 기한이 필요합니다." });
      }
      
      const extension = await storage.approveDeadlineExtension(
        id,
        user.id,
        new Date(approvedDeadline),
        comment
      );
      
      if (!extension) {
        return res.status(404).json({ message: "처리기한 연장 요청을 찾을 수 없습니다." });
      }
      
      res.json({
        message: "처리기한 연장이 승인되었습니다.",
        extension
      });
    } catch (error) {
      console.error("Failed to approve deadline extension:", error);
      res.status(500).json({ message: "처리기한 연장 승인에 실패했습니다." });
    }
  });

  // Reject deadline extension (admin only)
  app.post("/api/deadline-extensions/:id/reject", requireRole("admin"), async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      const { comment } = req.body;
      
      const extension = await storage.rejectDeadlineExtension(id, user.id, comment);
      
      if (!extension) {
        return res.status(404).json({ message: "처리기한 연장 요청을 찾을 수 없습니다." });
      }
      
      res.json({
        message: "처리기한 연장이 반려되었습니다.",
        extension
      });
    } catch (error) {
      console.error("Failed to reject deadline extension:", error);
      res.status(500).json({ message: "처리기한 연장 반려에 실패했습니다." });
    }
  });

  // ==================== 반려신청 API ====================

  // 반려신청 목록 조회 (관리자)
  app.get("/api/rejection-requests", requireRole("admin"), async (req, res) => {
    try {
      const requests = await storage.getAllRejectionRequests();
      res.json(requests);
    } catch (error) {
      res.status(500).json({ message: "반려신청 목록 조회에 실패했습니다." });
    }
  });

  // 반려신청 제출 (부서 담당자) - 즉시 재배정 처리
  app.post("/api/petitions/:id/rejection-request", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      if (user.role !== "department") {
        return res.status(403).json({ message: "부서 담당자만 반려신청을 할 수 있습니다." });
      }
      const { reason } = req.body;
      if (!reason || !reason.trim()) {
        return res.status(400).json({ message: "반려 신청 사유를 입력해주세요." });
      }
      const petition = await storage.getPetition(req.params.id);
      if (!petition) return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      if (petition.department !== user.department) {
        return res.status(403).json({ message: "자신의 부서 민원만 반려신청할 수 있습니다." });
      }
      const updated = await storage.updatePetition(req.params.id, {
        rejectionRequestReason: reason.trim(),
        status: "재배정",
      });
      res.json({ message: "반려신청이 완료되었습니다. 민원이 재배정 처리됩니다.", petition: updated });
    } catch (error) {
      console.error("Failed to submit rejection request:", error);
      res.status(500).json({ message: "반려신청 제출에 실패했습니다." });
    }
  });

  // ==================== 사용자 전자서명 API ====================

  // Get current user's signature
  app.get("/api/signatures/me", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const signature = await storage.getActiveUserSignature(user.id);
      
      if (!signature) {
        return res.status(404).json({ message: "등록된 서명이 없습니다." });
      }
      
      res.json(signature);
    } catch (error) {
      console.error("Failed to get user signature:", error);
      res.status(500).json({ message: "서명 조회에 실패했습니다." });
    }
  });

  // Get all signatures (admin only)
  app.get("/api/signatures", requireRole("admin"), async (req, res) => {
    try {
      const signatures = await storage.getAllUserSignatures();
      res.json(signatures);
    } catch (error) {
      console.error("Failed to get signatures:", error);
      res.status(500).json({ message: "서명 목록 조회에 실패했습니다." });
    }
  });

  // Create or update user signature
  app.post("/api/signatures", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { signatureType, signatureData } = req.body;
      
      if (!signatureData) {
        return res.status(400).json({ message: "서명 데이터가 필요합니다." });
      }
      
      // Validate signature type
      if (signatureType && !["drawn", "uploaded"].includes(signatureType)) {
        return res.status(400).json({ message: "올바른 서명 유형이 아닙니다." });
      }
      
      const signature = await storage.createUserSignature({
        userId: user.id,
        signatureType: signatureType || "drawn",
        signatureData,
        encryptedHash: "", // Will be generated by storage
      });
      
      res.status(201).json({
        message: "서명이 등록되었습니다.",
        signature
      });
    } catch (error) {
      console.error("Failed to create signature:", error);
      res.status(500).json({ message: "서명 등록에 실패했습니다." });
    }
  });

  // Delete user signature
  app.delete("/api/signatures/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      
      // Check if user owns this signature
      const signature = await storage.getUserSignature(id);
      if (!signature) {
        return res.status(404).json({ message: "서명을 찾을 수 없습니다." });
      }
      
      if (signature.userId !== user.id && user.role !== "admin") {
        return res.status(403).json({ message: "자신의 서명만 삭제할 수 있습니다." });
      }
      
      await storage.deleteUserSignature(id);
      
      res.json({ message: "서명이 삭제되었습니다." });
    } catch (error) {
      console.error("Failed to delete signature:", error);
      res.status(500).json({ message: "서명 삭제에 실패했습니다." });
    }
  });

  // ==================== 결재 이력 API ====================

  // Get approval history for a petition
  app.get("/api/petitions/:petitionId/approval-history", requireAuth, async (req, res) => {
    try {
      const { petitionId } = req.params;
      const history = await storage.getApprovalHistoryByPetition(petitionId);
      res.json(history);
    } catch (error) {
      console.error("Failed to get approval history:", error);
      res.status(500).json({ message: "결재 이력 조회에 실패했습니다." });
    }
  });

  // Get all approval history (admin only)
  app.get("/api/approval-history", requireRole("admin"), async (req, res) => {
    try {
      const history = await storage.getAllApprovalHistory();
      res.json(history);
    } catch (error) {
      console.error("Failed to get all approval history:", error);
      res.status(500).json({ message: "전체 결재 이력 조회에 실패했습니다." });
    }
  });

  // Create approval with signature (department user or approver)
  app.post("/api/petitions/:petitionId/approve", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { petitionId } = req.params;
      const { action, comment, approvalStep } = req.body;
      
      if (!action || !["approved", "rejected"].includes(action)) {
        return res.status(400).json({ message: "승인 또는 반려 상태가 필요합니다." });
      }
      
      if (!approvalStep || !["step1", "step2", "step3"].includes(approvalStep)) {
        return res.status(400).json({ message: "결재 단계가 필요합니다." });
      }
      
      // Get petition
      const petition = await storage.getPetition(petitionId);
      if (!petition) {
        return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      }
      
      // Get user's signature
      const signature = await storage.getActiveUserSignature(user.id);
      
      // Get request metadata
      const ipAddress = req.ip || req.socket.remoteAddress || "unknown";
      const userAgent = req.get("User-Agent") || "unknown";
      
      // Create approval history with encryption
      const approvalHistory = await storage.createApprovalHistory({
        petitionId,
        department: petition.department,
        approvalStep,
        approverId: user.id,
        approverName: user.username,
        action,
        signatureId: signature?.id || null,
        signatureSnapshot: signature?.signatureData || null,
        timestampHash: "", // Will be generated by storage
        encryptedData: "", // Will be generated by storage
        ipAddress,
        userAgent,
        comment: comment || null,
        approvedAt: new Date(),
      });
      
      // Update petition approval status
      let newApprovalStatus = petition.approvalStatus;
      if (action === "rejected") {
        newApprovalStatus = "rejected";
      } else if (action === "approved") {
        if (approvalStep === "step1") newApprovalStatus = "step1";
        else if (approvalStep === "step2") newApprovalStatus = "step2";
        else if (approvalStep === "step3") newApprovalStatus = "completed";
      }
      
      await storage.updatePetition(petitionId, {
        approvalStatus: newApprovalStatus,
      });
      
      res.status(201).json({
        message: action === "approved" ? "결재가 승인되었습니다." : "결재가 반려되었습니다.",
        approvalHistory
      });
    } catch (error) {
      console.error("Failed to create approval:", error);
      res.status(500).json({ message: "결재 처리에 실패했습니다." });
    }
  });

  // Verify approval integrity
  app.get("/api/approval-history/:id/verify", requireAuth, async (req, res) => {
    try {
      const { id } = req.params;
      const result = await storage.verifyApprovalIntegrity(id);
      res.json(result);
    } catch (error) {
      console.error("Failed to verify approval integrity:", error);
      res.status(500).json({ message: "결재 무결성 검증에 실패했습니다." });
    }
  });

  // 간단한 결재 승인 API (자동으로 다음 단계로 진행)
  app.post("/api/petitions/:petitionId/approve-simple", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { petitionId } = req.params;
      
      // 결재자 권한 확인
      if (user.role !== "approver" && user.role !== "admin") {
        return res.status(403).json({ message: "결재 권한이 없습니다." });
      }
      
      const petition = await storage.getPetition(petitionId);
      if (!petition) {
        return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      }
      
      // 현재 결재 상태에 따라 다음 단계 결정
      const currentStatus = petition.approvalStatus || "pending";
      let nextStatus = currentStatus;
      
      switch (currentStatus) {
        case "step1":
          nextStatus = "step2";
          break;
        case "step2":
          nextStatus = "step3";
          break;
        case "step3":
          nextStatus = "completed";
          break;
        default:
          return res.status(400).json({ message: "결재 요청 상태가 아닙니다." });
      }
      
      const updatedPetition = await storage.updatePetition(petitionId, {
        approvalStatus: nextStatus,
        status: nextStatus === "completed" ? "완료" : "처리중",
      });
      
      res.json(updatedPetition);
    } catch (error) {
      console.error("Failed to approve petition:", error);
      res.status(500).json({ message: "결재 승인에 실패했습니다." });
    }
  });

  // 간단한 결재 반려 API
  app.post("/api/petitions/:petitionId/reject-approval-simple", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { petitionId } = req.params;
      
      // 결재자 권한 확인
      if (user.role !== "approver" && user.role !== "admin") {
        return res.status(403).json({ message: "결재 권한이 없습니다." });
      }
      
      const petition = await storage.getPetition(petitionId);
      if (!petition) {
        return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      }
      
      const updatedPetition = await storage.updatePetition(petitionId, {
        approvalStatus: "rejected",
        status: "접수", // 담당자에게 반환
      });
      
      res.json(updatedPetition);
    } catch (error) {
      console.error("Failed to reject approval:", error);
      res.status(500).json({ message: "결재 반려에 실패했습니다." });
    }
  });

  // Admin routes
  app.post("/api/admin/login", handleAdminLogin); // No auth required for login
  app.post("/api/admin/train-embedding", requireRole("admin"), handleEmbeddingModelTraining);
  app.post("/api/admin/pretrain-dataset", requireRole("admin"), handlePretrainFromDataset);
  app.get("/api/admin/classification-accuracy", requireRole("admin"), handleDepartmentClassificationAccuracy);
  
  // Training data and answer key management
  app.post("/api/admin/training-data/upload", requireRole("admin"), trainingDataUploadMiddleware, handleTrainingDataUpload);
  app.get("/api/admin/training-datasets", requireRole("admin"), async (req, res) => {
    try {
      const datasets = await storage.getAllTrainingDatasets();
      res.json(datasets);
    } catch (error) {
      res.status(500).json({ message: "학습 데이터 목록을 가져오는데 실패했습니다." });
    }
  });

  app.delete("/api/admin/training-datasets/:id", requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      const dataset = await storage.getTrainingDataset(id);
      if (!dataset) {
        return res.status(404).json({ success: false, message: "학습 데이터를 찾을 수 없습니다." });
      }
      const deleted = await storage.deleteTrainingDataset(id);
      if (deleted) {
        res.json({ success: true, message: "학습 데이터가 삭제되었습니다." });
      } else {
        res.status(500).json({ success: false, message: "삭제에 실패했습니다." });
      }
    } catch (error) {
      res.status(500).json({ success: false, message: "학습 데이터 삭제 중 오류가 발생했습니다." });
    }
  });

  app.post("/api/admin/answer-key/upload", requireRole("admin"), answerKeyUploadMiddleware, handleAnswerKeyUpload);
  app.post("/api/admin/answer-key/evaluate", requireRole("admin"), handleAnswerKeyEvaluation);
  app.get("/api/admin/answer-keys", requireRole("admin"), async (req, res) => {
    try {
      const answerKeys = await storage.getAllAnswerKeys();
      res.json(answerKeys);
    } catch (error) {
      res.status(500).json({ message: "정답지 목록을 가져오는데 실패했습니다." });
    }
  });
  app.post("/api/admin/measure-accuracy", requireRole("admin"), handleMeasureAccuracy);
  app.post("/api/admin/response-quality", requireRole("admin"), handleResponseQualityMeasurement);
  app.get("/api/admin/accuracy-history", requireRole("admin"), handleGetAccuracyHistory);
  app.get("/api/admin/export-training-data", requireRole("admin"), handleExportTrainingData);
  
  // VOC 데이터 일괄 가져오기 (학습 + RAG 등록) — 비동기 잡 방식
  app.post("/api/admin/voc/import", requireRole("admin"), handleVocDataImport);

  // 잡 상태 SSE 구독 (네비게이션 이탈 후 재연결 가능)
  app.get("/api/admin/voc/import/status/:jobId", requireRole("admin"), (req, res) => {
    const { jobId } = req.params;
    const found = subscribeToJob(jobId, res);
    if (!found) {
      res.status(404).json({ success: false, message: `잡을 찾을 수 없습니다: ${jobId}` });
    }
  });

  // 활성 잡 목록 (페이지 로드 시 진행 중인 잡 확인)
  app.get("/api/admin/voc/import/active", requireRole("admin"), (_req, res) => {
    res.json({ success: true, jobs: getActiveJobs() });
  });

  // 단일 잡 상태 조회 (폴링용)
  app.get("/api/admin/voc/import/job/:jobId", requireRole("admin"), (req, res) => {
    const { jobId } = req.params;
    const job = getJob(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: '잡을 찾을 수 없습니다.' });
    }
    const { subscribers: _, ...jobData } = job as any;
    return res.json({ success: true, job: jobData });
  });

  // 학습 이력 조회 (실시간 + 완료 이력)
  app.get("/api/admin/training/history", requireRole("admin"), (req, res) => {
    res.json({
      history: trainingProgressBroadcaster.getHistory(),
      activeJobs: trainingProgressBroadcaster.getActiveJobs(),
    });
  });

  app.get("/api/admin/voc/training-stats", requireRole("admin"), handleVocTrainingStats);
  
  // VOC 임베딩 모델 학습 API (epoch, batch size 설정 가능)
  app.post("/api/admin/voc/train-embedding", requireRole("admin"), handleVocEmbeddingTraining);
  app.get("/api/admin/voc/embedding-stats", requireRole("admin"), handleGetVocTrainingStats);

  // Training Data Statistics & Visualization API
  app.get("/api/admin/training-data/statistics", requireRole("admin"), async (req, res) => {
    try {
      const petitions = await storage.getAllPetitions();
      const feedbacks = await storage.getAllFeedbacks();
      const trainingDatasets = await storage.getAllTrainingDatasets();
      
      // 부서별 분포
      const departmentDistribution: Record<string, number> = {};
      petitions.forEach(p => {
        const dept = p.department || "미분류";
        departmentDistribution[dept] = (departmentDistribution[dept] || 0) + 1;
      });
      
      // 민원유형별 분포
      const categoryDistribution: Record<string, number> = {};
      petitions.forEach(p => {
        const cat = p.category || "미분류";
        categoryDistribution[cat] = (categoryDistribution[cat] || 0) + 1;
      });
      
      // 대분류별 분포
      const mainCategoryDistribution: Record<string, number> = {};
      petitions.forEach(p => {
        const cat = p.categoryMain || "미분류";
        mainCategoryDistribution[cat] = (mainCategoryDistribution[cat] || 0) + 1;
      });
      
      // 중분류별 분포
      const subCategoryDistribution: Record<string, number> = {};
      petitions.forEach(p => {
        const cat = p.categorySub || "미분류";
        subCategoryDistribution[cat] = (subCategoryDistribution[cat] || 0) + 1;
      });
      
      // 소분류별 분포
      const detailCategoryDistribution: Record<string, number> = {};
      petitions.forEach(p => {
        const cat = p.categoryDetail || "미분류";
        detailCategoryDistribution[cat] = (detailCategoryDistribution[cat] || 0) + 1;
      });
      
      // 월별 데이터 추이
      const monthlyTrend: Record<string, number> = {};
      petitions.forEach(p => {
        const date = new Date(p.createdAt);
        const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        monthlyTrend[monthKey] = (monthlyTrend[monthKey] || 0) + 1;
      });
      
      // 데이터 품질 통계
      const approvedFeedbacks = feedbacks.filter(f => f.usedForTraining === "approved");
      const rejectedFeedbacks = feedbacks.filter(f => f.usedForTraining === "rejected");
      
      // 텍스트 길이 분포
      const textLengthBuckets = {
        "0-100": 0,
        "100-300": 0,
        "300-500": 0,
        "500-1000": 0,
        "1000+": 0,
      };
      petitions.forEach(p => {
        const len = (p.content || "").length;
        if (len < 100) textLengthBuckets["0-100"]++;
        else if (len < 300) textLengthBuckets["100-300"]++;
        else if (len < 500) textLengthBuckets["300-500"]++;
        else if (len < 1000) textLengthBuckets["500-1000"]++;
        else textLengthBuckets["1000+"]++;
      });
      
      // 키워드 빈도 분석 (간단한 형태소 분석)
      const keywordFrequency: Record<string, number> = {};
      // 조사, 인사말, 종료말 제외
      const stopWords = [
        // 조사 및 어미
        "은", "는", "이", "가", "의", "를", "을", "에", "도", "와", "과", "로", "으로", "에서", "하고", "합니다", "있습니다", "입니다",
        // 인사말
        "안녕하세요", "안녕하십니까", "안녕", "반갑습니다", "좋은", "하루", "아침", "오후", "저녁", "되세요",
        "처음", "뵙겠습니다", "인사", "드립니다", "여쭤봅니다", "문의드립니다", "문의", "드려요",
        // 종료말
        "감사합니다", "감사드립니다", "감사해요", "고맙습니다", "고마워요", "수고하세요", "수고하셨습니다",
        "부탁드립니다", "부탁합니다", "바랍니다", "되길", "바래요", "건강하세요", "좋겠습니다",
        "답변", "부탁", "기다리겠습니다", "기다립니다", "주세요", "해주세요", "주시기", "바랍니다",
        // 일반적인 불용어
        "것", "등", "및", "또한", "그리고", "하지만", "그러나", "때문", "위해", "대한", "통해", "있는", "없는", "하는", "된", "되는"
      ];
      petitions.forEach(p => {
        const words = (p.content || "").split(/[\s,.!?;:()[\]{}'"]+/).filter(w => w.length >= 2);
        words.forEach(word => {
          if (!stopWords.includes(word) && word.length <= 20) {
            keywordFrequency[word] = (keywordFrequency[word] || 0) + 1;
          }
        });
      });
      
      // 상위 50개 키워드
      const topKeywords = Object.entries(keywordFrequency)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 50)
        .map(([word, count]) => ({ word, count }));
      
      // 부서별 키워드 분석
      const departmentKeywords: Record<string, Record<string, number>> = {};
      petitions.forEach(p => {
        const dept = p.department || "미분류";
        if (!departmentKeywords[dept]) departmentKeywords[dept] = {};
        const words = (p.content || "").split(/[\s,.!?;:()[\]{}'"]+/).filter(w => w.length >= 2 && w.length <= 20);
        words.forEach(word => {
          if (!stopWords.includes(word)) {
            departmentKeywords[dept][word] = (departmentKeywords[dept][word] || 0) + 1;
          }
        });
      });
      
      // 각 부서의 상위 10개 키워드
      const departmentTopKeywords = Object.entries(departmentKeywords).map(([dept, keywords]) => ({
        department: dept,
        keywords: Object.entries(keywords)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([word, count]) => ({ word, count }))
      }));
      
      // 데이터 완성도 분석
      const completenessStats = {
        withDepartment: petitions.filter(p => p.department).length,
        withCategory: petitions.filter(p => p.category).length,
        withMainCategory: petitions.filter(p => p.categoryMain).length,
        withResponse: petitions.filter(p => p.status === "answered" || p.status === "approved").length,
        withFeedback: feedbacks.length,
        total: petitions.length,
      };
      
      // 학습 가능 데이터 수 (승인된 피드백이 있는 민원)
      const trainableData = {
        total: approvedFeedbacks.length,
        byDepartment: {} as Record<string, number>
      };
      
      approvedFeedbacks.forEach(f => {
        const petition = petitions.find(p => p.id === f.petitionId);
        if (petition) {
          const dept = petition.department || "미분류";
          trainableData.byDepartment[dept] = (trainableData.byDepartment[dept] || 0) + 1;
        }
      });
      
      res.json({
        success: true,
        data: {
          summary: {
            totalPetitions: petitions.length,
            totalFeedbacks: feedbacks.length,
            approvedFeedbacks: approvedFeedbacks.length,
            rejectedFeedbacks: rejectedFeedbacks.length,
            totalDatasets: trainingDatasets.length,
            uniqueDepartments: Object.keys(departmentDistribution).length,
            uniqueCategories: Object.keys(categoryDistribution).length,
          },
          departmentDistribution: Object.entries(departmentDistribution)
            .sort((a, b) => b[1] - a[1])
            .map(([name, value]) => ({ name, value })),
          categoryDistribution: Object.entries(categoryDistribution)
            .sort((a, b) => b[1] - a[1])
            .map(([name, value]) => ({ name, value })),
          mainCategoryDistribution: Object.entries(mainCategoryDistribution)
            .sort((a, b) => b[1] - a[1])
            .map(([name, value]) => ({ name, value })),
          subCategoryDistribution: Object.entries(subCategoryDistribution)
            .sort((a, b) => b[1] - a[1])
            .map(([name, value]) => ({ name, value })),
          detailCategoryDistribution: Object.entries(detailCategoryDistribution)
            .sort((a, b) => b[1] - a[1])
            .map(([name, value]) => ({ name, value })),
          monthlyTrend: Object.entries(monthlyTrend)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([month, count]) => ({ month, count })),
          textLengthDistribution: Object.entries(textLengthBuckets)
            .map(([range, count]) => ({ range, count })),
          topKeywords,
          departmentTopKeywords,
          completenessStats,
          trainableData,
        }
      });
    } catch (error) {
      console.error("[training-stats] Error:", error);
      res.status(500).json({ success: false, message: "학습 데이터 통계 조회에 실패했습니다." });
    }
  });

  // Training Data Quality API
  app.get("/api/admin/training-data-quality", requireRole("admin"), async (req, res) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      
      const totalFeedbacks = feedbacks.length;
      const outlierCount = feedbacks.filter(f => f.isOutlier === "true").length;
      const approvedCount = feedbacks.filter(f => f.usedForTraining === "approved").length;
      const pendingCount = feedbacks.filter(f => f.usedForTraining === "pending").length;
      const rejectedCount = feedbacks.filter(f => f.usedForTraining === "rejected").length;
      
      // Quality score calculation (0-100)
      const qualityScore = totalFeedbacks > 0 
        ? Math.round((1 - (outlierCount / totalFeedbacks)) * (approvedCount / totalFeedbacks) * 100)
        : 0;
      
      res.json({
        totalFeedbacks,
        outlierCount,
        approvedCount,
        pendingCount,
        rejectedCount,
        qualityScore,
      });
    } catch (error) {
      console.error("[training-quality] Error:", error);
      res.status(500).json({ message: "학습 데이터 품질 정보를 가져오는데 실패했습니다." });
    }
  });

  // Detect Outliers API
  app.post("/api/admin/detect-outliers", requireRole("admin"), async (req, res) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      const outliers: Array<{ id: string; reason: string }> = [];
      
      for (const feedback of feedbacks) {
        if (feedback.isOutlier === "true") continue; // Skip already marked outliers
        
        const content = feedback.petitionContent || "";
        const response = feedback.humanEditedResponse || feedback.aiGeneratedResponse || "";
        
        let isOutlier = false;
        let outlierReason = "";
        
        // 1. Z-score based length check (too short or too long)
        if (content.length < 10) {
          isOutlier = true;
          outlierReason = "민원 내용이 너무 짧습니다 (10자 미만)";
        } else if (content.length > 5000) {
          isOutlier = true;
          outlierReason = "민원 내용이 너무 깁니다 (5000자 초과)";
        }
        
        // 2. Special character ratio check
        if (!isOutlier) {
          const specialCharCount = (content.match(/[!@#$%^&*()_+=\[\]{}|\\:";'<>?,./~`]/g) || []).length;
          const specialCharRatio = specialCharCount / content.length;
          if (specialCharRatio > 0.3) {
            isOutlier = true;
            outlierReason = "특수문자 비율이 높습니다 (30% 초과)";
          }
        }
        
        // 3. Repeated character pattern check
        if (!isOutlier) {
          const repeatedPattern = /(.)\1{10,}/g;
          if (repeatedPattern.test(content)) {
            isOutlier = true;
            outlierReason = "반복 문자 패턴이 감지되었습니다";
          }
        }
        
        // 4. Empty or placeholder response check
        if (!isOutlier && response.length < 20) {
          isOutlier = true;
          outlierReason = "AI 응답이 너무 짧습니다 (20자 미만)";
        }
        
        // 5. Meaningless content check (only numbers or symbols)
        if (!isOutlier) {
          const meaningfulText = content.replace(/[\d\s\W]/g, "");
          if (meaningfulText.length < 5) {
            isOutlier = true;
            outlierReason = "의미 있는 텍스트가 부족합니다";
          }
        }
        
        if (isOutlier) {
          await storage.updateFeedbackOutlier(feedback.id, "true", outlierReason);
          outliers.push({ id: feedback.id, reason: outlierReason });
        }
      }
      
      console.log(`[detect-outliers] Detected ${outliers.length} outliers`);
      
      res.json({
        success: true,
        outliers,
        totalChecked: feedbacks.length,
        message: `${outliers.length}개의 이상치가 탐지되었습니다.`,
      });
    } catch (error) {
      console.error("[detect-outliers] Error:", error);
      res.status(500).json({ 
        success: false, 
        message: "이상치 탐지에 실패했습니다.",
        error: String(error)
      });
    }
  });

  // Language Model Management routes
  app.get("/api/admin/llm-connection-status", requireRole("admin"), async (_req, res) => {
    const { isReplitLLMConfigured } = await import("./remote-llm");
    const { isRemoteModelStorageEnabled } = await import("./remote-model-store");
    res.json({ replitConfigured: isReplitLLMConfigured(), storageEnabled: isRemoteModelStorageEnabled() });
  });

  app.post("/api/admin/language-models/:id/test", requireRole("admin"), async (req, res) => {
    try {
      const model = await storage.getLanguageModel(req.params.id);
      if (!model) return res.status(404).json({ success: false, message: "언어 모델을 찾을 수 없습니다." });
      const { generateRemote } = await import("./remote-llm");
      await generateRemote(model, "Reply only with OK.", 16);
      res.json({ success: true, message: "언어 모델 연결 및 응답을 확인했습니다." });
    } catch (error) {
      res.status(400).json({ success: false, message: error instanceof Error && !error.name.includes("Zod")
        ? error.message : "원격 LLM 연결 설정을 확인하세요." });
    }
  });

  app.get("/api/admin/language-models", requireRole("admin"), async (req, res) => {
    try {
      const models = await storage.getAllLanguageModels();
      const { publicModel } = await import("./remote-llm");
      res.json(models.map(publicModel));
    } catch (error) {
      res.status(500).json({ message: "언어 모델 목록을 가져오는데 실패했습니다." });
    }
  });

  app.post("/api/admin/language-models", requireRole("admin"), async (req, res) => {
    try {
      const validatedData = insertLanguageModelSchema.parse(req.body);
      const { validateRemoteModel, publicModel } = await import("./remote-llm");
      validateRemoteModel(validatedData);
      const provider = validatedData.config?.provider;
      if (typeof provider === "string" && ["replit", "openai-compatible"].includes(provider)) {
        const { isRemoteModelStorageEnabled } = await import("./remote-model-store");
        if (!isRemoteModelStorageEnabled()) {
          return res.status(503).json({ message: "원격 모델 저장소가 비활성 상태입니다. 관리자가 테이블을 준비하고 REMOTE_LLM_STORAGE_ENABLED=true를 설정해야 합니다." });
        }
      }
      const model = await storage.createLanguageModel(validatedData);
      (await import("./response-cache")).responseCache.clear();
      res.status(201).json(publicModel(model));
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: "잘못된 데이터 형식입니다.", errors: error.errors });
      } else {
        res.status(400).json({ message: "언어 모델 생성에 실패했습니다. 연결 설정과 저장소 상태를 확인하세요." });
      }
    }
  });

  app.patch("/api/admin/language-models/:id", requireRole("admin"), async (req, res) => {
    try {
      const current = await storage.getLanguageModel(req.params.id);
      if (!current) return res.status(404).json({ message: "언어 모델을 찾을 수 없습니다." });
      const updates = insertLanguageModelSchema.partial().parse(req.body);
      const { validateRemoteModel, publicModel } = await import("./remote-llm");
      validateRemoteModel({ ...current, ...updates });
      const updatedModel = await storage.updateLanguageModel(req.params.id, updates);
      (await import("./response-cache")).responseCache.clear();
      if (!updatedModel) {
        return res.status(404).json({ message: "언어 모델을 찾을 수 없습니다." });
      }
      res.json(publicModel(updatedModel));
    } catch (error) {
      res.status(400).json({ message: "언어 모델 설정 또는 보안키 환경변수 이름을 확인하세요." });
    }
  });

  app.delete("/api/admin/language-models/:id", requireRole("admin"), async (req, res) => {
    try {
      const deleted = await storage.deleteLanguageModel(req.params.id);
      (await import("./response-cache")).responseCache.clear();
      if (!deleted) {
        return res.status(404).json({ message: "언어 모델을 찾을 수 없습니다." });
      }
      res.json({ message: "언어 모델이 삭제되었습니다." });
    } catch (error) {
      res.status(500).json({ message: "언어 모델 삭제에 실패했습니다." });
    }
  });

  app.post("/api/admin/language-models/restore-defaults", requireRole("admin"), async (req, res) => {
    try {
      await storage.restoreDefaultLanguageModels();
      const models = await storage.getAllLanguageModels();
      const { publicModel } = await import("./remote-llm");
      res.json({ 
        message: "기본 언어 모델이 복구되었습니다.",
        models: models.map(publicModel)
      });
    } catch (error) {
      res.status(500).json({ message: "언어 모델 복구에 실패했습니다." });
    }
  });

  app.get("/api/admin/language-models/priority/:type/:priority", requireRole("admin"), async (req, res) => {
    try {
      const { type, priority } = req.params;
      const models = await storage.getModelsByPriority(type, priority);
      const { publicModel } = await import("./remote-llm");
      res.json(models.map(publicModel));
    } catch (error) {
      res.status(500).json({ message: "언어 모델 목록을 가져오는데 실패했습니다." });
    }
  });

  // ===========================================
  // LSTM API (NVIDIA GPU / OpenVINO / CPU 자동 선택)
  // ===========================================
  
  // LSTM 시스템 정보 조회
  app.get("/api/admin/lstm/info", requireRole("admin"), async (req, res) => {
    try {
      const { getLSTMSystemInfo } = await import("./lstm-openvino-service");
      const info = await getLSTMSystemInfo();
      const trainingReadiness = await lstmTrainingReadiness();
      res.json({ success: true, data: { ...info, ...trainingReadiness } });
    } catch (error) {
      console.error("[lstm] Failed to get system info:", error);
      res.status(500).json({ 
        success: false, 
        message: "LSTM 시스템 정보를 가져오는데 실패했습니다.",
        error: String(error)
      });
    }
  });

  // LSTM 모델 변환 (Keras → OpenVINO)
  app.post("/api/admin/lstm/convert", requireRole("admin"), async (req, res) => {
    try {
      const { convertKerasToOpenVINO } = await import("./lstm-openvino-service");
      const result = await convertKerasToOpenVINO();
      res.json({ success: result.success, message: result.message });
    } catch (error) {
      console.error("[lstm] Failed to convert model:", error);
      res.status(500).json({ 
        success: false, 
        message: "LSTM 모델 변환에 실패했습니다.",
        error: String(error)
      });
    }
  });

  // LSTM 예측 (부서 분류)
  app.post("/api/admin/lstm/predict", requireAuth, async (req, res) => {
    try {
      const { text, topK = 3, device = "AUTO" } = req.body;
      
      if (!text) {
        return res.status(400).json({ success: false, message: "텍스트를 입력해주세요." });
      }

      const { predictWithLSTM, isLSTMAvailable } = await import("./lstm-openvino-service");
      
      const available = await isLSTMAvailable();
      if (!available) {
        return res.status(503).json({ 
          success: false, 
          message: "LSTM 모델이 준비되지 않았습니다. 먼저 모델을 학습해주세요."
        });
      }

      const result = await predictWithLSTM(text, { topK, device });
      
      if (result.error) {
        return res.status(500).json({ success: false, message: result.error });
      }

      res.json({ success: true, data: result });
    } catch (error) {
      console.error("[lstm] Prediction failed:", error);
      res.status(500).json({ 
        success: false, 
        message: "LSTM 예측에 실패했습니다.",
        error: String(error)
      });
    }
  });

  // LSTM 사용 가능 여부 확인
  app.get("/api/admin/lstm/available", requireAuth, async (req, res) => {
    try {
      const { isLSTMAvailable, getLSTMSystemInfo } = await import("./lstm-openvino-service");
      const available = await isLSTMAvailable();
      const info = await getLSTMSystemInfo();
      const trainingReadiness = await lstmTrainingReadiness();
      
      res.json({ 
        success: true, 
        available,
        ...trainingReadiness,
        gpu_accelerated: info.nvidia_gpu_available || info.intel_gpu_available,
        device: info.nvidia_gpu_available
          ? `NVIDIA GPU${info.nvidia_gpu_name ? ` (${info.nvidia_gpu_name})` : ' (CUDA)'}`
          : info.intel_gpu_available ? "Intel GPU (OpenVINO)" : "CPU"
      });
    } catch (error) {
      console.error("[lstm] Availability check failed:", error);
      res.status(500).json({ 
        success: false, 
        available: false,
        error: String(error)
      });
    }
  });

  let lstmTrainingRunning = false;
  // LSTM 모델 학습 (CPU에서 실행)
  app.post("/api/admin/lstm/train", requireRole("admin"), async (req, res) => {
    try {
      const { spawn } = await import("child_process");
      const path = await import("path");
      
      const readiness = await lstmTrainingReadiness();
      if (!readiness.trainingAvailable) return res.status(503).json({ success: false, message: readiness.trainingReason });
      if (lstmTrainingRunning) return res.status(409).json({ success: false, message: 'LSTM 학습이 이미 실행 중입니다.' });
      console.log("[lstm] Starting LSTM model training...");
      
      const trainingData = await storage.getAllPetitions();
      const validData = trainingData.filter(p => p.department && p.title && p.content);
      
      if (validData.length < 100) {
        return res.status(400).json({
          success: false,
          message: `학습 데이터가 부족합니다. 최소 100개 이상 필요합니다. (현재: ${validData.length}개)`
        });
      }
      
      const trainingJsonPath = path.join(process.cwd(), "ml", "data", "training-data.json");
      const trainingJson = validData.map(p => ({
        text: `${p.title} ${p.content}`,
        department: p.department
      }));
      
      const fs = await import("fs");
      fs.mkdirSync(path.dirname(trainingJsonPath), { recursive: true });
      fs.writeFileSync(trainingJsonPath, JSON.stringify(trainingJson, null, 2), "utf-8");
      
      console.log(`[lstm] Training data saved: ${validData.length} items`);
      
      lstmTrainingRunning = true;
      trainingProgressBroadcaster.sendProgress("cpu", "started", { modelType: "lstm", message: "LSTM CPU 학습 프로세스를 시작합니다." });
      const pythonProcess = spawn(process.env.LSTM_TRAINING_PYTHON || "python3", [
        path.join(process.cwd(), "ml", "scripts", "train-lstm.py")
      ], {
        cwd: process.cwd(),
        env: { ...process.env, PYTHONUNBUFFERED: "1", LSTM_AUTO_CONFIRM: "true", CUDA_VISIBLE_DEVICES: "" },
        stdio: ['pipe', 'pipe', 'pipe']
      });
      
      let stdout = "";
      let stderr = "";
      
      pythonProcess.stdout.on("data", (data) => {
        stdout += data.toString();
        console.log(`[lstm] ${data.toString()}`);
      });
      
      pythonProcess.stderr.on("data", (data) => {
        stderr += data.toString();
        console.error(`[lstm] stderr: ${data.toString()}`);
      });
      
      pythonProcess.on("error", (error) => { lstmTrainingRunning = false; trainingProgressBroadcaster.sendProgress('cpu', 'failed', { modelType: 'lstm', message: error.message }); });
      pythonProcess.on("close", (code) => {
        lstmTrainingRunning = false;
        trainingProgressBroadcaster.sendProgress('cpu', code === 0 ? 'completed' : 'failed', { modelType: 'lstm', message: code === 0 ? 'LSTM 학습 프로세스가 종료되었습니다. 결과 모델 검증·등록을 진행하세요.' : `LSTM 학습 실패 (종료 코드 ${code}): ${stderr.slice(-300)}` });
        if (code === 0) {
          console.log("[lstm] Training completed successfully");
        } else {
          console.error(`[lstm] Training failed with code ${code}`);
        }
      });
      
      res.json({
        success: true,
        message: `LSTM 모델 학습이 시작되었습니다. (학습 데이터: ${validData.length}개)`,
        dataCount: validData.length
      });
    } catch (error) {
      console.error("[lstm] Training initiation failed:", error);
      res.status(500).json({
        success: false,
        message: "LSTM 모델 학습 시작에 실패했습니다.",
        error: String(error)
      });
    }
  });

  // Response Template Management routes (부서별 답변 템플릿 관리)
  app.get("/api/admin/response-templates", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const templates = await storage.getAllResponseTemplates();
      
      // Department users only see their department's templates
      if (user.role === "department" && user.department) {
        const filteredTemplates = templates.filter(t => t.department === user.department);
        return res.json(filteredTemplates);
      }
      
      res.json(templates);
    } catch (error) {
      console.error("Failed to get response templates:", error);
      res.status(500).json({ message: "답변 템플릿 목록을 가져오는데 실패했습니다." });
    }
  });

  app.get("/api/admin/response-templates/department/:department", requireAuth, async (req, res) => {
    try {
      const { department } = req.params;
      const templates = await storage.getAllResponseTemplates();
      const departmentTemplates = templates.filter(t => t.department === department);
      res.json(departmentTemplates);
    } catch (error) {
      console.error("Failed to get department response templates:", error);
      res.status(500).json({ message: "부서별 답변 템플릿 목록을 가져오는데 실패했습니다." });
    }
  });

  app.post("/api/admin/response-templates", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { inquiryContent, department, responseContent, category, keywords } = req.body;

      if (!inquiryContent || !department || !responseContent || !category) {
        return res.status(400).json({ message: "필수 필드를 모두 입력해주세요." });
      }

      // Department users can only create templates for their own department
      if (user.role === "department" && user.department !== department) {
        return res.status(403).json({ message: "자신의 부서 템플릿만 생성할 수 있습니다." });
      }

      const template = await storage.createResponseTemplate({
        inquiryContent,
        department,
        responseContent,
        category,
        keywords: keywords || null,
      });

      res.status(201).json(template);
    } catch (error) {
      console.error("Failed to create response template:", error);
      res.status(500).json({ message: "답변 템플릿 생성에 실패했습니다." });
    }
  });

  app.patch("/api/admin/response-templates/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;
      const updates = req.body;

      const existingTemplate = await storage.getResponseTemplate(id);
      if (!existingTemplate) {
        return res.status(404).json({ message: "답변 템플릿을 찾을 수 없습니다." });
      }

      // Department users can only update their own department's templates
      if (user.role === "department" && user.department !== existingTemplate.department) {
        return res.status(403).json({ message: "자신의 부서 템플릿만 수정할 수 있습니다." });
      }

      const updatedTemplate = await storage.updateResponseTemplate(id, updates);
      res.json(updatedTemplate);
    } catch (error) {
      console.error("Failed to update response template:", error);
      res.status(500).json({ message: "답변 템플릿 업데이트에 실패했습니다." });
    }
  });

  app.delete("/api/admin/response-templates/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = req.params;

      const existingTemplate = await storage.getResponseTemplate(id);
      if (!existingTemplate) {
        return res.status(404).json({ message: "답변 템플릿을 찾을 수 없습니다." });
      }

      // Department users can only delete their own department's templates
      if (user.role === "department" && user.department !== existingTemplate.department) {
        return res.status(403).json({ message: "자신의 부서 템플릿만 삭제할 수 있습니다." });
      }

      // Use updateResponseTemplate with null to effectively delete (or implement delete in storage)
      await storage.deleteResponseTemplate(id);
      res.json({ message: "답변 템플릿이 삭제되었습니다." });
    } catch (error) {
      console.error("Failed to delete response template:", error);
      res.status(500).json({ message: "답변 템플릿 삭제에 실패했습니다." });
    }
  });

  // VOC 표준화 답변 템플릿 일괄 등록 (관리자 전용)
  app.post("/api/admin/response-templates/init-voc", requireRole("admin"), async (req, res) => {
    try {
      const { getAllVocTemplates } = await import("@shared/voc-standard-templates");
      const vocTemplates = getAllVocTemplates();
      
      const existingTemplates = await storage.getAllResponseTemplates();
      const existingCategories = new Set(existingTemplates.map(t => `${t.department}:${t.category}`));
      
      let created = 0;
      let skipped = 0;
      
      for (const template of vocTemplates) {
        const key = `${template.department}:${template.category}`;
        
        if (existingCategories.has(key)) {
          skipped++;
          continue;
        }
        
        await storage.createResponseTemplate({
          inquiryContent: template.inquiryContent,
          department: template.department,
          responseContent: template.responseContent,
          category: template.category,
          keywords: template.keywords,
        });
        
        existingCategories.add(key);
        created++;
      }
      
      console.log(`[voc-templates] Initialized ${created} VOC templates, skipped ${skipped} duplicates`);
      
      res.json({
        success: true,
        message: `VOC 표준 템플릿이 등록되었습니다.`,
        created,
        skipped,
        total: vocTemplates.length
      });
    } catch (error) {
      console.error("Failed to initialize VOC templates:", error);
      res.status(500).json({ message: "VOC 표준 템플릿 등록에 실패했습니다." });
    }
  });

  // VOC 표준화 템플릿 미리보기 (관리자 전용)
  app.get("/api/admin/response-templates/voc-preview", requireRole("admin"), async (req, res) => {
    try {
      const { getAllVocTemplates } = await import("@shared/voc-standard-templates");
      const vocTemplates = getAllVocTemplates();
      
      const existingTemplates = await storage.getAllResponseTemplates();
      const existingCategories = new Set(existingTemplates.map(t => `${t.department}:${t.category}`));
      
      const preview = vocTemplates.map(t => ({
        ...t,
        isNew: !existingCategories.has(`${t.department}:${t.category}`)
      }));
      
      const newCount = preview.filter(t => t.isNew).length;
      const existingCount = preview.filter(t => !t.isNew).length;
      
      res.json({
        templates: preview,
        summary: {
          total: preview.length,
          newTemplates: newCount,
          existingTemplates: existingCount
        }
      });
    } catch (error) {
      console.error("Failed to get VOC template preview:", error);
      res.status(500).json({ message: "VOC 템플릿 미리보기를 가져오는데 실패했습니다." });
    }
  });

  // User management (admin only)
  app.get("/api/admin/users", requireRole("admin"), async (req, res) => {
    try {
      const users = await storage.getAllUsers();
      // Don't send passwords to client
      const usersWithoutPasswords = users.map((user) => {
        const { password, ...userWithoutPassword } = user;
        return userWithoutPassword;
      });
      res.json(usersWithoutPasswords);
    } catch (error) {
      res.status(500).json({ message: "사용자 목록을 가져오는데 실패했습니다." });
    }
  });

  app.post("/api/admin/users", requireRole("admin"), async (req, res) => {
    try {
      const validatedData = insertUserSchema.parse(req.body);
      const newUser = await storage.createUser(validatedData);
      // Don't send password to client
      const { password, ...userWithoutPassword } = newUser;
      res.json(userWithoutPassword);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "입력 데이터가 올바르지 않습니다.", errors: error.errors });
      }
      res.status(500).json({ message: "사용자 생성에 실패했습니다." });
    }
  });

  // Import training data to Milvus (admin only)
  app.post("/api/admin/import-training-data", requireRole("admin"), async (req, res) => {
    try {
      console.log('[admin] Starting training data import...');
      
      // Read training data
      const fs = await import('fs');
      const trainingData = JSON.parse(fs.readFileSync('training-data-analysis.json', 'utf-8'));
      
      console.log(`[admin] Processing ${trainingData.totalSamples} training samples...`);
      
      let successCount = 0;
      let errorCount = 0;
      
      // Import in batches
      const batchSize = 10;
      for (let i = 0; i < trainingData.samples.length; i += batchSize) {
        const batch = trainingData.samples.slice(i, Math.min(i + batchSize, trainingData.samples.length));
        
        for (const sample of batch) {
          try {
            await milvusVectorStore.addTrainingSample(
              sample.title,
              sample.content,
              sample.department,
              sample.answer
            );
            successCount++;
            
            if (successCount % 50 === 0) {
              console.log(`[admin] Progress: ${successCount}/${trainingData.totalSamples}`);
            }
          } catch (error) {
            console.error(`[admin] Failed to import sample:`, error);
            errorCount++;
          }
        }
      }
      
      console.log(`[admin] Import complete: ${successCount} success, ${errorCount} errors`);
      
      res.json({
        message: '학습 데이터 임포트 완료',
        totalSamples: trainingData.totalSamples,
        successCount,
        errorCount,
        successRate: ((successCount / trainingData.totalSamples) * 100).toFixed(1) + '%'
      });
    } catch (error) {
      console.error('[admin] Training data import failed:', error);
      res.status(500).json({ 
        message: '학습 데이터 임포트에 실패했습니다.',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // RAG Data Management routes (admin only)
  app.post("/api/admin/rag/upload", requireRole("admin"), uploadMiddleware, handleRagDataUpload);
  app.post("/api/admin/rag/import-voc-parquet", requireRole("admin"), parquetUploadMiddleware, handleVocParquetImport);
  app.post("/api/admin/rag/import-voc-csv", requireRole("admin"), csvUploadMiddleware, handleVocCsvImport);
  app.post("/api/admin/rag/import-local-voc", requireRole("admin"), handleLocalVocImport);
  app.get("/api/admin/rag", requireRole("admin"), handleGetRagData);
  app.get("/api/admin/rag/department/:department", requireRole("admin"), handleGetRagDataByDepartment);
  app.delete("/api/admin/rag/:id", requireRole("admin"), handleDeleteRagData);

  // License routes
  registerLicenseRoutes(app);
  
  // AICC routes
  app.use('/api/aicc', createAiccRouter(storage, getWebSocketServer));
  
  // Call center integration routes
  app.use('/api/call-center', callCenterRouter);
  
  // Department Change Management (admin only)
  app.post("/api/departments/change", requireRole("admin"), async (req, res) => {
    try {
      const { oldDepartment, newDepartment, changeReason, effectiveDate } = insertDepartmentChangeHistorySchema.parse({
        ...req.body,
        changedBy: (req.user as User).id,
      });

      if (!oldDepartment || !newDepartment) {
        return res.status(400).json({ message: "이전 부서명과 새 부서명을 모두 입력해주세요." });
      }

      if (oldDepartment === newDepartment) {
        return res.status(400).json({ message: "이전 부서명과 새 부서명이 동일합니다." });
      }

      // 적용 날짜 확인 - null이거나 오늘/과거 날짜면 즉시 실행, 미래 날짜면 예약
      const now = new Date();
      now.setHours(0, 0, 0, 0); // 시간 정보 제거
      
      const effectiveDateObj = effectiveDate ? new Date(effectiveDate) : null;
      if (effectiveDateObj) {
        effectiveDateObj.setHours(0, 0, 0, 0);
      }
      
      const shouldExecuteNow = !effectiveDateObj || effectiveDateObj <= now;

      if (shouldExecuteNow) {
        // 즉시 실행: 레코드 생성하고 실행
        const historyResult = await dbSql`
          INSERT INTO department_change_history (
            old_department, 
            new_department, 
            changed_by, 
            change_reason, 
            effective_date,
            status,
            created_at
          )
          VALUES (
            ${oldDepartment},
            ${newDepartment},
            ${(req.user as User).id},
            ${changeReason || null},
            ${effectiveDateObj ? effectiveDateObj.toISOString() : null},
            'completed',
            NOW()
          )
          RETURNING id
        `;

        const changeId = historyResult[0].id;
        
        // 즉시 부서 변경 실행
        const affectedCounts = await executeDepartmentChange(oldDepartment, newDepartment, changeId);

        console.log(`[admin] Department changed immediately from "${oldDepartment}" to "${newDepartment}"`, affectedCounts);

        res.json({
          success: true,
          message: `부서명이 "${oldDepartment}"에서 "${newDepartment}"(으)로 즉시 변경되었습니다.`,
          affectedData: affectedCounts,
        });
      } else {
        // 예약: pending 상태로 저장만
        await dbSql`
          INSERT INTO department_change_history (
            old_department, 
            new_department, 
            changed_by, 
            change_reason, 
            effective_date,
            status,
            created_at
          )
          VALUES (
            ${oldDepartment},
            ${newDepartment},
            ${(req.user as User).id},
            ${changeReason || null},
            ${effectiveDateObj.toISOString()},
            'pending',
            NOW()
          )
        `;

        console.log(`[admin] Department change scheduled from "${oldDepartment}" to "${newDepartment}" on ${effectiveDateObj.toLocaleDateString('ko-KR')}`);

        res.json({
          success: true,
          message: `부서명 변경이 ${effectiveDateObj.toLocaleDateString('ko-KR')}에 예약되었습니다.`,
          scheduled: true,
          effectiveDate: effectiveDateObj.toISOString(),
        });
      }
    } catch (error) {
      console.error("[admin] Department change failed:", error);
      res.status(500).json({
        success: false,
        message: "부서 변경에 실패했습니다.",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  // Get department change history (admin only)
  app.get("/api/departments/change-history", requireRole("admin"), async (req, res) => {
    try {
      // users 테이블은 PostgreSQL에 없음 (MemStorage 사용) → JOIN 제거
      const result = await dbSql`
        SELECT 
          dch.id,
          dch.old_department,
          dch.new_department,
          dch.changed_by,
          dch.change_reason,
          dch.effective_date,
          dch.status,
          dch.affected_data,
          dch.created_at
         FROM department_change_history dch
         ORDER BY dch.created_at DESC
         LIMIT 100
      `;

      // 유니크 changed_by ID 목록으로 MemStorage에서 사용자명 일괄 조회
      const userIds = Array.from(new Set<string>(result.map((row: any) => row.changed_by).filter(Boolean)));
      const userMap: Record<string, string> = {};
      await Promise.all(
        userIds.map(async (uid: string) => {
          try {
            const user = await storage.getUser(uid);
            if (user) userMap[uid] = user.username;
          } catch {
            // 사용자 조회 실패 시 무시
          }
        })
      );

      const history = result.map((row: any) => ({
        id: row.id,
        oldDepartment: row.old_department,
        newDepartment: row.new_department,
        changedBy: row.changed_by,
        changedByUsername: userMap[row.changed_by] || row.changed_by || "알 수 없음",
        changeReason: row.change_reason,
        effectiveDate: row.effective_date,
        status: row.status,
        affectedData: row.affected_data ? JSON.parse(row.affected_data) : {},
        createdAt: row.created_at,
      }));

      res.json({
        success: true,
        data: history,
      });
    } catch (error) {
      console.error("[admin] Failed to get department change history:", error);
      res.status(500).json({
        success: false,
        message: "부서 변경 이력 조회에 실패했습니다.",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  // Get all unique departments (admin only)
  app.get("/api/departments/list", requireRole("admin"), async (req, res) => {
    try {
      // Get departments from MemStorage instead of direct database query
      const petitions = await storage.getAllPetitions();
      const users = await storage.getAllUsers();
      const approvalLines = await storage.getAllApprovalLines();
      
      // Collect unique departments from all sources
      const departmentSet = new Set<string>();
      
      petitions.forEach(p => {
        if (p.department) departmentSet.add(p.department);
      });
      
      users.forEach(u => {
        if (u.department) departmentSet.add(u.department);
      });
      
      approvalLines.forEach(al => {
        if (al.department) departmentSet.add(al.department);
      });
      
      // Sort departments alphabetically
      const departments = Array.from(departmentSet).sort((a, b) => a.localeCompare(b, 'ko'));

      res.json({
        success: true,
        data: departments,
      });
    } catch (error) {
      console.error("[admin] Failed to get departments list:", error);
      res.status(500).json({
        success: false,
        message: "부서 목록 조회에 실패했습니다.",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  // ==================== 민원 분류 코드 API ====================
  
  // Get all petition categories
  app.get("/api/petition-categories", requireAuth, async (req, res) => {
    try {
      const categories = await storage.getAllPetitionCategories();
      res.json({ success: true, data: categories });
    } catch (error) {
      console.error("Failed to get petition categories:", error);
      res.status(500).json({ success: false, message: "분류 코드 조회에 실패했습니다." });
    }
  });

  // Get petition categories hierarchy
  app.get("/api/petition-categories/hierarchy", requireAuth, async (req, res) => {
    try {
      const hierarchy = await storage.getPetitionCategoriesHierarchy();
      res.json({ success: true, data: hierarchy });
    } catch (error) {
      console.error("Failed to get petition categories hierarchy:", error);
      res.status(500).json({ success: false, message: "분류 계층 조회에 실패했습니다." });
    }
  });

  // Get petition categories by level
  app.get("/api/petition-categories/level/:level", requireAuth, async (req, res) => {
    try {
      const { level } = req.params;
      if (!["type", "main", "sub", "detail"].includes(level)) {
        return res.status(400).json({ success: false, message: "유효하지 않은 분류 레벨입니다." });
      }
      const categories = await storage.getPetitionCategoriesByLevel(level);
      res.json({ success: true, data: categories });
    } catch (error) {
      console.error("Failed to get petition categories by level:", error);
      res.status(500).json({ success: false, message: "분류 코드 조회에 실패했습니다." });
    }
  });

  // Get petition categories by parent
  app.get("/api/petition-categories/parent/:parentCode", requireAuth, async (req, res) => {
    try {
      const { parentCode } = req.params;
      const categories = await storage.getPetitionCategoriesByParent(decodeURIComponent(parentCode));
      res.json({ success: true, data: categories });
    } catch (error) {
      console.error("Failed to get petition categories by parent:", error);
      res.status(500).json({ success: false, message: "하위 분류 조회에 실패했습니다." });
    }
  });

  // Create petition category (admin only)
  app.post("/api/petition-categories", requireRole("admin"), async (req, res) => {
    try {
      const { level, code, name, parentCode, department, description, keywords, sortOrder } = req.body;
      
      if (!level || !code || !name) {
        return res.status(400).json({ success: false, message: "레벨, 코드, 이름은 필수입니다." });
      }

      if (!["type", "main", "sub", "detail"].includes(level)) {
        return res.status(400).json({ success: false, message: "유효하지 않은 분류 레벨입니다." });
      }

      const category = await storage.createPetitionCategory({
        level,
        code,
        name,
        parentCode: parentCode || null,
        department: department || null,
        description: description || null,
        keywords: keywords || null,
        sortOrder: sortOrder || "0",
      });

      res.json({ success: true, data: category });
    } catch (error) {
      console.error("Failed to create petition category:", error);
      res.status(500).json({ success: false, message: "분류 코드 생성에 실패했습니다." });
    }
  });

  // Update petition category (admin only)
  app.patch("/api/petition-categories/:id", requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;

      const category = await storage.updatePetitionCategory(id, updates);
      if (!category) {
        return res.status(404).json({ success: false, message: "분류 코드를 찾을 수 없습니다." });
      }

      res.json({ success: true, data: category });
    } catch (error) {
      console.error("Failed to update petition category:", error);
      res.status(500).json({ success: false, message: "분류 코드 수정에 실패했습니다." });
    }
  });

  // Delete petition category (admin only)
  app.delete("/api/petition-categories/:id", requireRole("admin"), async (req, res) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deletePetitionCategory(id);
      
      if (!deleted) {
        return res.status(404).json({ success: false, message: "분류 코드를 찾을 수 없습니다." });
      }

      res.json({ success: true, message: "분류 코드가 삭제되었습니다." });
    } catch (error) {
      console.error("Failed to delete petition category:", error);
      res.status(500).json({ success: false, message: "분류 코드 삭제에 실패했습니다." });
    }
  });

  // Initialize default categories (admin only)
  app.post("/api/petition-categories/initialize", requireRole("admin"), async (req, res) => {
    try {
      await storage.initializeDefaultCategories();
      const categories = await storage.getAllPetitionCategories();
      res.json({ success: true, data: categories, message: "기본 분류 코드가 초기화되었습니다." });
    } catch (error) {
      console.error("Failed to initialize default categories:", error);
      res.status(500).json({ success: false, message: "기본 분류 초기화에 실패했습니다." });
    }
  });

  // Update petition categories (department edit)
  app.patch("/api/petitions/:id/categories", requireAuth, async (req, res) => {
    try {
      const { id } = req.params;
      const { category, categoryMain, categorySub, categoryDetail, department } = req.body;

      const petition = await storage.getPetition(id);
      if (!petition) {
        return res.status(404).json({ success: false, message: "민원을 찾을 수 없습니다." });
      }

      const updates: Partial<Petition> = {};
      if (category !== undefined) updates.category = category;
      if (categoryMain !== undefined) updates.categoryMain = categoryMain;
      if (categorySub !== undefined) updates.categorySub = categorySub;
      if (categoryDetail !== undefined) updates.categoryDetail = categoryDetail;
      if (department !== undefined) updates.department = department;

      const updatedPetition = await storage.updatePetition(id, updates);
      res.json({ success: true, data: updatedPetition });
    } catch (error) {
      console.error("Failed to update petition categories:", error);
      res.status(500).json({ success: false, message: "민원 분류 수정에 실패했습니다." });
    }
  });
  
  const httpServer = createServer(app);
  
  // Training Progress WebSocket (noServer mode)
  const trainingWss = new WebSocketServer({ noServer: true });
  
  trainingWss.on('connection', (ws) => {
    console.log('[WebSocket] Training progress client connected');
    trainingProgressBroadcaster.addClient(ws);
    
    ws.send(JSON.stringify({
      type: 'cpu',
      status: 'connected',
      message: '학습 진행률 알림이 연결되었습니다.',
      timestamp: new Date().toISOString()
    }));
  });
  
  // AICC Chat WebSocket (noServer mode)
  const chatWsServer = initializeChatWebSocket(httpServer);
  routeConnectionClosers.set(httpServer, () => {
    // Prevent new upgrades before terminating the currently accepted sockets.
    httpServer.removeAllListeners('upgrade');
    chatWsServer.close();
    for (const client of trainingWss.clients) {
      try { client.terminate(); } catch (error) { console.error('[server] Training socket shutdown failed:', error); }
    }
    trainingWss.close();
  });
  
  // Manual upgrade handling for multiple WebSocket servers
  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const pathname = new URL(request.url || '', `http://${request.headers.host}`).pathname;
      console.log(`[WebSocket] Upgrade request for: ${pathname}`);
      
      if (pathname === '/ws/training-progress') {
        trainingWss.handleUpgrade(request, socket, head, (ws) => {
          trainingWss.emit('connection', ws, request);
        });
      } else if (pathname === '/ws/chat') {
        chatWsServer.handleUpgrade(request, socket, head);
      } else {
        console.log(`[WebSocket] Unknown path: ${pathname}`);
        socket.destroy();
      }
    } catch (error) {
      console.error('[WebSocket] Upgrade error:', error);
      socket.destroy();
    }
  });
  
  console.log('[WebSocket] Training progress server initialized on /ws/training-progress');
  console.log('[AICC WebSocket] Chat server initialized on /ws/chat');
  
  return httpServer;
}
