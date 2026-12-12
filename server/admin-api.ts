import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { storage } from "./storage";
import { evaluateAssignments } from "./assignment-evaluation";
import { evaluateCurrentClassifier } from "./current-model-evaluation";
import { MINON_CLASSIFIER_VERSION } from "./department-neighbor-ranking";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { parse } from "csv-parse/sync";
import iconv from "iconv-lite";
import multer from "multer";
import * as bcrypt from "bcrypt";
import { trainingProgressBroadcaster } from "./training-progress";
import { milvusVectorStore, getDepartmentRecommendation } from "./milvus-vector-store";
import { createImportJob, updateJobProgress, completeJob, failJob } from "./import-jobs";

const trainingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }
});
export const trainingDataUploadMiddleware = trainingUpload.single('file');
export const answerKeyUploadMiddleware = trainingUpload.single('file');

const loginSchema = z.object({
  username: z.string(),
  password: z.string(),
});

export async function handleAdminLogin(req: Request, res: Response) {
  try {
    const { username, password } = loginSchema.parse(req.body);
    
    const user = await storage.getUserByUsername(username);
    if (user && user.role === "admin" && user.isActive === "true" && await bcrypt.compare(password, user.password)) {
      return new Promise<void>((resolve) => {
        req.login(user, (loginError) => {
          if (loginError) {
            res.status(500).json({ success: false, message: "로그인 세션을 생성할 수 없습니다." });
          } else {
            res.json({
              success: true,
              message: "로그인 성공",
              user: { username: user.username, role: "administrator" }
            });
          }
          resolve();
        });
      });
    }
    
    return res.status(401).json({
      success: false,
      message: "아이디 또는 비밀번호가 일치하지 않습니다."
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "잘못된 요청입니다."
    });
  }
}

export async function handleEmbeddingModelTraining(_req: Request, res: Response) {
  return res.status(501).json({ success: false, code: 'WEIGHT_TRAINING_NOT_IMPLEMENTED', message: '웹 서버의 임베딩 가중치 재학습은 구현되어 있지 않습니다. 데이터 관리의 VOC 답변 임포트는 검색 벡터를 생성하며 모델 가중치를 변경하지 않습니다.' });
}

export async function handleDepartmentClassificationAccuracy(req: Request, res: Response) {
  try {
    const petitions = await storage.getAllPetitions();
    const receivedPetitions = petitions.filter(p => p.status !== '임시저장' && p.department && p.content);
    
    const accuracyStart = performance.now();
    
    const departmentStats = new Map<string, { total: number; correct: number; highConfidence: number }>();
    
    // Sample for real-time classification (limit to 300 for performance)
    const sampleSize = Math.min(300, receivedPetitions.length);
    const samplePetitions = receivedPetitions.slice(0, sampleSize);
    
    let processedCount = 0;
    
    for (const petition of samplePetitions) {
      const actualDept = petition.department!;
      if (!departmentStats.has(actualDept)) {
        departmentStats.set(actualDept, { total: 0, correct: 0, highConfidence: 0 });
      }
      
      const stats = departmentStats.get(actualDept)!;
      stats.total++;
      
      try {
        // 전체 분류 파이프라인 사용 (벡터 + 키워드 + AI)
        const recommendation = await getDepartmentRecommendation(petition.content!.substring(0, 500));
        const predictedDept = recommendation.department;

        const actualNorm = actualDept.replace(/처$/, '').replace(/팀$/, '').replace(/부$/, '').replace(/센터$/, '').replace(/역$/, '').replace(/원$/, '');
        const predictedNorm = predictedDept.replace(/처$/, '').replace(/팀$/, '').replace(/부$/, '').replace(/센터$/, '').replace(/역$/, '').replace(/원$/, '');

        const isCorrect = actualNorm === predictedNorm ||
                         actualDept === predictedDept ||
                         actualDept.includes(predictedNorm) ||
                         predictedDept.includes(actualNorm);

        if (isCorrect) stats.correct++;
        if ((recommendation.confidence || 0) >= 0.75) stats.highConfidence++;
        
        processedCount++;
        if (processedCount % 30 === 0) {
          await new Promise(resolve => setImmediate(resolve));
        }
      } catch (err) {
        // Classification error - count as incorrect
      }
    }
    
    const accuracyResults = Array.from(departmentStats.entries()).map(([department, stats]) => ({
      department,
      total: stats.total,
      correct: stats.correct,
      highConfidence: stats.highConfidence,
      accuracy: stats.total > 0 ? (stats.correct / stats.total) * 100 : 0
    }));
    
    const totalPetitions = samplePetitions.length;
    const totalCorrect = accuracyResults.reduce((sum, r) => sum + r.correct, 0);
    const overallAccuracy = totalPetitions > 0 ? (totalCorrect / totalPetitions) * 100 : 0;
    
    const accuracyEnd = performance.now();
    const accuracyTime = accuracyEnd - accuracyStart;
    
    return res.json({
      success: true,
      overallAccuracy: Math.round(overallAccuracy * 100) / 100,
      totalPetitions,
      totalCorrect,
      sampleSize,
      departmentResults: accuracyResults.sort((a, b) => b.accuracy - a.accuracy),
      processingTimeMs: Math.round(accuracyTime),
      evaluationMethod: "real_classification",
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('[accuracy] Classification accuracy error:', error);
    return res.status(500).json({
      success: false,
      message: "정확도 측정 중 오류가 발생했습니다."
    });
  }
}

export async function handleTrainingDataUpload(req: Request, res: Response) {
  try {
    console.log('[Training Data Upload] 요청 수신');
    
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "파일이 업로드되지 않았습니다."
      });
    }
    
    const { name, description } = req.body;
    const originalName = req.file.originalname;
    if (!/\.(csv|json)$/i.test(originalName)) return res.status(400).json({ success: false, message: 'CSV 또는 JSON 파일을 등록하세요.' });
    const fileType = /\.csv$/i.test(originalName) ? 'csv' : 'json';
    
    const uploadDir = path.join(process.cwd(), "data", "uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    const filename = `training_${Date.now()}.${fileType}`;
    const filePath = path.join(uploadDir, filename);
    
    let fileBuffer = req.file.buffer;
    const encoding = detectEncoding(fileBuffer);
    let processedContent: string;
    if (encoding !== 'utf-8') {
      processedContent = iconv.decode(fileBuffer, encoding);
    } else {
      processedContent = fileBuffer.toString('utf-8');
    }
    
    fs.writeFileSync(filePath, processedContent, 'utf-8');
    
    let recordCount = 0;
    let parsedRecords: any[] = [];
    
    if (fileType === 'csv') {
      try {
        parsedRecords = parse(processedContent, {
          columns: true,
          skip_empty_lines: true,
          relaxColumnCount: true,
          bom: true
        });
        recordCount = parsedRecords.length;
      } catch (parseError) {
        console.error('[Training Data Upload] CSV 파싱 오류:', parseError);
        throw new Error(`CSV 파싱 실패: ${parseError instanceof Error ? parseError.message : '알 수 없는 오류'}`);
      }
    } else if (fileType === 'json') {
      try {
        parsedRecords = JSON.parse(processedContent);
        recordCount = Array.isArray(parsedRecords) ? parsedRecords.length : 1;
      } catch (jsonError) {
        console.error('[Training Data Upload] JSON 파싱 오류:', jsonError);
        throw new Error(`JSON 파싱 실패: ${jsonError instanceof Error ? jsonError.message : '알 수 없는 오류'}`);
      }
    }
    
    const dataset = await storage.createTrainingDataset({
      name: name || `학습 데이터 ${new Date().toLocaleString('ko-KR')}`,
      description: description || null,
      fileType,
      filePath,
      recordCount: recordCount.toString(),
      status: "uploaded"
    });
    
    console.log(`[Training Data Upload] 성공: ${dataset.id}, ${recordCount}개 레코드`);
    
    return res.json({
      success: true,
      message: "학습 데이터가 업로드되었습니다.",
      dataset,
      preview: parsedRecords.slice(0, 5)
    });
  } catch (error) {
    console.error('[Training Data Upload] 오류:', error);
    return res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "학습 데이터 업로드 중 오류가 발생했습니다."
    });
  }
}

function detectEncoding(buffer: Buffer): string {
  try { new TextDecoder('utf-8', { fatal: true }).decode(buffer); return 'utf-8'; }
  catch { return 'cp949'; }
}

export async function handleAnswerKeyUpload(req: Request, res: Response) {
  try {
    console.log('[Answer Key Upload] 요청 수신');
    
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "파일이 업로드되지 않았습니다."
      });
    }
    
    const { name, description } = req.body;
    const originalName = req.file.originalname;
    if (!/\.(csv|json)$/i.test(originalName)) return res.status(400).json({ success: false, message: 'CSV 또는 JSON 파일을 등록하세요.' });
    const fileType = /\.csv$/i.test(originalName) ? 'csv' : 'json';
    
    const uploadDir = path.join(process.cwd(), "data", "uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    const filename = `answerkey_${Date.now()}.${fileType}`;
    const filePath = path.join(uploadDir, filename);
    
    let fileBuffer = req.file.buffer;
    const encoding = detectEncoding(fileBuffer);
    let processedContent: string;
    if (encoding !== 'utf-8') {
      processedContent = iconv.decode(fileBuffer, encoding);
    } else {
      processedContent = fileBuffer.toString('utf-8');
    }
    
    fs.writeFileSync(filePath, processedContent, 'utf-8');
    
    let recordCount = 0;
    let parsedRecords: any[] = [];
    
    if (fileType === 'csv') {
      try {
        parsedRecords = parse(processedContent, {
          columns: true,
          skip_empty_lines: true,
          relaxColumnCount: true,
          bom: true
        });
        recordCount = parsedRecords.length;
      } catch (parseError) {
        console.error('[Answer Key Upload] CSV 파싱 오류:', parseError);
        throw new Error(`CSV 파싱 실패: ${parseError instanceof Error ? parseError.message : '알 수 없는 오류'}`);
      }
    } else if (fileType === 'json') {
      try {
        parsedRecords = JSON.parse(processedContent);
        recordCount = Array.isArray(parsedRecords) ? parsedRecords.length : 1;
      } catch (jsonError) {
        console.error('[Answer Key Upload] JSON 파싱 오류:', jsonError);
        throw new Error(`JSON 파싱 실패: ${jsonError instanceof Error ? jsonError.message : '알 수 없는 오류'}`);
      }
    }
    
    const answerKey = await storage.createAnswerKey({
      name: name || `정답지 ${new Date().toLocaleString('ko-KR')}`,
      description: description || null,
      fileType,
      filePath,
      recordCount: recordCount.toString()
    });
    
    console.log(`[Answer Key Upload] 성공: ${answerKey.id}, ${recordCount}개 레코드`);
    
    return res.json({
      success: true,
      message: "정답지가 업로드되었습니다.",
      answerKey,
      preview: parsedRecords.slice(0, 5)
    });
  } catch (error) {
    console.error('[Answer Key Upload] 오류:', error);
    return res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "정답지 업로드 중 오류가 발생했습니다."
    });
  }
}

export async function handleAnswerKeyEvaluation(req: Request, res: Response) {
  try {
    const answerKey = req.body?.answerKeyId ? await storage.getAnswerKey(req.body.answerKeyId) : (await storage.getAllAnswerKeys())[0];
    if (!answerKey) return res.status(400).json({ success: false, message: '데이터 관리에서 부서 정답지를 먼저 등록하세요. 민원번호 또는 민원제목명·민원내용과 정답 부서가 필요합니다.' });
    const content = fs.readFileSync(answerKey.filePath, 'utf8');
    const records = answerKey.fileType === 'csv' ? parse(content, { columns: true, bom: true, skip_empty_lines: true }) : JSON.parse(content);
    if (!Array.isArray(records) || !records.length) return res.status(400).json({ success: false, message: '정답지에 평가할 행이 없습니다.' });
    const start = performance.now();
    const result = evaluateAssignments(await storage.getAllPetitions(), records);
    if (!result.totalPetitions) return res.status(400).json({ success: false, message: '정답지와 일치하는 고유 민원이 없습니다. 열 이름, 민원번호 또는 제목·내용을 확인하세요.', ...result });
    const processingTimeMs = Math.round(performance.now() - start);
    const evaluationContext = { method: 'stored_assignment_vs_answer_key', datasetHash: createHash('sha256').update(content).digest('hex'), datasetName: answerKey.name, totalRows: result.totalRows, invalidRows: result.invalidRows, unmatchedRows: result.unmatchedRows, ambiguousRows: result.ambiguousRows, note: '저장된 부서 배정과 정답지를 비교합니다. 현재 모델의 새 추론이나 학습 전후 비교가 아닙니다.' };
    await storage.updateAnswerKey(answerKey.id, { evaluationResult: { ...result, processingTimeMs } });
    await storage.createAccuracyHistory({ measurementType: 'assignment', overallAccuracy: result.overallAccuracy.toFixed(2), totalPetitions: String(result.totalPetitions), totalCorrect: String(result.totalCorrect), departmentResults: result.departmentResults, processingTimeMs: String(processingTimeMs), evaluationContext });
    return res.json({ success: true, ...result, processingTimeMs, evaluationContext });
  } catch (error) { return res.status(400).json({ success: false, message: error instanceof Error ? error.message : '정답지 평가에 실패했습니다.' }); }
}

let currentEvaluationRunning = false;
export async function handleMeasureAccuracy(req: Request, res: Response) {
  if (req.body?.mode !== 'current_model') return handleAnswerKeyEvaluation(req, res);
  const limit = req.body.maxRecords ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return res.status(400).json({ success: false, message: '현재 모델 재분류는 1~500건의 표본으로 평가하세요.' });
  if (currentEvaluationRunning) return res.status(409).json({ success: false, message: '현재 모델 평가가 이미 실행 중입니다.' });
  currentEvaluationRunning = true;
  try {
    const key = req.body.answerKeyId ? await storage.getAnswerKey(req.body.answerKeyId) : (await storage.getAllAnswerKeys())[0];
    if (!key) return res.status(400).json({ success: false, message: '데이터 관리에서 민원내용과 정답 부서가 있는 정답지를 먼저 등록하세요.' });
    const text = fs.readFileSync(key.filePath, 'utf8');
    const records = key.fileType === 'csv' ? parse(text, { columns: true, bom: true, skip_empty_lines: true }) : JSON.parse(text);
    if (!Array.isArray(records)) return res.status(400).json({ success: false, message: '정답지는 행 배열이어야 합니다.' });
    const { localLLM } = await import('./local-llm'); await localLLM.initialize();
    const start = performance.now();
    const result = await evaluateCurrentClassifier(records, limit, getDepartmentRecommendation);
    if (!result.totalPetitions) return res.status(400).json({ success: false, message: '민원내용과 정답 부서가 있는 평가 행이 없습니다.', ...result });
    const processingTimeMs = Math.round(performance.now() - start);
    const evaluationContext = { method: 'current_model_sample', datasetHash: createHash('sha256').update(text).digest('hex'),
      classificationVersion: process.env.MINON_MODEL ? MINON_CLASSIFIER_VERSION : 'legacy-keyword-vector',
      pipeline: process.env.MINON_MODEL ? 'MINON 원시 코사인 검색·중복 제거·거리 가중 5-NN' : '키워드·벡터·폴백을 포함한 운영 부서 추천',
      modelName: localLLM.getLoadedModelName(), datasetName: key.name, ...result, departmentResults: undefined, note: '질문만 현재 부서 분류 파이프라인에 전달한 고정 표본 평가입니다. 정답 부서는 채점에만 사용합니다. 검색·학습 데이터와의 중복이 있어 일반화 정확도나 외부 전수 평가로 해석하지 마세요.' };
    await storage.createAccuracyHistory({ measurementType: 'current_model', overallAccuracy: result.overallAccuracy.toFixed(2), totalPetitions: String(result.totalPetitions), totalCorrect: String(result.totalCorrect), departmentResults: result.departmentResults, processingTimeMs: String(processingTimeMs), evaluationContext });
    return res.json({ success: true, ...result, processingTimeMs, evaluationContext });
  } catch (error) { return res.status(500).json({ success: false, message: error instanceof Error ? error.message : '현재 모델 평가에 실패했습니다.' }); }
  finally { currentEvaluationRunning = false; }
}

export async function handleGetAccuracyHistory(req: Request, res: Response) {
  try {
    const histories = await storage.getAllAccuracyHistory();
    
    const initialAccuracy = await storage.getLatestAccuracyByType("initial");
    const afterTrainingAccuracy = await storage.getLatestAccuracyByType("after_training");
    
    return res.json({
      success: true,
      initialAccuracy,
      afterTrainingAccuracy,
      latestEvaluation: histories[0] || null,
      allHistory: histories
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "정확도 히스토리 조회 중 오류가 발생했습니다."
    });
  }
}

export async function handleExportTrainingData(req: Request, res: Response) {
  try {
    const petitions = await storage.getAllPetitions();
    const feedbacks = await storage.getApprovedFeedbacks();
    
    const trainingData = [];
    
    for (const feedback of feedbacks) {
      trainingData.push({
        content: feedback.humanEditedResponse 
          ? feedback.petitionContent 
          : feedback.petitionContent,
        department: feedback.department,
        category: feedback.category,
        response: feedback.humanEditedResponse || feedback.aiGeneratedResponse,
        isHumanEdited: !!feedback.humanEditedResponse,
        rating: feedback.rating,
        timestamp: feedback.createdAt
      });
    }
    
    for (const petition of petitions) {
      if (!feedbacks.find(fb => fb.petitionId === petition.id)) {
        trainingData.push({
          content: petition.content,
          department: petition.department,
          category: petition.category || "일반",
          petitionNumber: petition.petitionNumber,
          timestamp: petition.createdAt
        });
      }
    }
    
    const exportData = {
      metadata: {
        exportDate: new Date().toISOString(),
        totalSamples: trainingData.length,
        feedbackSamples: feedbacks.length,
        petitionSamples: petitions.length,
        description: "AI-RAR 시스템 학습 데이터 - LSTM 및 KoBERT 모델 학습용"
      },
      data: trainingData
    };
    
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="training_data_${Date.now()}.json"`);
    
    return res.json(exportData);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "학습 데이터 내보내기 중 오류가 발생했습니다."
    });
  }
}

export async function handlePretrainFromDataset(req: Request, res: Response) {
  try {
    const { datasetId, batchSize = 100, maxRecords } = req.body;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000 || (maxRecords !== undefined && (!Number.isInteger(maxRecords) || maxRecords < 1))) return res.status(400).json({ success: false, message: '배치 크기는 1~1000 정수, 최대 건수는 양의 정수여야 합니다.' });
    
    if (!datasetId) {
      return res.status(400).json({
        success: false,
        message: "데이터셋 ID가 필요합니다."
      });
    }
    
    const dataset = await storage.getTrainingDataset(datasetId);
    if (!dataset) {
      return res.status(404).json({
        success: false,
        message: "데이터셋을 찾을 수 없습니다."
      });
    }
    
    if (!fs.existsSync(dataset.filePath)) {
      return res.status(404).json({
        success: false,
        message: "데이터셋 파일을 찾을 수 없습니다."
      });
    }
    
    trainingProgressBroadcaster.sendProgress('cpu', 'started', {
      modelType: 'embedding',
      message: '검색 벡터 등록 데이터를 로드하고 있습니다...',
      progress: 0
    });
    
    const fileContent = fs.readFileSync(dataset.filePath);
    const buffer = Buffer.from(fileContent);
    
    let decodedContent: string;
    const firstBytes = buffer.slice(0, 3);
    if (firstBytes[0] === 0xEF && firstBytes[1] === 0xBB && firstBytes[2] === 0xBF) {
      decodedContent = buffer.slice(3).toString('utf-8');
    } else {
      decodedContent = buffer.toString('utf-8');
    }
    
    let records: any[];
    if (dataset.fileType === 'csv') {
      records = parse(decodedContent, {
        columns: true,
        skip_empty_lines: true,
        relaxColumnCount: true,
        bom: true
      });
    } else {
      records = JSON.parse(decodedContent);
    }
    
    const totalRecords = maxRecords ? Math.min(records.length, maxRecords) : records.length;
    const recordsToProcess = records.slice(0, totalRecords);
    
    trainingProgressBroadcaster.sendProgress('cpu', 'progress', {
      modelType: 'embedding',
      message: `${totalRecords}건의 데이터를 벡터화합니다...`,
      progress: 5
    });
    
    await milvusVectorStore.initialize();
    
    let processedCount = 0;
    let errorCount = 0;
    const startTime = Date.now();
    
    for (let i = 0; i < recordsToProcess.length; i += batchSize) {
      const batch = recordsToProcess.slice(i, i + batchSize);
      
      for (const record of batch) {
        try {
          const title = record['민원제목명'] || record['title'] || record['제목'] || '';
          const content = record['민원내용'] || record['content'] || record['내용'] || '';
          const department = record['민원담당부서'] || record['department'] || record['부서'] || '';
          
          if (title && department) {
            await milvusVectorStore.addTrainingSample(
              title,
              content || title,
              department,
              ''
            );
            processedCount++;
          }
        } catch (error) {
          errorCount++;
          console.error(`[Pretrain] Error processing record ${i}:`, error);
        }
      }
      
      const progress = Math.round((i / recordsToProcess.length) * 90) + 5;
      trainingProgressBroadcaster.sendProgress('cpu', 'progress', {
        modelType: 'embedding',
        message: `벡터화 진행 중... (${processedCount}/${totalRecords})`,
        progress
      });
      
      if (i + batchSize < recordsToProcess.length) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
    
    const endTime = Date.now();
    const trainingTimeMs = endTime - startTime;
    
    await storage.updateTrainingDataset(datasetId, {
      status: 'indexed',
      trainingResult: {
        totalRecords: processedCount,
        successRecords: processedCount,
        failedRecords: errorCount,
        processingTimeMs: trainingTimeMs,
        errorMessages: errorCount > 0 ? [`${errorCount}건의 레코드 처리 실패`] : undefined
      },
      updatedAt: new Date()
    });
    
    trainingProgressBroadcaster.sendProgress('cpu', 'completed', {
      modelType: 'embedding',
      message: `검색 벡터 등록 완료: ${processedCount}건 처리됨`,
      progress: 100
    });
    
    await milvusVectorStore.forceSaveFallbackVectors();
    
    return res.json({
      success: true,
      message: `검색 벡터 등록이 완료되었습니다. ${processedCount}건 처리됨.`,
      result: {
        processedCount,
        errorCount,
        totalRecords,
        trainingTimeMs
      }
    });
    
  } catch (error) {
    console.error('[Pretrain] Error:', error);
    
    trainingProgressBroadcaster.sendProgress('cpu', 'failed', {
      modelType: 'embedding',
      message: '검색 벡터 등록 중 오류가 발생했습니다.',
      progress: 0
    });
    
    return res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "검색 벡터 등록 중 오류가 발생했습니다."
    });
  }
}

// ─── VOC 백그라운드 처리 (잡 시스템) ────────────────────────────────────────

async function processVocImportBackground(
  jobId: string,
  csvPath: string,
  maxRecords: number,
  ragLimit: number
): Promise<void> {
  let writeStream: fs.WriteStream | null = null;

  try {
    updateJobProgress(jobId, { stage: 'CSV 파일 분석 중...', current: 0, total: 0, percentage: 2 });

    const rawData = fs.readFileSync(csvPath);
    const utf8Content = rawData.toString('utf-8');
    let csvData: string;
    if (utf8Content.includes('민원') || utf8Content.includes('답변') || utf8Content.includes('처')) {
      csvData = utf8Content.replace(/^\uFEFF/, '');
    } else {
      csvData = iconv.decode(rawData, 'euc-kr');
    }

    const records: any[] = parse(csvData, {
      columns: true, skip_empty_lines: true, trim: true, relax_column_count: true,
    });
    csvData = '';

    const totalRecords = Math.min(records.length, maxRecords);
    console.log(`[VOC Import Job ${jobId}] CSV 로드: ${totalRecords}/${records.length}건`);

    updateJobProgress(jobId, { stage: `총 ${records.length}건 중 ${totalRecords}건 처리 시작`, current: 0, total: totalRecords, percentage: 5 });

    await milvusVectorStore.initialize();

    const trainingDataPath = path.join(process.cwd(), 'ml', 'data');
    if (!fs.existsSync(trainingDataPath)) fs.mkdirSync(trainingDataPath, { recursive: true });
    const trainingJsonlPath = path.join(trainingDataPath, 'voc-training-data.jsonl');
    writeStream = fs.createWriteStream(trainingJsonlPath, { flags: 'a' });

    let processedCount = 0;
    let skippedCount = 0;
    const departmentStats: Record<string, number> = {};
    const categoryStats: Record<string, number> = {};
    const petitionTypeStats: Record<string, number> = {};
    const startTime = Date.now();

    // RAG 등록 대상 수집 (나중에 bulkImportVocData로 배치 처리)
    const ragCandidates: Array<{
      petition_number: string; title: string; department: string;
      category_main: string; category_sub: string; content: string; response: string;
    }> = [];

    // Phase 1: CSV 파싱 + JSONL 쓰기 + RAG 후보 수집 (70% 진행)
    const batchSize = 200;
    for (let batchStart = 0; batchStart < totalRecords; batchStart += batchSize) {
      const batchEnd = Math.min(batchStart + batchSize, totalRecords);

      for (let i = batchStart; i < batchEnd; i++) {
        const record = records[i];
        try {
          const title = String(record['민원제목명'] || '').trim();
          const department = String(record['민원담당부서'] || '').trim();
          const content = String(record['민원내용'] || '').trim();
          const response = String(record['회신내용'] || '').trim();
          const petitionType = String(record['민원유형'] || '').trim();
          const categoryMain = String(record['민원유형대분류'] || '').trim();
          const categorySub = String(record['민원유형중분류'] || '').trim();
          const categoryDetail = String(record['민원유형소분류'] || '').trim();

          if (!title || !content || content.length < 10) { skippedCount++; continue; }

          writeStream.write(JSON.stringify({
            title, content: content.substring(0, 2000), department, petitionType,
            categoryMain, categorySub, categoryDetail,
            response: response.substring(0, 3000), timestamp: new Date().toISOString()
          }) + '\n');

          if (ragCandidates.length < ragLimit && response.length > 50) {
            ragCandidates.push({
              petition_number: `voc_${processedCount + 1}`,
              title: title.substring(0, 500),
              department: department || '영업기획처',
              category_main: categoryMain,
              category_sub: categorySub,
              content: content.substring(0, 1000),
              response: response.substring(0, 2000),
            });
          }

          if (department) departmentStats[department] = (departmentStats[department] || 0) + 1;
          if (categoryMain) categoryStats[categoryMain] = (categoryStats[categoryMain] || 0) + 1;
          if (petitionType) petitionTypeStats[petitionType] = (petitionTypeStats[petitionType] || 0) + 1;
          processedCount++;
        } catch (_) { skippedCount++; }
      }

      const elapsedSec = (Date.now() - startTime) / 1000;
      const speed = elapsedSec > 0 ? Math.round(processedCount / elapsedSec) : 0;
      const remaining = totalRecords - batchEnd;
      const eta = speed > 0 ? Math.round(remaining / speed) : 0;
      const percentage = Math.round((batchEnd / totalRecords) * 65) + 5;
      updateJobProgress(jobId, {
        stage: '데이터 처리 중...',
        current: processedCount, total: totalRecords, percentage,
        speed: `${speed}건/초`,
        eta: eta > 60 ? `${Math.round(eta / 60)}분` : `${eta}초`,
        ragAdded: ragCandidates.length,
      });

      await new Promise(resolve => setImmediate(resolve));
    }

    await new Promise<void>((resolve, reject) => {
      if (writeStream) { writeStream.end(() => resolve()); writeStream!.on('error', reject); }
      else resolve();
    });
    writeStream = null;

    // Phase 2: RAG 벡터 배치 등록 (bulkImportVocData — EMBED_BATCH=32 내부 배치화)
    let ragAddedCount = 0;
    if (ragCandidates.length > 0) {
      updateJobProgress(jobId, {
        stage: `RAG 벡터 일괄 등록 중 (0/${ragCandidates.length}건)...`,
        current: processedCount, total: totalRecords, percentage: 70,
        ragAdded: 0,
      });

      const ragResult = await milvusVectorStore.bulkImportVocData(
        ragCandidates,
        (processed, total) => {
          ragAddedCount = processed;
          const pct = 70 + Math.round((processed / total) * 25);
          updateJobProgress(jobId, {
            stage: `RAG 벡터 등록 중... ${processed.toLocaleString()}/${total.toLocaleString()}건`,
            current: processedCount, total: totalRecords, percentage: pct,
            ragAdded: processed,
          });
        }
      );
      ragAddedCount = ragResult.imported;
      console.log(`[VOC Import Job ${jobId}] RAG 등록: ${ragAddedCount}건 성공, ${ragResult.failed}건 실패`);
    }

    await milvusVectorStore.forceSaveFallbackVectors();

    const processingTimeMs = Date.now() - startTime;
    const topDepartments = Object.entries(departmentStats).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topCategories = Object.entries(categoryStats).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topPetitionTypes = Object.entries(petitionTypeStats).sort((a, b) => b[1] - a[1]).slice(0, 10);

    console.log(`[VOC Import Job ${jobId}] 완료: ${processedCount}건 처리, ${ragAddedCount}건 RAG, ${skippedCount}건 스킵, ${processingTimeMs}ms`);

    completeJob(jobId, {
      processedCount, skippedCount, ragAddedCount, totalRecords, processingTimeMs,
      trainingDataPath: trainingJsonlPath,
      topDepartments, topCategories, topPetitionTypes,
      departmentStats, categoryStats, petitionTypeStats,
      message: `VOC 데이터 가져오기 완료: ${processedCount}건 처리됨 (RAG: ${ragAddedCount}건)`,
    });

  } catch (error: any) {
    console.error(`[VOC Import Job ${jobId}] 오류:`, error);
    if (writeStream) try { writeStream.end(); } catch (_) {}
    failJob(jobId, error?.message || 'VOC 임포트 중 알 수 없는 오류가 발생했습니다.');
  }
}

// VOC 데이터 일괄 가져오기 (학습 + RAG 등록) — 비동기 백그라운드 잡 방식
export async function handleVocDataImport(req: Request, res: Response) {
  try {
    const maxRecords = parseInt(req.query.maxRecords as string) || 10000;
    const ragLimit = parseInt(req.query.ragLimit as string) || 5000;

    const csvPath = fs.existsSync('./data/voc_data_output.csv')
      ? './data/voc_data_output.csv'
      : './ml/data/voc_training_data.csv';

    if (!fs.existsSync(csvPath)) {
      return res.status(404).json({ success: false, message: 'VOC 데이터 파일을 찾을 수 없습니다.' });
    }

    const job = createImportJob('voc-csv-import');
    res.json({ success: true, jobId: job.id, message: '백그라운드에서 VOC 임포트를 시작합니다.' });

    // 백그라운드 처리 (await 없이 실행)
    processVocImportBackground(job.id, csvPath, maxRecords, ragLimit).catch(err => {
      console.error('[VOC Import] 백그라운드 처리 오류:', err);
    });

  } catch (error: any) {
    console.error('[VOC Import] 핸들러 오류:', error);
    return res.status(500).json({ success: false, message: error?.message || '서버 오류가 발생했습니다.' });
  }
}

// VOC 학습 데이터 통계 조회
export async function handleVocTrainingStats(req: Request, res: Response) {
  try {
    const trainingJsonlPath = path.join(process.cwd(), 'ml', 'data', 'voc-training-data.jsonl');
    
    if (!fs.existsSync(trainingJsonlPath)) {
      return res.json({
        success: true,
        stats: {
          totalRecords: 0,
          departmentDistribution: {},
          categoryDistribution: {},
          lastUpdated: null
        }
      });
    }

    const content = fs.readFileSync(trainingJsonlPath, 'utf-8');
    const lines = content.split('\n').filter(line => line.trim());
    
    const departmentStats: Record<string, number> = {};
    const categoryStats: Record<string, number> = {};
    const petitionTypeStats: Record<string, number> = {};

    for (const line of lines) {
      try {
        const record = JSON.parse(line);
        
        if (record.department) {
          departmentStats[record.department] = (departmentStats[record.department] || 0) + 1;
        }
        if (record.categoryMain) {
          categoryStats[record.categoryMain] = (categoryStats[record.categoryMain] || 0) + 1;
        }
        if (record.petitionType) {
          petitionTypeStats[record.petitionType] = (petitionTypeStats[record.petitionType] || 0) + 1;
        }
      } catch (e) {
        continue;
      }
    }

    const fileStats = fs.statSync(trainingJsonlPath);

    return res.json({
      success: true,
      stats: {
        totalRecords: lines.length,
        departmentDistribution: departmentStats,
        categoryDistribution: categoryStats,
        petitionTypeDistribution: petitionTypeStats,
        lastUpdated: fileStats.mtime.toISOString(),
        fileSizeBytes: fileStats.size
      }
    });

  } catch (error) {
    console.error('[VOC Stats] Error:', error);
    return res.status(500).json({
      success: false,
      message: 'VOC 학습 데이터 통계 조회 중 오류가 발생했습니다.'
    });
  }
}

/**
 * 답변 품질 자동 평가 API
 * - 벡터 유사도 기반 답변 정확도 측정
 * - VOC 학습 데이터 대비 유사성 분석
 * - 부서별/유형별 품질 통계
 */
export async function handleResponseQualityMeasurement(req: Request, res: Response) {
  try {
    const startTime = performance.now();
    const { sampleSize = 100 } = req.body;
    
    // Get all responses with their associated petitions
    const responses = await storage.getAllResponses();
    const petitions = await storage.getAllPetitions();
    
    // Create petition lookup map
    const petitionMap = new Map(petitions.map(p => [p.id, p]));
    
    // Sample responses for evaluation
    const sampleResponses = responses.slice(0, Math.min(sampleSize, responses.length));
    
    interface QualityMetrics {
      responseId: string;
      petitionId: string;
      department: string;
      relevanceScore: number;
      completenessScore: number;
      vocSimilarityScore: number;
      overallQuality: number;
    }
    
    const qualityResults: QualityMetrics[] = [];
    const departmentStats: Record<string, { total: number; sumQuality: number; count: number }> = {};
    
    for (const response of sampleResponses) {
      const petition = petitionMap.get(response.petitionId);
      if (!petition) continue;
      
      // 1. Relevance Score: Check if response addresses petition content
      const relevanceScore = calculateRelevanceScore(petition.content, response.content);
      
      // 2. Completeness Score: Check response structure
      const completenessScore = calculateCompletenessScore(response.content);
      
      // 3. VOC Similarity Score: Compare with learned VOC responses
      let vocSimilarityScore = 0;
      try {
        const similarVocs = await milvusVectorStore.searchSimilar(response.content, 3);
        if (similarVocs.length > 0) {
          vocSimilarityScore = similarVocs.reduce((sum, v) => sum + (v.similarity || 0), 0) / similarVocs.length;
        }
      } catch (e) {
        vocSimilarityScore = 0.5; // Default if search fails
      }
      
      // 4. Overall Quality: Weighted average
      const overallQuality = (relevanceScore * 0.4) + (completenessScore * 0.3) + (vocSimilarityScore * 0.3);
      
      qualityResults.push({
        responseId: response.id,
        petitionId: petition.id,
        department: petition.department,
        relevanceScore: Math.round(relevanceScore * 100) / 100,
        completenessScore: Math.round(completenessScore * 100) / 100,
        vocSimilarityScore: Math.round(vocSimilarityScore * 100) / 100,
        overallQuality: Math.round(overallQuality * 100) / 100
      });
      
      // Aggregate by department
      if (!departmentStats[petition.department]) {
        departmentStats[petition.department] = { total: 0, sumQuality: 0, count: 0 };
      }
      departmentStats[petition.department].sumQuality += overallQuality;
      departmentStats[petition.department].count += 1;
    }
    
    // Calculate department averages
    const departmentResults = Object.entries(departmentStats).map(([dept, stats]) => ({
      department: dept,
      averageQuality: Math.round((stats.sumQuality / stats.count) * 100) / 100,
      sampleCount: stats.count,
      qualityPercentage: Math.round((stats.sumQuality / stats.count) * 100)
    })).sort((a, b) => b.averageQuality - a.averageQuality);
    
    // Calculate overall statistics
    const totalQuality = qualityResults.reduce((sum, r) => sum + r.overallQuality, 0);
    const avgRelevance = qualityResults.reduce((sum, r) => sum + r.relevanceScore, 0) / qualityResults.length;
    const avgCompleteness = qualityResults.reduce((sum, r) => sum + r.completenessScore, 0) / qualityResults.length;
    const avgVocSimilarity = qualityResults.reduce((sum, r) => sum + r.vocSimilarityScore, 0) / qualityResults.length;
    const overallAverage = totalQuality / qualityResults.length;
    
    const endTime = performance.now();
    
    console.log(`[Response Quality] Measured ${qualityResults.length} responses, avg quality: ${(overallAverage * 100).toFixed(1)}%`);
    
    return res.json({
      success: true,
      overallQuality: Math.round(overallAverage * 100 * 100) / 100,
      metrics: {
        relevanceScore: Math.round(avgRelevance * 100 * 100) / 100,
        completenessScore: Math.round(avgCompleteness * 100 * 100) / 100,
        vocSimilarityScore: Math.round(avgVocSimilarity * 100 * 100) / 100
      },
      totalResponses: responses.length,
      sampledResponses: qualityResults.length,
      departmentResults,
      processingTimeMs: Math.round(endTime - startTime),
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    console.error('[Response Quality] Error:', error);
    return res.status(500).json({
      success: false,
      message: '답변 품질 측정 중 오류가 발생했습니다.'
    });
  }
}

/**
 * 관련성 점수 계산: 민원 내용과 답변의 키워드 일치도
 */
function calculateRelevanceScore(petitionContent: string, responseContent: string): number {
  // Extract key terms from petition
  const petitionWords = extractKeywords(petitionContent);
  const responseWords = new Set(responseContent.toLowerCase().split(/\s+/));
  
  if (petitionWords.length === 0) return 0.5;
  
  // Count how many petition keywords appear in response
  let matchCount = 0;
  for (const word of petitionWords) {
    if (responseWords.has(word) || responseContent.toLowerCase().includes(word)) {
      matchCount++;
    }
  }
  
  // Base score from keyword matching
  const keywordScore = matchCount / petitionWords.length;
  
  // Bonus for addressing common petition patterns
  let patternBonus = 0;
  if (responseContent.includes('안녕하') || responseContent.includes('고객님')) patternBonus += 0.1;
  if (responseContent.includes('감사') || responseContent.includes('죄송')) patternBonus += 0.1;
  if (responseContent.includes('문의') || responseContent.includes('요청')) patternBonus += 0.05;
  
  return Math.min(1, keywordScore * 0.7 + patternBonus + 0.2);
}

/**
 * 완전성 점수 계산: 답변 구조의 완성도
 */
function calculateCompletenessScore(responseContent: string): number {
  let score = 0;
  const content = responseContent;
  
  // Check for greeting (인사말)
  if (content.includes('안녕하') || content.includes('고객님') || content.includes('안녕하십니까')) {
    score += 0.2;
  }
  
  // Check for acknowledgment (감사/사과)
  if (content.includes('감사') || content.includes('죄송') || content.includes('불편')) {
    score += 0.15;
  }
  
  // Check for main content length (sufficient explanation)
  if (content.length > 100) score += 0.1;
  if (content.length > 200) score += 0.1;
  if (content.length > 300) score += 0.1;
  
  // Check for closing (마무리)
  if (content.includes('감사드립니다') || content.includes('부탁드립니다') || content.includes('드림')) {
    score += 0.15;
  }
  
  // Check for signature (서명)
  if (content.includes('AI-PMP') || content.includes('AI-PMP') || content.includes('담당자')) {
    score += 0.1;
  }
  
  // Check for specific information patterns
  if (content.includes('안내') || content.includes('설명') || content.includes('처리')) {
    score += 0.1;
  }
  
  return Math.min(1, score);
}

/**
 * 키워드 추출 (간단한 한국어 키워드 추출)
 */
function extractKeywords(text: string): string[] {
  // Remove common particles and extract meaningful words
  const stopWords = new Set(['은', '는', '이', '가', '을', '를', '의', '에', '로', '으로', '와', '과', '도', '만', '에서', '부터', '까지', '하다', '있다', '없다', '되다', '않다']);
  
  const words = text.toLowerCase()
    .replace(/[^\w\sㄱ-ㅎ가-힣]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !stopWords.has(w));
  
  // Return unique keywords (using Array.from for Set compatibility)
  return Array.from(new Set(words)).slice(0, 20);
}

/**
 * VOC 데이터 기반 임베딩 모델 학습 API
 * 가중치 학습 미구현: 명시적 501 반환 (벡터 등록과 구분)
 */
export async function handleVocEmbeddingTraining(req: Request, res: Response) {
  return handleEmbeddingModelTraining(req, res);
}

export async function handleGetVocTrainingStats(req: Request, res: Response) {
  try {
    const vocFilePath = fs.existsSync(path.join(process.cwd(), 'data', 'voc_data_output.csv'))
      ? path.join(process.cwd(), 'data', 'voc_data_output.csv')
      : path.join(process.cwd(), 'ml', 'data', 'voc_training_data.csv');
    
    if (!fs.existsSync(vocFilePath)) {
      return res.json({
        success: true,
        available: false,
        message: "VOC 데이터 파일이 없습니다. data/voc_data_output.csv 파일을 배치해주세요."
      });
    }
    
    const fileStats = fs.statSync(vocFilePath);
    const fileSizeMB = (fileStats.size / (1024 * 1024)).toFixed(2);
    
    const raw = fs.readFileSync(vocFilePath);
    const lineCount = parse(iconv.decode(raw, detectEncoding(raw)), { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true }).length;
    await milvusVectorStore.initialize();
    const vectorCount = milvusVectorStore.getVectorCount();

    return res.json({
      success: true,
      available: true,
      filePath: vocFilePath,
      fileSizeMB,
      totalRecords: lineCount,
      vectorsInStore: vectorCount,
      lastModified: fileStats.mtime.toISOString()
    });
    
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "VOC 통계 조회 중 오류가 발생했습니다."
    });
  }
}
