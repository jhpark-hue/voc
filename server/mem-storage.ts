import * as crypto from "crypto";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as bcrypt from "bcrypt";
import { FatalCryptoError, validatePiiEncryptionKey } from "./pii-crypto";
import { encryptSnapshotPii as encryptSnapshotWithPii, restoreSnapshotPii } from "./storage-transform";
import {
  isPackagedSeedBootstrapHash,
  isLegacyBootstrapHash,
  passwordForBootstrapHashRotation,
  resolveBootstrapPassword,
} from "./bootstrap-credentials";
import { canonicalizeAiccSettings, REQUIRED_AICC_SETTINGS } from "./aicc-settings";
import { type User, type InsertUser, type ApprovalLine, type InsertApprovalLine, type Petition, type InsertPetition, type Response, type InsertResponse, type ResponseTemplate, type InsertResponseTemplate, type ResponseFeedback, type InsertResponseFeedback, type LanguageModel, type InsertLanguageModel, type TrainingDataset, type InsertTrainingDataset, type AnswerKey, type InsertAnswerKey, type AccuracyHistory, type InsertAccuracyHistory, type IntegrationSetting, type InsertIntegrationSetting, type License, type InsertLicense, type AiccSetting, type InsertAiccSetting, type UpdateAiccSetting, type ChatSession, type InsertChatSession, type ChatMessage, type InsertChatMessage, type AiccStatistic, type InsertAiccStatistic, type CallCenterIntegration, type InsertCallCenterIntegration, type CallRecord, type InsertCallRecord, type RagData, type InsertRagData, type PetitionCategory, type InsertPetitionCategory, type DeadlineExtension, type InsertDeadlineExtension, type UserSignature, type InsertUserSignature, type ApprovalHistory, type InsertApprovalHistory, insertAiccSettingSchema, updateAiccSettingSchema } from "@shared/schema";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getAllUsers(): Promise<User[]>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<Omit<User, 'id'>>): Promise<User>;
  deleteUser(id: string): Promise<void>;
  
  // 결재 라인 관련 메서드
  getAllApprovalLines(): Promise<ApprovalLine[]>;
  getApprovalLineByDepartment(department: string): Promise<ApprovalLine | undefined>;
  createApprovalLine(approvalLine: InsertApprovalLine): Promise<ApprovalLine>;
  updateApprovalLine(id: string, updates: Partial<Omit<ApprovalLine, 'id' | 'createdAt' | 'updatedAt'>>): Promise<ApprovalLine>;
  deleteApprovalLine(id: string): Promise<void>;
  
  getPetition(id: string): Promise<Petition | undefined>;
  getPetitionByNumber(petitionNumber: string): Promise<Petition | undefined>;
  getAllPetitions(): Promise<Petition[]>;
  getPendingPetitionsCount(department: string, daysThreshold: number): Promise<number>;
  createPetition(petition: InsertPetition): Promise<Petition>;
  convertChatSessionToPetition(sessionId: string, petition: InsertPetition): Promise<Petition>;
  updatePetition(id: string, updates: Partial<Petition>): Promise<Petition | undefined>;
  clearAllPetitions(): Promise<void>;
  
  getResponse(id: string): Promise<Response | undefined>;
  getResponseByPetitionId(petitionId: string): Promise<Response | undefined>;
  getAllResponses(): Promise<Response[]>;
  createResponse(response: InsertResponse): Promise<Response>;
  updateResponse(id: string, updates: Partial<Response>): Promise<Response | undefined>;
  
  // 답변 템플릿 관련 메서드
  getResponseTemplate(id: string): Promise<ResponseTemplate | undefined>;
  getAllResponseTemplates(): Promise<ResponseTemplate[]>;
  createResponseTemplate(template: InsertResponseTemplate): Promise<ResponseTemplate>;
  updateResponseTemplate(id: string, updates: Partial<ResponseTemplate>): Promise<ResponseTemplate | undefined>;
  deleteResponseTemplate(id: string): Promise<boolean>;
  findSimilarResponseTemplates(inquiryContent: string, department?: string, limit?: number): Promise<ResponseTemplate[]>;
  
  // 답변 피드백 학습 데이터 관련 메서드
  saveResponseFeedback(feedback: InsertResponseFeedback): Promise<ResponseFeedback>;
  getAllFeedbacks(): Promise<ResponseFeedback[]>;
  getFeedbackByPetitionId(petitionId: string): Promise<ResponseFeedback | undefined>;
  updateFeedbackStatus(id: string, status: string): Promise<ResponseFeedback | undefined>;
  updateFeedbackOutlier(id: string, isOutlier: string, outlierReason: string | null): Promise<ResponseFeedback | undefined>;
  updateFeedbackSatisfaction(id: string, score: string, comments: string | null): Promise<ResponseFeedback | undefined>;
  getSatisfactionStatistics(): Promise<{ average: number; total: number; distribution: Record<string, number> }>;
  getApprovedFeedbacks(): Promise<ResponseFeedback[]>;
  
  // 언어 모델 관련 메서드
  getLanguageModel(id: string): Promise<LanguageModel | undefined>;
  getAllLanguageModels(): Promise<LanguageModel[]>;
  createLanguageModel(model: InsertLanguageModel): Promise<LanguageModel>;
  updateLanguageModel(id: string, updates: Partial<LanguageModel>): Promise<LanguageModel | undefined>;
  deleteLanguageModel(id: string): Promise<boolean>;
  getActiveModels(type?: string): Promise<LanguageModel[]>;
  getModelsByPriority(type: string, priority: string): Promise<LanguageModel[]>;
  
  // 학습 데이터셋 관련 메서드
  getTrainingDataset(id: string): Promise<TrainingDataset | undefined>;
  getAllTrainingDatasets(): Promise<TrainingDataset[]>;
  getTrainingDatasetByPath(filePath: string): Promise<TrainingDataset | undefined>;
  createTrainingDataset(dataset: InsertTrainingDataset): Promise<TrainingDataset>;
  updateTrainingDataset(id: string, updates: Partial<TrainingDataset>): Promise<TrainingDataset | undefined>;
  deleteTrainingDataset(id: string): Promise<boolean>;
  
  // 정답지 관련 메서드
  getAnswerKey(id: string): Promise<AnswerKey | undefined>;
  getAllAnswerKeys(): Promise<AnswerKey[]>;
  createAnswerKey(answerKey: InsertAnswerKey): Promise<AnswerKey>;
  updateAnswerKey(id: string, updates: Partial<AnswerKey>): Promise<AnswerKey | undefined>;
  deleteAnswerKey(id: string): Promise<boolean>;
  
  // 정확도 히스토리 관련 메서드
  getAccuracyHistory(id: string): Promise<AccuracyHistory | undefined>;
  getAllAccuracyHistory(): Promise<AccuracyHistory[]>;
  getLatestAccuracyByType(measurementType: string): Promise<AccuracyHistory | undefined>;
  createAccuracyHistory(history: InsertAccuracyHistory): Promise<AccuracyHistory>;
  
  // 외부 시스템 연계 설정 관련 메서드
  getIntegrationSetting(id: string): Promise<IntegrationSetting | undefined>;
  getAllIntegrationSettings(): Promise<IntegrationSetting[]>;
  createIntegrationSetting(setting: InsertIntegrationSetting): Promise<IntegrationSetting>;
  updateIntegrationSetting(id: string, updates: Partial<IntegrationSetting>): Promise<IntegrationSetting | undefined>;
  deleteIntegrationSetting(id: string): Promise<boolean>;
  getActiveIntegrationSettings(): Promise<IntegrationSetting[]>;
  
  // 라이선스 관련 메서드
  getLicense(id: string): Promise<License | undefined>;
  getLicenseByKey(licenseKey: string): Promise<License | undefined>;
  getAllLicenses(): Promise<License[]>;
  getActiveLicense(): Promise<License | undefined>;
  createLicense(license: InsertLicense): Promise<License>;
  updateLicense(id: string, updates: Partial<License>): Promise<License | undefined>;
  deleteLicense(id: string): Promise<boolean>;
  
  // AICC 설정 관련 메서드
  getAiccSetting(id: string): Promise<AiccSetting | undefined>;
  getAiccSettingByFeature(featureName: string): Promise<AiccSetting | undefined>;
  getAllAiccSettings(): Promise<AiccSetting[]>;
  createAiccSetting(setting: InsertAiccSetting): Promise<AiccSetting>;
  updateAiccSetting(id: string, updates: UpdateAiccSetting): Promise<AiccSetting | undefined>;
  
  // 채팅 세션 관련 메서드
  getChatSession(id: string): Promise<ChatSession | undefined>;
  getAllChatSessions(): Promise<ChatSession[]>;
  getActiveChatSessions(): Promise<ChatSession[]>;
  createChatSession(session: InsertChatSession): Promise<ChatSession>;
  updateChatSession(id: string, updates: Partial<ChatSession>): Promise<ChatSession | undefined>;
  closeChatSession(id: string): Promise<ChatSession | undefined>;
  
  // 채팅 메시지 관련 메서드
  getChatMessage(id: string): Promise<ChatMessage | undefined>;
  getChatMessagesBySession(sessionId: string): Promise<ChatMessage[]>;
  createChatMessage(message: InsertChatMessage): Promise<ChatMessage>;
  updateChatMessage(id: string, updates: Partial<ChatMessage>): Promise<ChatMessage | undefined>;
  markMessagesAsRead(sessionId: string): Promise<void>;
  
  // AICC 통계 관련 메서드
  getAiccStatistic(id: string): Promise<AiccStatistic | undefined>;
  getAiccStatisticByDate(date: string): Promise<AiccStatistic | undefined>;
  getAllAiccStatistics(): Promise<AiccStatistic[]>;
  createAiccStatistic(statistic: InsertAiccStatistic): Promise<AiccStatistic>;
  updateAiccStatistic(id: string, updates: Partial<AiccStatistic>): Promise<AiccStatistic | undefined>;
  
  // 콜센터 연동 관련 메서드
  getCallCenterIntegration(id: string): Promise<CallCenterIntegration | undefined>;
  getAllCallCenterIntegrations(): Promise<CallCenterIntegration[]>;
  getActiveCallCenterIntegrations(): Promise<CallCenterIntegration[]>;
  createCallCenterIntegration(integration: InsertCallCenterIntegration): Promise<CallCenterIntegration>;
  updateCallCenterIntegration(id: string, updates: Partial<CallCenterIntegration>): Promise<CallCenterIntegration | undefined>;
  deleteCallCenterIntegration(id: string): Promise<boolean>;
  
  // 콜센터 통화 기록 관련 메서드
  getCallRecord(id: string): Promise<CallRecord | undefined>;
  getCallRecordByExternalId(integrationId: string, externalCallId: string): Promise<CallRecord | undefined>;
  getAllCallRecords(): Promise<CallRecord[]>;
  getCallRecordsByIntegration(integrationId: string): Promise<CallRecord[]>;
  getUnconvertedCallRecords(): Promise<CallRecord[]>;
  createCallRecord(record: InsertCallRecord): Promise<CallRecord>;
  updateCallRecord(id: string, updates: Partial<CallRecord>): Promise<CallRecord | undefined>;
  convertCallRecordToPetition(callRecordId: string, petitionId: string): Promise<CallRecord | undefined>;
  
  // RAG 데이터 관련 메서드
  getRagData(id: string): Promise<RagData | undefined>;
  getAllRagData(): Promise<RagData[]>;
  getRagDataByDepartment(department: string): Promise<RagData[]>;
  createRagData(data: InsertRagData): Promise<RagData>;
  deleteRagData(id: string): Promise<boolean>;
  
  // 민원 분류 코드 관련 메서드
  getPetitionCategory(id: string): Promise<PetitionCategory | undefined>;
  getAllPetitionCategories(): Promise<PetitionCategory[]>;
  getPetitionCategoriesByLevel(level: string): Promise<PetitionCategory[]>;
  getPetitionCategoriesByParent(parentCode: string): Promise<PetitionCategory[]>;
  getPetitionCategoriesHierarchy(): Promise<{
    types: PetitionCategory[];
    main: PetitionCategory[];
    sub: PetitionCategory[];
    detail: PetitionCategory[];
  }>;
  createPetitionCategory(category: InsertPetitionCategory): Promise<PetitionCategory>;
  updatePetitionCategory(id: string, updates: Partial<PetitionCategory>): Promise<PetitionCategory | undefined>;
  deletePetitionCategory(id: string): Promise<boolean>;
  initializeDefaultCategories(): Promise<void>;
  
  // 반려신청 관련 메서드
  getPendingRejectionRequests(): Promise<Petition[]>;
  getAllRejectionRequests(): Promise<Petition[]>;

  // 처리기한 연장 관련 메서드
  getDeadlineExtension(id: string): Promise<DeadlineExtension | undefined>;
  getDeadlineExtensionsByPetition(petitionId: string): Promise<DeadlineExtension[]>;
  getDeadlineExtensionsByDepartment(department: string): Promise<DeadlineExtension[]>;
  getPendingDeadlineExtensions(): Promise<DeadlineExtension[]>;
  getAllDeadlineExtensions(): Promise<DeadlineExtension[]>;
  createDeadlineExtension(extension: InsertDeadlineExtension): Promise<DeadlineExtension>;
  updateDeadlineExtension(id: string, updates: Partial<DeadlineExtension>): Promise<DeadlineExtension | undefined>;
  approveDeadlineExtension(id: string, approvedBy: string, approvedDeadline: Date, comment?: string): Promise<DeadlineExtension | undefined>;
  rejectDeadlineExtension(id: string, approvedBy: string, comment?: string): Promise<DeadlineExtension | undefined>;
  
  // 사용자 전자서명 관련 메서드
  getUserSignature(id: string): Promise<UserSignature | undefined>;
  getUserSignatureByUser(userId: string): Promise<UserSignature | undefined>;
  getActiveUserSignature(userId: string): Promise<UserSignature | undefined>;
  getAllUserSignatures(): Promise<UserSignature[]>;
  createUserSignature(signature: InsertUserSignature): Promise<UserSignature>;
  updateUserSignature(id: string, updates: Partial<UserSignature>): Promise<UserSignature | undefined>;
  deleteUserSignature(id: string): Promise<boolean>;
  
  // 결재 이력 관련 메서드
  getApprovalHistory(id: string): Promise<ApprovalHistory | undefined>;
  getApprovalHistoryByPetition(petitionId: string): Promise<ApprovalHistory[]>;
  getApprovalHistoryByApprover(approverId: string): Promise<ApprovalHistory[]>;
  getAllApprovalHistory(): Promise<ApprovalHistory[]>;
  createApprovalHistory(history: InsertApprovalHistory): Promise<ApprovalHistory>;
  verifyApprovalIntegrity(id: string): Promise<{ valid: boolean; reason?: string }>;
}

export type AiccStorage = Pick<
  IStorage,
  | 'getUser'
  | 'createPetition'
  | 'convertChatSessionToPetition'
  | 'getPetition'
  | 'getAiccSettingByFeature'
  | 'getAllAiccSettings'
  | 'createAiccSetting'
  | 'updateAiccSetting'
  | 'getChatSession'
  | 'getAllChatSessions'
  | 'getActiveChatSessions'
  | 'createChatSession'
  | 'updateChatSession'
  | 'closeChatSession'
  | 'getChatMessagesBySession'
  | 'createChatMessage'
  | 'markMessagesAsRead'
  | 'getAiccStatisticByDate'
  | 'getAllAiccStatistics'
  | 'createAiccStatistic'
  | 'updateAiccStatistic'
>;

interface SnapShotData {
  piiEncryptionVersion?: number;
  bootstrapCredentialVersion?: number;
  users: User[];
  approvalLines?: ApprovalLine[];
  petitions: Petition[];
  responses: Response[];
  responseTemplates?: ResponseTemplate[];
  responseFeedbacks?: ResponseFeedback[];
  languageModels?: LanguageModel[];
  trainingDatasets?: TrainingDataset[];
  answerKeys?: AnswerKey[];
  accuracyHistories?: AccuracyHistory[];
  integrationSettings?: IntegrationSetting[];
  licenses?: License[];
  aiccSettings?: AiccSetting[];
  chatSessions?: ChatSession[];
  chatMessages?: ChatMessage[];
  aiccStatistics?: AiccStatistic[];
  callCenterIntegrations?: CallCenterIntegration[];
  callRecords?: CallRecord[];
  ragData?: RagData[];
  petitionCategories?: PetitionCategory[];
  deadlineExtensions?: DeadlineExtension[];
  userSignatures?: UserSignature[];
  approvalHistoryRecords?: ApprovalHistory[];
  petitionCounter: number;
  schemaVersion: number;
}

export class MemStorage implements IStorage {
  private users: Map<string, User>;
  private approvalLines: Map<string, ApprovalLine>;
  private petitions: Map<string, Petition>;
  private responses: Map<string, Response>;
  private responseTemplates: Map<string, ResponseTemplate>;
  private responseFeedbacks: Map<string, ResponseFeedback>;
  private languageModels: Map<string, LanguageModel>;
  private trainingDatasets: Map<string, TrainingDataset>;
  private answerKeys: Map<string, AnswerKey>;
  private accuracyHistories: Map<string, AccuracyHistory>;
  private integrationSettings: Map<string, IntegrationSetting>;
  private licenses: Map<string, License>;
  private aiccSettings: Map<string, AiccSetting>;
  private chatSessions: Map<string, ChatSession>;
  private chatMessages: Map<string, ChatMessage>;
  private aiccStatistics: Map<string, AiccStatistic>;
  private callCenterIntegrations: Map<string, CallCenterIntegration>;
  private callRecords: Map<string, CallRecord>;
  private ragData: Map<string, RagData>;
  private petitionCategories: Map<string, PetitionCategory>;
  private deadlineExtensions: Map<string, DeadlineExtension>;
  private userSignatures: Map<string, UserSignature>;
  private approvalHistoryRecords: Map<string, ApprovalHistory>;
  private petitionCounter: number;
  private readonly snapshotPath = "data/mem_storage.json";
  private readonly initialSnapshotPath =
    process.env.BOOTSTRAP_SEED_PATH || "data/mem_storage.initial.json";
  private readonly schemaVersion = 1;
  private bootstrapCredentialVersion = 1;
  // Legacy approval payload encryption is separate from snapshot PII crypto.
  private get encryptionKey(): string {
    const key = process.env.APPROVAL_ENCRYPTION_KEY;
    if (!key) throw new Error("APPROVAL_ENCRYPTION_KEY is required for approval encryption");
    return key;
  }
  /** username → userId 인덱스 (O(1) 사용자 조회) */
  private usernameIndex = new Map<string, string>();
  /** 디바운스 저장 타이머 */
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotQueue: Promise<void> = Promise.resolve();
  /** 초기화 완료 여부 (초기화 중에는 동기 저장 사용) */
  private initialized = false;

  constructor() {
    console.log('[MemStorage] 초기화 시작...');
    // Snapshot persistence is fail-closed: even a fresh installation must have
    // a valid key before sample data can be persisted.
    validatePiiEncryptionKey();
    
    this.users = new Map();
    this.approvalLines = new Map();
    this.petitions = new Map();
    this.responses = new Map();
    this.responseTemplates = new Map();
    this.responseFeedbacks = new Map();
    this.languageModels = new Map();
    this.trainingDatasets = new Map();
    this.answerKeys = new Map();
    this.accuracyHistories = new Map();
    this.integrationSettings = new Map();
    this.licenses = new Map();
    this.aiccSettings = new Map();
    this.chatSessions = new Map();
    this.chatMessages = new Map();
    this.aiccStatistics = new Map();
    this.callCenterIntegrations = new Map();
    this.callRecords = new Map();
    this.ragData = new Map();
    this.petitionCategories = new Map();
    this.deadlineExtensions = new Map();
    this.userSignatures = new Map();
    this.approvalHistoryRecords = new Map();
    this.petitionCounter = 1523;
    
    // Try to load from snapshot, fallback to sample data
    console.log('[MemStorage] 스냅샷 로드 시도 중...');
    const snapshotLoaded = this.loadSnapshot();
    
    if (!snapshotLoaded) {
      console.log('[MemStorage] 스냅샷이 없습니다. 샘플 데이터로 초기화합니다...');
      this.initializeSampleData();
      this.saveSnapshot(); // Save initial data
      console.log('[MemStorage] 샘플 데이터 초기화 완료. 스냅샷 저장됨.');
    } else {
      const snapshotChanged = this.reconcileAiccSettings();
      if (this.rotateLegacyBootstrapHashes() || snapshotChanged) {
        this.saveSnapshot();
      }
    }
    
    // 오프라인 환경 대응: 항상 언어 모델과 AICC 설정 확인
    console.log(`[MemStorage] 현재 언어 모델 개수: ${this.languageModels.size}`);
    if (this.languageModels.size === 0) {
      console.log('[MemStorage] 언어 모델이 비어있습니다. 기본 모델을 초기화합니다...');
      this.initializeDefaultLanguageModels();
      this.saveSnapshot();
      console.log(`[MemStorage] 기본 언어 모델 ${this.languageModels.size}개가 초기화되었습니다.`);
    } else {
      // 구버전 마이그레이션: ollama/vllm 타입 모델이 없으면 기본 모델로 교체
      const hasNewModelTypes = Array.from(this.languageModels.values())
        .some(m => m.type === 'ollama' || m.type === 'vllm');
      if (!hasNewModelTypes) {
        console.log('[MemStorage] 구버전 언어 모델 감지 → 폐쇄망 Ollama/vLLM 모델로 자동 마이그레이션...');
        this.languageModels.clear();
        this.initializeDefaultLanguageModels();
        this.saveSnapshot();
        console.log(`[MemStorage] 마이그레이션 완료: ${this.languageModels.size}개 모델로 업데이트되었습니다.`);
      } else {
        console.log(`[MemStorage] ${this.languageModels.size}개의 언어 모델이 로드되었습니다.`);
        // 재설치/환경변수 변경 시 주 Ollama 모델을 현재 설정에 맞게 동기화
        this.syncPrimaryOllamaModel();
      }
    }
    
    console.log(`[MemStorage] 현재 AICC 설정 개수: ${this.aiccSettings.size}`);
    if (this.aiccSettings.size === 0) {
      console.log('[MemStorage] AICC 설정이 비어있습니다. 기본 설정을 초기화합니다...');
      this.initializeDefaultAiccSettings();
      this.saveSnapshot();
      console.log(`[MemStorage] 기본 AICC 설정 ${this.aiccSettings.size}개가 초기화되었습니다.`);
    } else {
      console.log(`[MemStorage] ${this.aiccSettings.size}개의 AICC 설정이 로드되었습니다.`);
    }
    
    // 25개 AI-PMP 부서 사용자 확인 및 누락된 부서 자동 추가
    this.ensureAllDepartmentUsers();

    // username 인덱스 구성 (O(1) 사용자 조회)
    this._rebuildUsernameIndex();

    console.log('[MemStorage] 초기화 완료!');
    this.initialized = true;
  }

  /** username → userId 인덱스 재구성 */
  private _rebuildUsernameIndex(): void {
    this.usernameIndex.clear();
    this.users.forEach(user => this.usernameIndex.set(user.username, user.id));
  }

  /**
   * 모델 이름에서 표시용 정보 추출
   */
  private getOllamaModelDisplayInfo(modelName: string): {
    name: string; description: string; ramRequired: string; note: string;
  } {
    const lower = modelName.toLowerCase();
    if (lower.includes('72b'))
      return { name: `Ollama Qwen2.5-72B`, description: '최고품질 Ollama LLM (72B) - 폐쇄망 64GB CPU 환경 권장', ramRequired: '64GB', note: '~45GB 사용' };
    if (lower.includes('exaone') && lower.includes('32b'))
      return { name: 'Ollama EXAONE-3.5-32B (LG AI)', description: 'LG AI 한국어 특화 LLM (32B) - 32GB 환경 권장', ramRequired: '32GB', note: '~20GB 사용' };
    if (lower.includes('exaone') && (lower.includes('7b') || lower.includes('7.8b')))
      return { name: 'Ollama EXAONE-3.5-7.8B (LG AI)', description: 'LG AI 한국어 특화 경량 LLM - 12GB 환경 권장', ramRequired: '12GB', note: '~5GB 사용' };
    if (lower.includes('32b'))
      return { name: 'Ollama Qwen2.5-32B', description: '고성능 Ollama LLM (32B) - 32GB 환경 권장', ramRequired: '32GB', note: '~20GB 사용' };
    if (lower.includes('14b'))
      return { name: 'Ollama Qwen2.5-14B', description: '표준 Ollama LLM (14B) - 20GB 환경 권장', ramRequired: '20GB', note: '~9GB 사용' };
    if (lower.includes('7b'))
      return { name: 'Ollama Qwen2.5-7B', description: '경량 Ollama LLM (7B) - 12GB 환경 권장', ramRequired: '12GB', note: '~5GB 사용' };
    if (lower.includes('3b'))
      return { name: 'Ollama Qwen2.5-3B', description: '초경량 Ollama LLM (3B) - 최소 8GB 환경', ramRequired: '8GB', note: '~2GB 사용' };
    return { name: `Ollama ${modelName}`, description: `Ollama LLM: ${modelName}`, ramRequired: '미상', note: '' };
  }

  /**
   * 현재 OLLAMA_MODEL_OVERRIDE / OLLAMA_MODEL 환경변수와 저장된 주 Ollama 모델을 동기화
   * 재설치 후 스냅샷 복원 시에도 올바른 모델이 표시되도록 함
   */
  private syncPrimaryOllamaModel() {
    // OLLAMA_MODEL_OVERRIDE > OLLAMA_MODEL > 기본값 qwen2.5:7b-instruct-q4_K_M
    const configuredModel = process.env.OLLAMA_MODEL_OVERRIDE || process.env.OLLAMA_MODEL || "qwen2.5:7b-instruct-q4_K_M";
    if (configuredModel === 'none') return;

    const primaryEntry = Array.from(this.languageModels.entries())
      .find(([, m]) => m.type === 'ollama' && m.isActive === 'true');
    if (!primaryEntry) return;

    const [id, model] = primaryEntry;
    // 항상 환경변수 기준으로 동기화 (기존 72b 고정 방지)
    const info = this.getOllamaModelDisplayInfo(configuredModel);
    const needsUpdate = model.modelPath !== configuredModel;
    this.languageModels.set(id, {
      ...model,
      name: info.name,
      modelPath: configuredModel,
      config: {
        ...(model.config as any),
        model: configuredModel,
        ramRequired: info.ramRequired,
        note: info.note
      },
      description: info.description,
      updatedAt: new Date()
    });
    if (needsUpdate) {
      console.log(`[MemStorage] 주 Ollama 모델 동기화: ${model.modelPath} → ${configuredModel} (${info.name})`);
      this.saveSnapshot();
    } else {
      console.log(`[MemStorage] 주 Ollama 모델 확인: ${configuredModel} (${info.name})`);
    }
  }

  /**
   * 기본 언어 모델만 초기화하는 메서드
   * Docker 환경에서 스냅샷이 로드되었지만 모델이 비어있을 때 사용
   */
  private initializeDefaultLanguageModels() {
    // 환경변수에서 실제 설정된 Ollama 모델 읽기
    const configuredOllamaModel = process.env.OLLAMA_MODEL_OVERRIDE || process.env.OLLAMA_MODEL || "qwen2.5:7b-instruct-q4_K_M";
    const primaryInfo = this.getOllamaModelDisplayInfo(configuredOllamaModel);

    const defaultModels = [
      {
        name: primaryInfo.name,
        type: "ollama",
        modelPath: configuredOllamaModel,
        isActive: "true",
        priority: "primary",
        order: "1",
        config: {
          host: process.env.OLLAMA_HOST || "http://localhost:11439",
          model: configuredOllamaModel,
          maxTokens: 8192,
          temperature: 0.7,
          timeoutMs: 300000,
          ramRequired: primaryInfo.ramRequired,
          note: primaryInfo.note
        } as Record<string, any>,
        description: primaryInfo.description
      },
      {
        name: "Ollama EXAONE-3.5-32B (LG AI)",
        type: "ollama",
        modelPath: "exaone3.5:32b-instruct-q4_K_M",
        isActive: "false",
        priority: "secondary",
        order: "2",
        config: {
          host: process.env.OLLAMA_HOST || "http://localhost:11439",
          model: "exaone3.5:32b-instruct-q4_K_M",
          maxTokens: 8192,
          temperature: 0.7,
          timeoutMs: 300000,
          ramRequired: "32GB",
          note: "LG AI 한국어 특화 모델 (~20GB 사용)"
        } as Record<string, any>,
        description: "LG AI Research 한국어 특화 LLM (32B) - EXAONE 3.5, 32GB 환경 최적"
      },
      {
        name: "Ollama Qwen2.5-32B",
        type: "ollama",
        modelPath: "qwen2.5:32b-instruct-q4_K_M",
        isActive: "false",
        priority: "secondary",
        order: "3",
        config: {
          host: process.env.OLLAMA_HOST || "http://localhost:11439",
          model: "qwen2.5:32b-instruct-q4_K_M",
          maxTokens: 8192,
          temperature: 0.7,
          timeoutMs: 300000,
          ramRequired: "32GB",
          note: "32GB RAM 환경 대안 모델 (~20GB 사용)"
        } as Record<string, any>,
        description: "고성능 Ollama LLM (32B 파라미터) - 32GB 환경 대안"
      },
      {
        name: "vLLM Qwen2.5-72B (OpenAI 호환)",
        type: "vllm",
        modelPath: "Qwen/Qwen2.5-72B-Instruct",
        isActive: process.env.VLLM_HOST ? "true" : "false",
        priority: "primary",
        order: "1",
        config: {
          host: process.env.VLLM_HOST || "http://localhost:8000",
          model: process.env.VLLM_MODEL || "Qwen/Qwen2.5-72B-Instruct",
          apiKey: process.env.VLLM_API_KEY || "",
          maxTokens: 8192,
          temperature: 0.7,
          timeoutMs: 300000,
          note: "vLLM/llama.cpp/LM Studio 등 OpenAI 호환 서버. VLLM_HOST 환경변수 설정 시 활성화."
        } as Record<string, any>,
        description: "vLLM 서버 연결 (OpenAI 호환 API) - VLLM_HOST 환경변수 설정 필요. llama.cpp, LM Studio도 지원."
      },
      {
        name: "multilingual-e5-large",
        type: "embedding",
        modelPath: "intfloat/multilingual-e5-large",
        isActive: "true",
        priority: "primary",
        order: "1",
        config: { dimensions: 1024, autoDetect: true } as Record<string, any>,
        description: "고성능 다국어 임베딩 모델 (1024차원) - 한국어 최적화"
      },
      {
        name: "multilingual-e5-base",
        type: "embedding",
        modelPath: "intfloat/multilingual-e5-base",
        isActive: "true",
        priority: "secondary",
        order: "2",
        config: { dimensions: 768, autoDetect: true } as Record<string, any>,
        description: "중간 성능 다국어 임베딩 모델 (768차원) - 보조 모델"
      },
      {
        name: "paraphrase-multilingual-MiniLM-L12-v2",
        type: "embedding",
        modelPath: "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
        isActive: "true",
        priority: "fallback",
        order: "3",
        config: { dimensions: 384, autoDetect: true } as Record<string, any>,
        description: "경량 다국어 임베딩 모델 (384차원) - 폴백용"
      },
      {
        name: "distilgpt2 (VOC 유사도 폴백)",
        type: "generation",
        modelPath: "Xenova/distilgpt2",
        isActive: "true",
        priority: "fallback",
        order: "2",
        config: { maxTokens: 2500, temperature: 0.7 } as Record<string, any>,
        description: "오프라인 폴백 생성 모델 - vLLM/Ollama 미연결 시 VOC 유사도 기반 자동 응답"
      }
    ];
    
    for (const model of defaultModels) {
      const id = randomUUID();
      this.languageModels.set(id, {
        id,
        name: model.name,
        type: model.type,
        modelPath: model.modelPath,
        isActive: model.isActive,
        priority: model.priority,
        order: model.order,
        config: model.config,
        description: model.description,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }
    
    console.log(`[MemStorage] ${defaultModels.length}개의 기본 언어 모델이 초기화되었습니다.`);
  }

  private initializeDefaultAiccSettings() {
    for (const setting of REQUIRED_AICC_SETTINGS) {
      const id = randomUUID();
      this.aiccSettings.set(id, {
        id,
        featureName: setting.featureName,
        isEnabled: setting.isEnabled,
        config: null,
        description: setting.description,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }
    
    console.log(`[MemStorage] ${REQUIRED_AICC_SETTINGS.length}개의 기본 AICC 설정이 초기화되었습니다.`);
  }

  private reconcileAiccSettings(): boolean {
    const { settings, removedCount } = canonicalizeAiccSettings(this.aiccSettings.values());
    if (removedCount === 0) return false;

    this.aiccSettings.clear();
    for (const setting of settings) {
      this.aiccSettings.set(setting.id, setting);
    }
    console.warn(`[MemStorage] 중복 AICC 설정 ${removedCount}개를 최신 수정값 기준으로 병합했습니다.`);
    return true;
  }

  /**
   * 25개 AI-PMP 부서 사용자가 모두 존재하는지 확인하고 누락된 부서를 추가
   */
  private ensureAllDepartmentUsers() {
    const requiredDepartments = [
      // 경영지원본부
      "감사실", "전략기획처", "혁신상생처", "재무계약처", "인재경영처", "고객홍보처",
      // 디지털혁신실
      "디지털혁신처", "정보보안센터",
      // 영업본부
      "영업기획처", "영업운영처", "승무처",
      // 안전본부
      "안전경영처", "산업재난안전처",
      // 기술혁신실
      "차량기술처", "시설기술처",
      // 부속기관
      "운영상황센터", "인재개발원", "운전교육센터",
      // 현업기관 - 승무센터
      "수서승무센터", "부산승무센터", "광주승무센터",
      // 현업기관 - 관리역/역
      "수서관리역", "동탄역", "평택지제역",
      // 기타
      "분당IDC"
    ];
    const requiredSet = new Set(requiredDepartments);

    // ① 비-AI-PMP 부서 사용자 제거: role이 department/approver이면서 AI-PMP 부서 목록에 없는 경우 삭제
    let removedCount = 0;
    for (const [id, user] of Array.from(this.users.entries())) {
      if ((user.role === "department" || user.role === "approver") && user.department && !requiredSet.has(user.department)) {
        this.users.delete(id);
        removedCount++;
        console.log(`[MemStorage] 비-AI-PMP 부서 사용자 제거: ${user.username} (부서: ${user.department})`);
      }
    }
    if (removedCount > 0) {
      console.log(`[MemStorage] 총 ${removedCount}개의 구버전 비-AI-PMP 부서 사용자가 정리되었습니다.`);
    }

    // ② 누락된 AI-PMP 부서 사용자 추가
    const existingUsernames = new Set(
      Array.from(this.users.values()).map(u => u.username)
    );
    
    let addedCount = 0;
    for (const dept of requiredDepartments) {
      if (!existingUsernames.has(dept)) {
        const id = randomUUID();
        this.users.set(id, {
          id,
          username: dept,
          password: bcrypt.hashSync(
            resolveBootstrapPassword("department", { required: true })!,
            10,
          ),
          role: "department",
          department: dept,
          isActive: "true"
        });
        addedCount++;
      }
    }
    
    if (addedCount > 0 || removedCount > 0) {
      console.log(`[MemStorage] 부서 사용자 동기화: +${addedCount}개 추가, -${removedCount}개 제거 (AI-PMP 25개 부서 기준)`);
      this.saveSnapshot();
    } else {
      console.log(`[MemStorage] 모든 ${requiredDepartments.length}개 부서 사용자가 이미 존재합니다.`);
    }
  }

  private rotateLegacyBootstrapHashes(): boolean {
    let changed = false;
    const forceSeedRotation = this.bootstrapCredentialVersion === 0;
    let seedUsers: User[] = [];
    try {
      if (fs.existsSync(this.initialSnapshotPath)) {
        const seedSnapshot = JSON.parse(fs.readFileSync(this.initialSnapshotPath, "utf8")) as Partial<SnapShotData>;
        if (Array.isArray(seedSnapshot.users)) seedUsers = seedSnapshot.users;
      }
    } catch {
      throw new FatalCryptoError("Packaged bootstrap seed is invalid");
    }
    for (const [id, user] of this.users.entries()) {
      const role = user.role === "admin" ? "admin" : user.role === "department" ? "department" : undefined;
      if (!role) continue;
      const packagedSeedHash = isPackagedSeedBootstrapHash(user, seedUsers);
      if (!forceSeedRotation && !isLegacyBootstrapHash(user.password) && !packagedSeedHash) continue;
      const password = passwordForBootstrapHashRotation(role, user.password, {
        force: forceSeedRotation || packagedSeedHash,
      });
      if (password === undefined) continue;
      this.users.set(id, { ...user, password: bcrypt.hashSync(password, 10) });
      changed = true;
    }
    if (forceSeedRotation) {
      this.bootstrapCredentialVersion = 1;
      changed = true;
    }
    return changed;
  }

  private initializeSampleData() {
    // Initialize default users - All 25 AI-PMP departments (2025년 업무분장 기준)
    const adminPassword = resolveBootstrapPassword("admin", { required: true })!;
    const departmentPassword = resolveBootstrapPassword("department", { required: true })!;
    const passwordHashes = {
      admin: bcrypt.hashSync(adminPassword, 10),
      department: bcrypt.hashSync(departmentPassword, 10),
    };
    const defaultUsers = [
      { username: "admin", role: "admin" as const, department: null },
      // 경영지원본부
      { username: "감사실", role: "department" as const, department: "감사실" },
      { username: "전략기획처", role: "department" as const, department: "전략기획처" },
      { username: "혁신상생처", role: "department" as const, department: "혁신상생처" },
      { username: "재무계약처", role: "department" as const, department: "재무계약처" },
      { username: "인재경영처", role: "department" as const, department: "인재경영처" },
      { username: "고객홍보처", role: "department" as const, department: "고객홍보처" },
      // 디지털혁신실
      { username: "디지털혁신처", role: "department" as const, department: "디지털혁신처" },
      { username: "정보보안센터", role: "department" as const, department: "정보보안센터" },
      // 영업본부
      { username: "영업기획처", role: "department" as const, department: "영업기획처" },
      { username: "영업운영처", role: "department" as const, department: "영업운영처" },
      { username: "승무처", role: "department" as const, department: "승무처" },
      // 안전본부
      { username: "안전경영처", role: "department" as const, department: "안전경영처" },
      { username: "산업재난안전처", role: "department" as const, department: "산업재난안전처" },
      // 기술혁신실
      { username: "차량기술처", role: "department" as const, department: "차량기술처" },
      { username: "시설기술처", role: "department" as const, department: "시설기술처" },
      // 부속기관
      { username: "운영상황센터", role: "department" as const, department: "운영상황센터" },
      { username: "인재개발원", role: "department" as const, department: "인재개발원" },
      { username: "운전교육센터", role: "department" as const, department: "운전교육센터" },
      // 현업기관 - 승무센터
      { username: "수서승무센터", role: "department" as const, department: "수서승무센터" },
      { username: "부산승무센터", role: "department" as const, department: "부산승무센터" },
      { username: "광주승무센터", role: "department" as const, department: "광주승무센터" },
      // 현업기관 - 관리역/역
      { username: "수서관리역", role: "department" as const, department: "수서관리역" },
      { username: "동탄역", role: "department" as const, department: "동탄역" },
      { username: "평택지제역", role: "department" as const, department: "평택지제역" },
      // 기타
      { username: "분당IDC", role: "department" as const, department: "분당IDC" },
    ];

    for (const userData of defaultUsers) {
      const id = randomUUID();
      this.users.set(id, {
        id,
        username: userData.username,
        password: passwordHashes[userData.role === "admin" ? "admin" : "department"],
        role: userData.role,
        department: userData.department,
        isActive: "true"
      });
    }

    // Initialize default language models using the new method
    this.initializeDefaultLanguageModels();
    
    // Initialize default AICC settings
    this.initializeDefaultAiccSettings();
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const userId = this.usernameIndex.get(username);
    if (userId !== undefined) return this.users.get(userId);
    // 폴백: 인덱스 미갱신 항목 선형 검색 후 자동 인덱싱
    const user = Array.from(this.users.values()).find(u => u.username === username);
    if (user) this.usernameIndex.set(user.username, user.id);
    return user;
  }

  async getAllUsers(): Promise<User[]> {
    return Array.from(this.users.values());
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const hashedPassword = await bcrypt.hash(insertUser.password, 10);
    const user: User = { 
      ...insertUser, 
      id,
      password: hashedPassword,
      role: insertUser.role || "department",
      department: insertUser.department || null,
      isActive: insertUser.isActive || "true"
    };
    this.users.set(id, user);
    this.usernameIndex.set(user.username, id);
    this.saveSnapshot();
    return user;
  }

  async updateUser(id: string, updates: Partial<Omit<User, 'id'>>): Promise<User> {
    const user = this.users.get(id);
    if (!user) {
      throw new Error("User not found");
    }

    // If password is being updated, hash it
    if (updates.password) {
      updates.password = await bcrypt.hash(updates.password, 10);
    }

    // username 변경 시 인덱스 갱신
    if (updates.username && updates.username !== user.username) {
      this.usernameIndex.delete(user.username);
      this.usernameIndex.set(updates.username, id);
    }

    const updatedUser: User = {
      ...user,
      ...updates,
      id,
    };

    this.users.set(id, updatedUser);
    this.saveSnapshot();
    return updatedUser;
  }

  async deleteUser(id: string): Promise<void> {
    const user = this.users.get(id);
    if (!user) {
      throw new Error("User not found");
    }
    this.usernameIndex.delete(user.username);
    this.users.delete(id);
    this.saveSnapshot();
  }

  // Approval line methods
  async getAllApprovalLines(): Promise<ApprovalLine[]> {
    return Array.from(this.approvalLines.values());
  }

  async getApprovalLineByDepartment(department: string): Promise<ApprovalLine | undefined> {
    return Array.from(this.approvalLines.values()).find(line => line.department === department);
  }

  async createApprovalLine(insertApprovalLine: InsertApprovalLine): Promise<ApprovalLine> {
    const id = randomUUID();
    const approvalLine: ApprovalLine = {
      ...insertApprovalLine,
      id,
      step1ApproverId: insertApprovalLine.step1ApproverId ?? null,
      step2ApproverId: insertApprovalLine.step2ApproverId ?? null,
      step3ApproverId: insertApprovalLine.step3ApproverId ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.approvalLines.set(id, approvalLine);
    this.saveSnapshot();
    return approvalLine;
  }

  async updateApprovalLine(id: string, updates: Partial<Omit<ApprovalLine, 'id' | 'createdAt' | 'updatedAt'>>): Promise<ApprovalLine> {
    const approvalLine = this.approvalLines.get(id);
    if (!approvalLine) {
      throw new Error("Approval line not found");
    }
    const updated = { ...approvalLine, ...updates, updatedAt: new Date() };
    this.approvalLines.set(id, updated);
    this.saveSnapshot();
    return updated;
  }

  async deleteApprovalLine(id: string): Promise<void> {
    const deleted = this.approvalLines.delete(id);
    if (!deleted) {
      throw new Error("Approval line not found");
    }
    this.saveSnapshot();
  }

  async getPetition(id: string): Promise<Petition | undefined> {
    return this.petitions.get(id);
  }

  async getPetitionByNumber(petitionNumber: string): Promise<Petition | undefined> {
    return Array.from(this.petitions.values()).find(
      (petition) => petition.petitionNumber === petitionNumber,
    );
  }

  async getAllPetitions(): Promise<Petition[]> {
    return Array.from(this.petitions.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async getPendingPetitionsCount(department: string, daysThreshold: number): Promise<number> {
    const now = new Date();
    const thresholdDate = new Date(now.getTime() - daysThreshold * 24 * 60 * 60 * 1000);
    
    return Array.from(this.petitions.values()).filter(petition => 
      petition.department === department &&
      petition.status !== "완료" &&
      new Date(petition.createdAt) <= thresholdDate
    ).length;
  }

  async createPetition(insertPetition: InsertPetition): Promise<Petition> {
    return this.createPetitionRecord(insertPetition);
  }

  private createPetitionRecord(insertPetition: InsertPetition): Petition {
    const id = randomUUID();
    const now = new Date();
    
    // Generate petition number based on department
    const departmentCodes: Record<string, string> = {
      tax: "TAX",
      welfare: "WEL",
      construction: "CON",
      environment: "ENV",
      general: "GEN"
    };
    
    const department = insertPetition.department || "영업기획처";
    const code = departmentCodes[department] || "GEN";
    const petitionNumber = `${now.getFullYear()}-${code}-${String(this.petitionCounter++).padStart(6, '0')}`;
    
    const petition: Petition = {
      id,
      petitionNumber,
      name: insertPetition.name,
      contact: insertPetition.contact,
      title: insertPetition.title || "민원 제목",
      content: insertPetition.content,
      category: insertPetition.category,
      categoryMain: insertPetition.categoryMain ?? null,
      categorySub: insertPetition.categorySub ?? null,
      categoryDetail: insertPetition.categoryDetail ?? null,
      department,
      collaborativeDepartments: insertPetition.collaborativeDepartments ?? null,
      receptionType: insertPetition.receptionType ?? "웹",
      status: insertPetition.status || "접수",
      dueDate: insertPetition.dueDate ?? null,
      deadlineExtensionStatus: insertPetition.deadlineExtensionStatus ?? null,
      rejectionRequestStatus: insertPetition.rejectionRequestStatus ?? null,
      rejectionRequestReason: insertPetition.rejectionRequestReason ?? null,
      approvalStatus: insertPetition.approvalStatus ?? "pending",
      createdAt: now,
      updatedAt: now,
    };
    
    this.petitions.set(id, petition);
    this.saveSnapshot(); // Save after creating petition
    return petition;
  }

  async updatePetition(id: string, updates: Partial<Petition>): Promise<Petition | undefined> {
    const petition = this.petitions.get(id);
    if (!petition) return undefined;
    
    const updatedPetition = {
      ...petition,
      ...updates,
      collaborativeDepartments: updates.collaborativeDepartments ?? petition.collaborativeDepartments,
      updatedAt: new Date(),
    };
    
    this.petitions.set(id, updatedPetition);
    this.saveSnapshot(); // Save after updating petition
    return updatedPetition;
  }

  async clearAllPetitions(): Promise<void> {
    this.petitions.clear();
    this.responses.clear(); // Also clear related responses
    this.petitionCounter = 1523; // Reset counter to initial value
    this.saveSnapshot(); // Save empty state
  }

  async clearAllAdminData(): Promise<void> {
    this.trainingDatasets.clear();
    this.answerKeys.clear();
    this.languageModels.clear();
    this.responseFeedbacks.clear();
    this.integrationSettings.clear();
    this.responseTemplates.clear();
    this.saveSnapshot(); // Save empty state
  }

  async restoreDefaultLanguageModels(): Promise<void> {
    this.languageModels.clear();
    this.initializeSampleData(); // Restore default language models
    this.saveSnapshot();
  }

  async getResponse(id: string): Promise<Response | undefined> {
    return this.responses.get(id);
  }

  async getResponseByPetitionId(petitionId: string): Promise<Response | undefined> {
    return Array.from(this.responses.values()).find(
      (response) => response.petitionId === petitionId,
    );
  }

  async getAllResponses(): Promise<Response[]> {
    return Array.from(this.responses.values());
  }

  async createResponse(insertResponse: InsertResponse): Promise<Response> {
    const id = randomUUID();
    const now = new Date();
    
    const response: Response = {
      id,
      petitionId: insertResponse.petitionId,
      content: insertResponse.content,
      tone: insertResponse.tone || "formal",
      length: insertResponse.length || "medium",
      aiAnalysis: insertResponse.aiAnalysis || null,
      explanationData: (insertResponse.explanationData as any) || null,
      collaborativeResponses: (insertResponse.collaborativeResponses as Response['collaborativeResponses']) || null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.responses.set(id, response);
    this.saveSnapshot(); // Save after creating response
    return response;
  }

  async updateResponse(id: string, updates: Partial<Response>): Promise<Response | undefined> {
    const response = this.responses.get(id);
    if (!response) return undefined;
    
    const updatedResponse = {
      ...response,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.responses.set(id, updatedResponse);
    this.saveSnapshot(); // Save after updating response
    return updatedResponse;
  }

  private loadSnapshot(): boolean {
    try {
      if (!fs.existsSync(this.snapshotPath)) {
        return false;
      }

      const data = fs.readFileSync(this.snapshotPath, 'utf-8');
      const snapshot: SnapShotData = JSON.parse(data);
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new FatalCryptoError("Snapshot shape is invalid");
      }
      if (snapshot.schemaVersion !== this.schemaVersion) {
        throw new FatalCryptoError("Unsupported snapshot schema version");
      }
      this.bootstrapCredentialVersion = snapshot.bootstrapCredentialVersion ?? 1;
      for (const field of ["users", "petitions", "responses"]) {
        if (!Array.isArray((snapshot as unknown as Record<string, unknown>)[field])) {
          throw new FatalCryptoError("Snapshot shape is invalid");
        }
      }
      const migrationRequired = this.decryptSnapshotPii(snapshot);

      // Restore data from snapshot
      this.users.clear();
      this.petitions.clear();
      this.responses.clear();

      // Restore users
      snapshot.users.forEach(user => {
        this.users.set(user.id, user);
      });

      // Restore approval lines (if available)
      if (snapshot.approvalLines) {
        this.approvalLines.clear();
        snapshot.approvalLines.forEach(approvalLine => {
          const restoredApprovalLine: ApprovalLine = {
            ...approvalLine,
            createdAt: new Date(approvalLine.createdAt),
            updatedAt: new Date(approvalLine.updatedAt)
          };
          this.approvalLines.set(approvalLine.id, restoredApprovalLine);
        });
      }

      // Restore petitions (convert ISO date strings back to Date objects)
      // 상태값 마이그레이션: 신청→접수, 반려→재배정
      const STATUS_MIGRATION: Record<string, string> = { "신청": "접수", "반려": "재배정" };
      let migratedCount = 0;
      snapshot.petitions.forEach(petition => {
        const mappedStatus = STATUS_MIGRATION[petition.status] ?? petition.status;
        if (mappedStatus !== petition.status) migratedCount++;
        const restoredPetition: Petition = {
          ...petition,
          status: mappedStatus,
          createdAt: new Date(petition.createdAt),
          updatedAt: new Date(petition.updatedAt)
        };
        this.petitions.set(petition.id, restoredPetition);
      });
      if (migratedCount > 0) {
        console.log(`[MemStorage] 상태값 마이그레이션 완료: ${migratedCount}건 변환 (신청→접수, 반려→재배정)`);
      }

      // Restore responses
      snapshot.responses.forEach(response => {
        const restoredResponse: Response = {
          ...response,
          createdAt: new Date(response.createdAt),
          updatedAt: new Date(response.updatedAt)
        };
        this.responses.set(response.id, restoredResponse);
      });

      // Restore response templates (if available)
      if (snapshot.responseTemplates) {
        this.responseTemplates.clear();
        snapshot.responseTemplates.forEach(template => {
          const restoredTemplate: ResponseTemplate = {
            ...template,
            createdAt: new Date(template.createdAt),
            updatedAt: new Date(template.updatedAt)
          };
          this.responseTemplates.set(template.id, restoredTemplate);
        });
      }

      // Restore response feedbacks (if available)
      if (snapshot.responseFeedbacks) {
        this.responseFeedbacks.clear();
        snapshot.responseFeedbacks.forEach(feedback => {
          const restoredFeedback: ResponseFeedback = {
            ...feedback,
            createdAt: new Date(feedback.createdAt)
          };
          this.responseFeedbacks.set(feedback.id, restoredFeedback);
        });
      }

      // Restore language models (if available)
      if (snapshot.languageModels && Array.isArray(snapshot.languageModels)) {
        this.languageModels.clear();
        console.log(`[MemStorage] 스냅샷에서 ${snapshot.languageModels.length}개의 언어 모델을 로드합니다...`);
        snapshot.languageModels.forEach(model => {
          const restoredModel: LanguageModel = {
            ...model,
            createdAt: new Date(model.createdAt),
            updatedAt: new Date(model.updatedAt)
          };
          this.languageModels.set(model.id, restoredModel);
        });
        console.log(`[MemStorage] ${this.languageModels.size}개의 언어 모델이 복원되었습니다.`);
      } else {
        console.log('[MemStorage] 스냅샷에 언어 모델이 없습니다.');
      }

      // Restore training datasets (if available)
      if (snapshot.trainingDatasets) {
        this.trainingDatasets.clear();
        snapshot.trainingDatasets.forEach(dataset => {
          const restoredDataset: TrainingDataset = {
            ...dataset,
            createdAt: new Date(dataset.createdAt),
            updatedAt: new Date(dataset.updatedAt)
          };
          this.trainingDatasets.set(dataset.id, restoredDataset);
        });
      }

      // Restore answer keys (if available)
      if (snapshot.answerKeys) {
        this.answerKeys.clear();
        snapshot.answerKeys.forEach(answerKey => {
          const restoredAnswerKey: AnswerKey = {
            ...answerKey,
            createdAt: new Date(answerKey.createdAt),
            updatedAt: new Date(answerKey.updatedAt)
          };
          this.answerKeys.set(answerKey.id, restoredAnswerKey);
        });
      }

      // Restore accuracy histories (if available)
      if (snapshot.accuracyHistories) {
        this.accuracyHistories.clear();
        snapshot.accuracyHistories.forEach(history => {
          const restoredHistory: AccuracyHistory = {
            ...history,
            createdAt: new Date(history.createdAt)
          };
          this.accuracyHistories.set(history.id, restoredHistory);
        });
      }

      // Restore integration settings (if available)
      if (snapshot.integrationSettings) {
        this.integrationSettings.clear();
        snapshot.integrationSettings.forEach(setting => {
          const restoredSetting: IntegrationSetting = {
            ...setting,
            createdAt: new Date(setting.createdAt),
            updatedAt: new Date(setting.updatedAt),
            lastSyncAt: setting.lastSyncAt ? new Date(setting.lastSyncAt) : null
          };
          this.integrationSettings.set(setting.id, restoredSetting);
        });
      }

      // Restore licenses (if available)
      if (snapshot.licenses) {
        this.licenses.clear();
        snapshot.licenses.forEach(license => {
          const restoredLicense: License = {
            ...license,
            issuedAt: new Date(license.issuedAt),
            expiresAt: new Date(license.expiresAt),
            createdAt: new Date(license.createdAt),
            updatedAt: new Date(license.updatedAt)
          };
          this.licenses.set(license.id, restoredLicense);
        });
      }

      // Restore AICC settings (if available)
      if (snapshot.aiccSettings) {
        this.aiccSettings.clear();
        snapshot.aiccSettings.forEach(setting => {
          const restoredSetting: AiccSetting = {
            ...setting,
            createdAt: new Date(setting.createdAt),
            updatedAt: new Date(setting.updatedAt)
          };
          this.aiccSettings.set(setting.id, restoredSetting);
        });
      }

      // Restore chat sessions (if available)
      if (snapshot.chatSessions) {
        this.chatSessions.clear();
        snapshot.chatSessions.forEach(session => {
          const restoredSession: ChatSession = {
            ...session,
            startedAt: new Date(session.startedAt),
            endedAt: session.endedAt ? new Date(session.endedAt) : null,
            createdAt: new Date(session.createdAt),
            updatedAt: new Date(session.updatedAt)
          };
          this.chatSessions.set(session.id, restoredSession);
        });
      }

      // Restore chat messages (if available)
      if (snapshot.chatMessages) {
        this.chatMessages.clear();
        snapshot.chatMessages.forEach(message => {
          const restoredMessage: ChatMessage = {
            ...message,
            createdAt: new Date(message.createdAt)
          };
          this.chatMessages.set(message.id, restoredMessage);
        });
      }

      // Restore AICC statistics (if available)
      if (snapshot.aiccStatistics) {
        this.aiccStatistics.clear();
        snapshot.aiccStatistics.forEach(statistic => {
          const restoredStatistic: AiccStatistic = {
            ...statistic,
            createdAt: new Date(statistic.createdAt)
          };
          this.aiccStatistics.set(statistic.id, restoredStatistic);
        });
      }

      // Restore call center integrations (if available)
      if (snapshot.callCenterIntegrations) {
        this.callCenterIntegrations.clear();
        snapshot.callCenterIntegrations.forEach(integration => {
          const restoredIntegration: CallCenterIntegration = {
            ...integration,
            lastSyncAt: integration.lastSyncAt ? new Date(integration.lastSyncAt) : null,
            createdAt: new Date(integration.createdAt),
            updatedAt: new Date(integration.updatedAt)
          };
          this.callCenterIntegrations.set(integration.id, restoredIntegration);
        });
      }

      // Restore call records (if available)
      if (snapshot.callRecords) {
        this.callRecords.clear();
        snapshot.callRecords.forEach(record => {
          const restoredRecord: CallRecord = {
            ...record,
            callStartTime: new Date(record.callStartTime),
            callEndTime: record.callEndTime ? new Date(record.callEndTime) : null,
            createdAt: new Date(record.createdAt),
            updatedAt: new Date(record.updatedAt)
          };
          this.callRecords.set(record.id, restoredRecord);
        });
      }

      // Restore RAG data (if available)
      if (snapshot.ragData) {
        this.ragData.clear();
        snapshot.ragData.forEach(data => {
          const restoredData: RagData = {
            ...data,
            createdAt: new Date(data.createdAt)
          };
          this.ragData.set(data.id, restoredData);
        });
      }

      // Restore petition categories (if available)
      if (snapshot.petitionCategories) {
        this.petitionCategories.clear();
        snapshot.petitionCategories.forEach(category => {
          const restoredCategory: PetitionCategory = {
            ...category,
            createdAt: new Date(category.createdAt),
            updatedAt: new Date(category.updatedAt)
          };
          this.petitionCategories.set(category.id, restoredCategory);
        });
      }

      // Restore deadline extensions (if available)
      if (snapshot.deadlineExtensions) {
        this.deadlineExtensions.clear();
        snapshot.deadlineExtensions.forEach(extension => {
          const restoredExtension: DeadlineExtension = {
            ...extension,
            originalDeadline: new Date(extension.originalDeadline),
            requestedDeadline: new Date(extension.requestedDeadline),
            approvedDeadline: extension.approvedDeadline ? new Date(extension.approvedDeadline) : null,
            createdAt: new Date(extension.createdAt),
            updatedAt: new Date(extension.updatedAt)
          };
          this.deadlineExtensions.set(extension.id, restoredExtension);
        });
      }

      // Restore user signatures (if available)
      if (snapshot.userSignatures) {
        this.userSignatures.clear();
        snapshot.userSignatures.forEach(signature => {
          const restoredSignature: UserSignature = {
            ...signature,
            createdAt: new Date(signature.createdAt),
            updatedAt: new Date(signature.updatedAt)
          };
          this.userSignatures.set(signature.id, restoredSignature);
        });
      }

      // Restore approval history records (if available)
      if (snapshot.approvalHistoryRecords) {
        this.approvalHistoryRecords.clear();
        snapshot.approvalHistoryRecords.forEach(record => {
          const restoredRecord: ApprovalHistory = {
            ...record,
            approvedAt: new Date(record.approvedAt),
            createdAt: new Date(record.createdAt)
          };
          this.approvalHistoryRecords.set(record.id, restoredRecord);
        });
      }

      this.petitionCounter = snapshot.petitionCounter || 1523;

      // Legacy snapshots are never copied as plaintext. Once successfully
      // restored, retain an encrypted backup and atomically rewrite the live
      // snapshot in the current format. Re-running is therefore idempotent.
      if (migrationRequired) {
        try {
          this.writeEncryptedSnapshotFile(snapshot, this.snapshotPath + ".legacy-backup");
          this.writeEncryptedSnapshotFile(snapshot, this.snapshotPath);
        } catch (error) {
          throw new FatalCryptoError("Unable to persist encrypted snapshot migration", { cause: error });
        }
      }
      
      console.log(`[MemStorage] 스냅샷 로드 완료 - 사용자: ${this.users.size}, 민원: ${this.petitions.size}, 언어 모델: ${this.languageModels.size}`);
      return true;
    } catch (error) {
      if (error instanceof FatalCryptoError) throw error;
      throw new FatalCryptoError("Snapshot could not be read", { cause: error });
    }
  }

  /** Decrypt only the fields that may contain customer PII. */
  private decryptSnapshotPii(snapshot: SnapShotData): boolean {
    return restoreSnapshotPii(snapshot as unknown as Record<string, any>).migrationRequired;
  }

  private encryptSnapshotPii(snapshot: SnapShotData): SnapShotData {
    return encryptSnapshotWithPii(snapshot as unknown as Record<string, any>) as SnapShotData;
  }

  private writeEncryptedSnapshotFile(snapshot: SnapShotData, targetPath: string): void {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpPath = targetPath + ".tmp";
    fs.writeFileSync(tmpPath, JSON.stringify(this.encryptSnapshotPii(snapshot)), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, targetPath);
    fs.chmodSync(targetPath, 0o600);
  }

  /** 스냅샷 데이터 객체 생성 */
  private _buildSnapshotData(): SnapShotData {
    return this.encryptSnapshotPii({
      users: Array.from(this.users.values()),
      approvalLines: Array.from(this.approvalLines.values()),
      petitions: Array.from(this.petitions.values()),
      responses: Array.from(this.responses.values()),
      responseTemplates: Array.from(this.responseTemplates.values()),
      responseFeedbacks: Array.from(this.responseFeedbacks.values()),
      languageModels: Array.from(this.languageModels.values()),
      trainingDatasets: Array.from(this.trainingDatasets.values()),
      answerKeys: Array.from(this.answerKeys.values()),
      accuracyHistories: Array.from(this.accuracyHistories.values()),
      integrationSettings: Array.from(this.integrationSettings.values()),
      licenses: Array.from(this.licenses.values()),
      aiccSettings: Array.from(this.aiccSettings.values()),
      chatSessions: Array.from(this.chatSessions.values()),
      chatMessages: Array.from(this.chatMessages.values()),
      aiccStatistics: Array.from(this.aiccStatistics.values()),
      callCenterIntegrations: Array.from(this.callCenterIntegrations.values()),
      callRecords: Array.from(this.callRecords.values()),
      ragData: Array.from(this.ragData.values()),
      petitionCategories: Array.from(this.petitionCategories.values()),
      deadlineExtensions: Array.from(this.deadlineExtensions.values()),
      userSignatures: Array.from(this.userSignatures.values()),
      approvalHistoryRecords: Array.from(this.approvalHistoryRecords.values()),
      petitionCounter: this.petitionCounter,
      schemaVersion: this.schemaVersion,
      bootstrapCredentialVersion: this.bootstrapCredentialVersion,
    });
  }

  /** 초기화 중 동기 저장 (요청 처리 전이므로 블로킹 허용).
   *  임시 파일 → renameSync 원자적 교체로 쓰기 중 서버 종료 시 JSON 파손 방지. */
  private _saveSnapshotSync(): void {
    try {
      const dataDir = path.dirname(this.snapshotPath);
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      const tmpPath = this.snapshotPath + '.tmp';
      fs.writeFileSync(tmpPath, JSON.stringify(this._buildSnapshotData()), {
        encoding: 'utf-8',
        mode: 0o600,
      });
      fs.chmodSync(tmpPath, 0o600);
      fs.renameSync(tmpPath, this.snapshotPath);
      console.log(`[MemStorage] 스냅샷 저장 완료 - 민원: ${this.petitions.size}건, 사용자: ${this.users.size}명`);
    } catch (error) {
      console.error('[MemStorage] ⚠️ 스냅샷 저장 실패:', error instanceof Error ? error.message : error);
      console.error('[MemStorage] ⚠️ 스냅샷 경로:', this.snapshotPath);
      console.error('[MemStorage] ⚠️ Docker 환경에서는 볼륨 권한을 확인하세요: sudo chown -R 1001:1001 ./data');
      throw error;
    }
  }

  /**
   * 런타임 저장 — 3초 디바운스로 연속 호출 시 1회만 저장.
   * 초기화 완료 전에는 동기 저장으로 폴백.
   */
  private saveSnapshot(): void {
    if (!this.initialized) {
      this._saveSnapshotSync();
      return;
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.flushSnapshotAsync().catch(e =>
        console.error('[MemStorage] 스냅샷 비동기 저장 오류:', e instanceof Error ? e.message : e)
      );
    }, 3000);
  }

  /**
   * 대기 중인 타이머를 취소하고 즉시 비동기 저장 (서버 종료 시 호출).
   * public — index.ts 의 gracefulShutdown 에서 사용.
   */
  async flushSnapshotAsync(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    return this.enqueueSnapshot(() => this.writeSnapshotAsync());
  }

  private enqueueSnapshot<T>(operation: () => T | Promise<T>): Promise<T> {
    const pending = (this.snapshotQueue ?? Promise.resolve()).then(operation);
    this.snapshotQueue = pending.then(() => {}, () => {});
    return pending;
  }

  private async writeSnapshotAsync(): Promise<void> {
    try {
      const dataDir = path.dirname(this.snapshotPath);
      await fs.promises.mkdir(dataDir, { recursive: true });
      // 임시 파일 → rename 원자적 교체: 쓰기 도중 프로세스가 종료돼도 파일이 깨지지 않음
      const tmpPath = this.snapshotPath + '.tmp';
      await fs.promises.writeFile(
        tmpPath,
        JSON.stringify(this._buildSnapshotData()),
        { encoding: 'utf-8', mode: 0o600 }
      );
      await fs.promises.chmod(tmpPath, 0o600);
      await fs.promises.rename(tmpPath, this.snapshotPath);
      console.log(`[MemStorage] 스냅샷 저장 완료 - 민원: ${this.petitions.size}건, 사용자: ${this.users.size}명`);
    } catch (error) {
      console.error('[MemStorage] ⚠️ 스냅샷 저장 실패:', error instanceof Error ? error.message : error);
      console.error('[MemStorage] ⚠️ Docker 환경에서는 볼륨 권한을 확인하세요: sudo chown -R 1001:1001 ./data');
      throw error;
    }
  }

  // Response Template methods
  async getResponseTemplate(id: string): Promise<ResponseTemplate | undefined> {
    return this.responseTemplates.get(id);
  }

  async getAllResponseTemplates(): Promise<ResponseTemplate[]> {
    return Array.from(this.responseTemplates.values());
  }

  async createResponseTemplate(template: InsertResponseTemplate): Promise<ResponseTemplate> {
    const id = randomUUID();
    const now = new Date();
    
    const responseTemplate: ResponseTemplate = {
      id,
      inquiryContent: template.inquiryContent,
      department: template.department,
      responseContent: template.responseContent,
      category: template.category,
      keywords: template.keywords && Array.isArray(template.keywords) ? [...template.keywords] : null,
      embedding: null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.responseTemplates.set(id, responseTemplate);
    this.saveSnapshot();
    return responseTemplate;
  }

  async updateResponseTemplate(id: string, updates: Partial<ResponseTemplate>): Promise<ResponseTemplate | undefined> {
    const template = this.responseTemplates.get(id);
    if (!template) return undefined;
    
    const updatedTemplate = {
      ...template,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.responseTemplates.set(id, updatedTemplate);
    this.saveSnapshot();
    return updatedTemplate;
  }

  async deleteResponseTemplate(id: string): Promise<boolean> {
    const template = this.responseTemplates.get(id);
    if (!template) return false;
    
    this.responseTemplates.delete(id);
    this.saveSnapshot();
    return true;
  }

  async findSimilarResponseTemplates(queryText: string, department?: string, limit: number = 3): Promise<Array<ResponseTemplate & { similarity: number }>> {
    const templates = Array.from(this.responseTemplates.values());
    
    // 부서 필터링
    const filteredTemplates = department 
      ? templates.filter(t => t.department === department)
      : templates;
    
    // 간단한 키워드 기반 유사도 계산
    const results = filteredTemplates.map(template => {
      const similarity = this.calculateTextSimilarity(queryText, template.inquiryContent);
      return {
        ...template,
        similarity
      };
    });
    
    return results
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit)
      .filter(result => result.similarity > 0.1);
  }

  private calculateTextSimilarity(text1: string, text2: string): number {
    const words1 = text1.toLowerCase().split(/\s+/);
    const words2 = text2.toLowerCase().split(/\s+/);
    
    const intersection = words1.filter(word => words2.includes(word));
    const union = Array.from(new Set([...words1, ...words2]));
    
    return intersection.length / union.length;
  }

  // Response Feedback methods for training
  async saveResponseFeedback(feedback: InsertResponseFeedback): Promise<ResponseFeedback> {
    const id = randomUUID();
    const now = new Date();
    
    const responseFeedback: ResponseFeedback = {
      id,
      responseId: feedback.responseId,
      petitionId: feedback.petitionId,
      petitionContent: feedback.petitionContent,
      department: feedback.department,
      category: feedback.category,
      aiGeneratedResponse: feedback.aiGeneratedResponse,
      humanEditedResponse: feedback.humanEditedResponse ?? null,
      feedbackType: feedback.feedbackType,
      rating: feedback.rating ?? null,
      comments: feedback.comments ?? null,
      satisfactionScore: feedback.satisfactionScore ?? null,
      satisfactionComments: feedback.satisfactionComments ?? null,
      usedForTraining: feedback.usedForTraining ?? null,
      isOutlier: feedback.isOutlier ?? "false",
      outlierReason: feedback.outlierReason ?? null,
      createdAt: now,
    };
    
    this.responseFeedbacks.set(id, responseFeedback);
    this.saveSnapshot();
    return responseFeedback;
  }

  async getAllFeedbacks(): Promise<ResponseFeedback[]> {
    return Array.from(this.responseFeedbacks.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async updateFeedbackStatus(id: string, status: string): Promise<ResponseFeedback | undefined> {
    const feedback = this.responseFeedbacks.get(id);
    if (!feedback) return undefined;
    
    const updatedFeedback = {
      ...feedback,
      usedForTraining: status,
    };
    
    this.responseFeedbacks.set(id, updatedFeedback);
    this.saveSnapshot();
    return updatedFeedback;
  }

  async updateFeedbackOutlier(id: string, isOutlier: string, outlierReason: string | null): Promise<ResponseFeedback | undefined> {
    const feedback = this.responseFeedbacks.get(id);
    if (!feedback) return undefined;
    
    const updatedFeedback = {
      ...feedback,
      isOutlier,
      outlierReason,
      usedForTraining: isOutlier === "true" ? "rejected" : feedback.usedForTraining,
    };
    
    this.responseFeedbacks.set(id, updatedFeedback);
    this.saveSnapshot();
    return updatedFeedback;
  }

  async getApprovedFeedbacks(): Promise<ResponseFeedback[]> {
    return Array.from(this.responseFeedbacks.values())
      .filter(fb => fb.usedForTraining === "approved")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getFeedbackByPetitionId(petitionId: string): Promise<ResponseFeedback | undefined> {
    return Array.from(this.responseFeedbacks.values())
      .find(fb => fb.petitionId === petitionId);
  }

  async getFeedbackByResponseId(responseId: string): Promise<ResponseFeedback | undefined> {
    return Array.from(this.responseFeedbacks.values())
      .find(fb => fb.responseId === responseId);
  }

  async updateFeedbackSatisfaction(id: string, score: string, comments: string | null): Promise<ResponseFeedback | undefined> {
    const feedback = this.responseFeedbacks.get(id);
    if (!feedback) return undefined;
    
    const updatedFeedback = {
      ...feedback,
      satisfactionScore: score,
      satisfactionComments: comments,
    };
    
    this.responseFeedbacks.set(id, updatedFeedback);
    this.saveSnapshot();
    return updatedFeedback;
  }

  async getSatisfactionStatistics(): Promise<{ average: number; total: number; distribution: Record<string, number> }> {
    const feedbacks = Array.from(this.responseFeedbacks.values())
      .filter(fb => fb.satisfactionScore && fb.satisfactionScore !== "");
    
    const distribution: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
    let sum = 0;
    
    feedbacks.forEach(fb => {
      const score = fb.satisfactionScore!;
      if (distribution.hasOwnProperty(score)) {
        distribution[score]++;
        sum += parseInt(score);
      }
    });
    
    return {
      average: feedbacks.length > 0 ? Math.round((sum / feedbacks.length) * 10) / 10 : 0,
      total: feedbacks.length,
      distribution,
    };
  }

  // Language Model methods
  async getLanguageModel(id: string): Promise<LanguageModel | undefined> {
    return (await this.getAllLanguageModels()).find(model => model.id === id);
  }

  async getAllLanguageModels(): Promise<LanguageModel[]> {
    const { listRemoteModels } = await import("./remote-model-store");
    const merged = new Map(this.languageModels);
    for (const model of await listRemoteModels()) merged.set(model.id, model);
    return Array.from(merged.values())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async createLanguageModel(model: InsertLanguageModel): Promise<LanguageModel> {
    const id = randomUUID();
    const now = new Date();
    
    const languageModel: LanguageModel = {
      id,
      name: model.name,
      type: model.type,
      modelPath: model.modelPath,
      isActive: model.isActive ?? "true",
      priority: model.priority ?? "primary",
      order: model.order ?? "0",
      config: model.config ?? null,
      description: model.description ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    if (["replit", "openai-compatible"].includes(languageModel.config?.provider)) {
      const { saveRemoteModel } = await import("./remote-model-store");
      await saveRemoteModel(languageModel);
      return languageModel;
    }
    this.languageModels.set(id, languageModel);
    this.saveSnapshot();
    return languageModel;
  }

  async updateLanguageModel(id: string, updates: Partial<LanguageModel>): Promise<LanguageModel | undefined> {
    const model = await this.getLanguageModel(id);
    if (!model) return undefined;
    
    const updatedModel = {
      ...model,
      ...updates,
      updatedAt: new Date(),
    };
    
    if (["replit", "openai-compatible"].includes(model.config?.provider)) {
      if (!["replit", "openai-compatible"].includes(updatedModel.config?.provider)) {
        throw new Error("원격 모델의 연결 방식은 삭제 후 새로 등록하세요.");
      }
      const { saveRemoteModel } = await import("./remote-model-store");
      await saveRemoteModel(updatedModel);
      return updatedModel;
    }
    if (["replit", "openai-compatible"].includes(updatedModel.config?.provider)) {
      const { saveRemoteModel } = await import("./remote-model-store");
      await saveRemoteModel(updatedModel);
      this.languageModels.delete(id);
      this.saveSnapshot();
      return updatedModel;
    }
    this.languageModels.set(id, updatedModel);
    this.saveSnapshot();
    return updatedModel;
  }

  async deleteLanguageModel(id: string): Promise<boolean> {
    const { deleteRemoteModel } = await import("./remote-model-store");
    if (await deleteRemoteModel(id)) return true;
    const deleted = this.languageModels.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  async getActiveModels(type?: string): Promise<LanguageModel[]> {
    const models = (await this.getAllLanguageModels())
      .filter(model => model.isActive === "true");
    
    if (type) {
      return models.filter(model => model.type === type);
    }
    
    return models;
  }

  async getModelsByPriority(type: string, priority: string): Promise<LanguageModel[]> {
    return (await this.getAllLanguageModels())
      .filter(model => model.type === type && model.priority === priority && model.isActive === "true")
      .sort((a, b) => parseInt(a.order || "0") - parseInt(b.order || "0"));
  }

  // Training Dataset methods
  async getTrainingDataset(id: string): Promise<TrainingDataset | undefined> {
    return this.trainingDatasets.get(id);
  }

  async getAllTrainingDatasets(): Promise<TrainingDataset[]> {
    return Array.from(this.trainingDatasets.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getTrainingDatasetByPath(filePath: string): Promise<TrainingDataset | undefined> {
    return Array.from(this.trainingDatasets.values())
      .find(d => d.filePath === filePath);
  }

  async createTrainingDataset(dataset: InsertTrainingDataset): Promise<TrainingDataset> {
    const id = randomUUID();
    const now = new Date();
    
    const trainingDataset: TrainingDataset = {
      id,
      name: dataset.name,
      description: dataset.description ?? null,
      fileType: dataset.fileType,
      filePath: dataset.filePath,
      recordCount: dataset.recordCount ?? "0",
      status: dataset.status ?? "uploaded",
      trainingResult: (dataset.trainingResult as TrainingDataset['trainingResult']) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.trainingDatasets.set(id, trainingDataset);
    this.saveSnapshot();
    return trainingDataset;
  }

  async updateTrainingDataset(id: string, updates: Partial<TrainingDataset>): Promise<TrainingDataset | undefined> {
    const dataset = this.trainingDatasets.get(id);
    if (!dataset) return undefined;
    
    const updatedDataset = {
      ...dataset,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.trainingDatasets.set(id, updatedDataset);
    this.saveSnapshot();
    return updatedDataset;
  }

  async deleteTrainingDataset(id: string): Promise<boolean> {
    const deleted = this.trainingDatasets.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // Answer Key methods
  async getAnswerKey(id: string): Promise<AnswerKey | undefined> {
    return this.answerKeys.get(id);
  }

  async getAllAnswerKeys(): Promise<AnswerKey[]> {
    return Array.from(this.answerKeys.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createAnswerKey(answerKey: InsertAnswerKey): Promise<AnswerKey> {
    const id = randomUUID();
    const now = new Date();
    
    const newAnswerKey: AnswerKey = {
      id,
      name: answerKey.name,
      description: answerKey.description ?? null,
      fileType: answerKey.fileType,
      filePath: answerKey.filePath,
      recordCount: answerKey.recordCount ?? "0",
      evaluationResult: (answerKey.evaluationResult as AnswerKey['evaluationResult']) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.answerKeys.set(id, newAnswerKey);
    this.saveSnapshot();
    return newAnswerKey;
  }

  async updateAnswerKey(id: string, updates: Partial<AnswerKey>): Promise<AnswerKey | undefined> {
    const answerKey = this.answerKeys.get(id);
    if (!answerKey) return undefined;
    
    const updatedAnswerKey = {
      ...answerKey,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.answerKeys.set(id, updatedAnswerKey);
    this.saveSnapshot();
    return updatedAnswerKey;
  }

  async deleteAnswerKey(id: string): Promise<boolean> {
    const deleted = this.answerKeys.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // Accuracy History methods
  async getAccuracyHistory(id: string): Promise<AccuracyHistory | undefined> {
    return this.accuracyHistories.get(id);
  }

  async getAllAccuracyHistory(): Promise<AccuracyHistory[]> {
    return Array.from(this.accuracyHistories.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getLatestAccuracyByType(measurementType: string): Promise<AccuracyHistory | undefined> {
    const histories = Array.from(this.accuracyHistories.values())
      .filter(h => h.measurementType === measurementType)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    
    return histories.length > 0 ? histories[0] : undefined;
  }

  async createAccuracyHistory(history: InsertAccuracyHistory): Promise<AccuracyHistory> {
    const id = randomUUID();
    const now = new Date();
    
    const newHistory: AccuracyHistory = {
      id,
      measurementType: history.measurementType,
      evaluationContext: history.evaluationContext ?? null,
      overallAccuracy: history.overallAccuracy,
      totalPetitions: history.totalPetitions,
      totalCorrect: history.totalCorrect,
      departmentResults: (history.departmentResults as AccuracyHistory['departmentResults']) ?? null,
      processingTimeMs: history.processingTimeMs ?? null,
      createdAt: now,
    };
    
    this.accuracyHistories.set(id, newHistory);
    this.saveSnapshot();
    return newHistory;
  }

  // Integration Settings methods
  async getIntegrationSetting(id: string): Promise<IntegrationSetting | undefined> {
    return this.integrationSettings.get(id);
  }

  async getAllIntegrationSettings(): Promise<IntegrationSetting[]> {
    return Array.from(this.integrationSettings.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createIntegrationSetting(setting: InsertIntegrationSetting): Promise<IntegrationSetting> {
    const id = randomUUID();
    const now = new Date();
    
    const newSetting: IntegrationSetting = {
      id,
      name: setting.name,
      type: setting.type,
      isActive: setting.isActive ?? "true",
      description: setting.description ?? null,
      apiConfig: (setting.apiConfig as IntegrationSetting['apiConfig']) ?? null,
      dbConfig: (setting.dbConfig as IntegrationSetting['dbConfig']) ?? null,
      lastSyncAt: null,
      lastSyncStatus: null,
      lastSyncResult: null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.integrationSettings.set(id, newSetting);
    this.saveSnapshot();
    return newSetting;
  }

  async updateIntegrationSetting(id: string, updates: Partial<IntegrationSetting>): Promise<IntegrationSetting | undefined> {
    const setting = this.integrationSettings.get(id);
    if (!setting) return undefined;
    
    const updatedSetting = {
      ...setting,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.integrationSettings.set(id, updatedSetting);
    this.saveSnapshot();
    return updatedSetting;
  }

  async deleteIntegrationSetting(id: string): Promise<boolean> {
    const deleted = this.integrationSettings.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  async getActiveIntegrationSettings(): Promise<IntegrationSetting[]> {
    return Array.from(this.integrationSettings.values())
      .filter(setting => setting.isActive === "true")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  // License methods
  async getLicense(id: string): Promise<License | undefined> {
    return this.licenses.get(id);
  }

  async getLicenseByKey(licenseKey: string): Promise<License | undefined> {
    return Array.from(this.licenses.values()).find(
      license => license.licenseKey === licenseKey
    );
  }

  async getAllLicenses(): Promise<License[]> {
    return Array.from(this.licenses.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getActiveLicense(): Promise<License | undefined> {
    const now = new Date();
    return Array.from(this.licenses.values()).find(
      license => license.isActive === "true" && new Date(license.expiresAt) > now
    );
  }

  async createLicense(license: InsertLicense): Promise<License> {
    const id = randomUUID();
    const now = new Date();
    
    const newLicense: License = {
      id,
      organizationName: license.organizationName,
      licenseKey: license.licenseKey,
      licenseType: license.licenseType,
      issuedAt: license.issuedAt ?? now,
      expiresAt: license.expiresAt,
      isActive: license.isActive ?? "true",
      maxUsers: license.maxUsers ?? null,
      features: (license.features as License['features']) ?? null,
      metadata: (license.metadata as License['metadata']) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.licenses.set(id, newLicense);
    this.saveSnapshot();
    return newLicense;
  }

  async updateLicense(id: string, updates: Partial<License>): Promise<License | undefined> {
    const license = this.licenses.get(id);
    if (!license) return undefined;
    
    const updatedLicense = {
      ...license,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.licenses.set(id, updatedLicense);
    this.saveSnapshot();
    return updatedLicense;
  }

  async deleteLicense(id: string): Promise<boolean> {
    const deleted = this.licenses.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // --- AICC 설정 관련 메서드 ---

  async getAiccSetting(id: string): Promise<AiccSetting | undefined> {
    return this.aiccSettings.get(id);
  }

  private findAiccSettingByFeature(featureName: string): AiccSetting | undefined {
    return Array.from(this.aiccSettings.values()).find(s => s.featureName === featureName);
  }

  async getAiccSettingByFeature(featureName: string): Promise<AiccSetting | undefined> {
    return this.findAiccSettingByFeature(featureName);
  }

  async getAllAiccSettings(): Promise<AiccSetting[]> {
    return Array.from(this.aiccSettings.values());
  }

  async createAiccSetting(setting: InsertAiccSetting): Promise<AiccSetting> {
    const validatedSetting = insertAiccSettingSchema.parse(setting);
    // Do not await between the uniqueness check and mutation. Async functions
    // run synchronously until their first await, making this in-memory insert
    // atomic with respect to other calls in the same Node.js process.
    const existing = this.findAiccSettingByFeature(validatedSetting.featureName);
    if (existing) {
      throw new Error(`AICC setting already exists for feature: ${validatedSetting.featureName}`);
    }

    const id = randomUUID();
    const now = new Date();
    
    const newSetting: AiccSetting = {
      id,
      featureName: validatedSetting.featureName,
      isEnabled: validatedSetting.isEnabled ?? "false",
      config: (validatedSetting.config as AiccSetting['config']) ?? null,
      description: validatedSetting.description ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.aiccSettings.set(id, newSetting);
    this.saveSnapshot();
    return newSetting;
  }

  async updateAiccSetting(id: string, updates: UpdateAiccSetting): Promise<AiccSetting | undefined> {
    const setting = this.aiccSettings.get(id);
    if (!setting) return undefined;

    const allowedUpdates = Object.fromEntries(
      ["featureName", "isEnabled", "config", "description"]
        .filter((key) => Object.prototype.hasOwnProperty.call(updates, key))
        .map((key) => [key, updates[key as keyof UpdateAiccSetting]]),
    );
    const validatedUpdates = updateAiccSettingSchema.parse(allowedUpdates);

    if (validatedUpdates.featureName && validatedUpdates.featureName !== setting.featureName) {
      // Keep the conflict check and write in the same synchronous execution
      // segment for the same reason as createAiccSetting.
      const conflicting = this.findAiccSettingByFeature(validatedUpdates.featureName);
      if (conflicting && conflicting.id !== id) {
        throw new Error(`AICC setting already exists for feature: ${validatedUpdates.featureName}`);
      }
    }
    
    const updatedSetting: AiccSetting = {
      ...setting,
      featureName: validatedUpdates.featureName ?? setting.featureName,
      isEnabled: validatedUpdates.isEnabled ?? setting.isEnabled,
      config: validatedUpdates.config === undefined
        ? setting.config
        : (validatedUpdates.config as AiccSetting["config"]) ?? null,
      description: validatedUpdates.description === undefined ? setting.description : validatedUpdates.description,
      updatedAt: new Date(),
    };
    
    this.aiccSettings.set(id, updatedSetting);
    this.saveSnapshot();
    return updatedSetting;
  }

  // --- 채팅 세션 관련 메서드 ---

  async getChatSession(id: string): Promise<ChatSession | undefined> {
    return this.chatSessions.get(id);
  }

  async getAllChatSessions(): Promise<ChatSession[]> {
    return Array.from(this.chatSessions.values())
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  }

  async getActiveChatSessions(): Promise<ChatSession[]> {
    return Array.from(this.chatSessions.values())
      .filter(s => s.status === 'active')
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  }

  async createChatSession(session: InsertChatSession): Promise<ChatSession> {
    const id = randomUUID();
    const now = new Date();
    
    const newSession: ChatSession = {
      id,
      petitionId: session.petitionId ?? null,
      userId: session.userId ?? null,
      userName: session.userName ?? null,
      status: session.status ?? 'active',
      assignedDepartment: session.assignedDepartment ?? null,
      assignedAgent: session.assignedAgent ?? null,
      startedAt: session.startedAt ?? now,
      endedAt: session.endedAt ?? null,
      metadata: (session.metadata as ChatSession['metadata']) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.chatSessions.set(id, newSession);
    this.saveSnapshot();
    return newSession;
  }

  async convertChatSessionToPetition(sessionId: string, input: InsertPetition): Promise<Petition> {
    return this.enqueueSnapshot(() => {
      const session = this.chatSessions.get(sessionId);
      if (!session) throw new Error('Chat session not found');
      const existingId = session.metadata?.convertedPetitionId;
      if (existingId) {
        const existing = this.petitions.get(existingId);
        if (!existing) throw new Error('Converted petition not found');
        return existing;
      }
      if (session.status === 'converted_to_petition') throw new Error('Chat session already converted');
      const counter = this.petitionCounter;
      const hadPendingSave = Boolean(this.saveTimer);
      let committed = false;
      let petition: Petition | undefined;
      try {
        // No await between mutation and commit: other requests cannot observe a
        // half-converted session. Snapshot writers share the same queue.
        petition = this.createPetitionRecord(input);
        this.chatSessions.set(sessionId, {
          ...session, status: 'converted_to_petition', updatedAt: new Date(),
          metadata: { ...session.metadata, convertedPetitionId: petition.id },
        });
        this._saveSnapshotSync();
        committed = true;
        return petition;
      } catch (error) {
        if (petition) this.petitions.delete(petition.id);
        this.chatSessions.set(sessionId, session);
        this.petitionCounter = counter;
        throw error;
      } finally {
        if (this.saveTimer) clearTimeout(this.saveTimer);
        this.saveTimer = null;
        if (!committed && hadPendingSave) this.saveSnapshot();
      }
    });
  }

  async updateChatSession(id: string, updates: Partial<ChatSession>): Promise<ChatSession | undefined> {
    const session = this.chatSessions.get(id);
    if (!session) return undefined;
    
    const updatedSession = {
      ...session,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.chatSessions.set(id, updatedSession);
    this.saveSnapshot();
    return updatedSession;
  }

  async closeChatSession(id: string): Promise<ChatSession | undefined> {
    const session = this.chatSessions.get(id);
    if (!session) return undefined;
    
    const updatedSession = {
      ...session,
      status: 'closed' as const,
      endedAt: new Date(),
      updatedAt: new Date(),
    };
    
    this.chatSessions.set(id, updatedSession);
    this.saveSnapshot();
    return updatedSession;
  }

  // --- 채팅 메시지 관련 메서드 ---

  async getChatMessage(id: string): Promise<ChatMessage | undefined> {
    return this.chatMessages.get(id);
  }

  async getChatMessagesBySession(sessionId: string): Promise<ChatMessage[]> {
    return Array.from(this.chatMessages.values())
      .filter(m => m.sessionId === sessionId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async createChatMessage(message: InsertChatMessage): Promise<ChatMessage> {
    if (!this.chatSessions.has(message.sessionId)) throw new Error('Chat session not found');
    const id = randomUUID();
    const now = new Date();
    
    const newMessage: ChatMessage = {
      id,
      sessionId: message.sessionId,
      senderType: message.senderType,
      senderId: message.senderId ?? null,
      senderName: message.senderName ?? null,
      messageType: message.messageType ?? 'text',
      content: message.content,
      voiceData: (message.voiceData as ChatMessage['voiceData']) ?? null,
      aiMetadata: (message.aiMetadata as ChatMessage['aiMetadata']) ?? null,
      isRead: message.isRead ?? 'false',
      createdAt: now,
    };
    
    this.chatMessages.set(id, newMessage);
    this.saveSnapshot();
    return newMessage;
  }

  async updateChatMessage(id: string, updates: Partial<ChatMessage>): Promise<ChatMessage | undefined> {
    const message = this.chatMessages.get(id);
    if (!message) return undefined;
    
    const updatedMessage = {
      ...message,
      ...updates,
    };
    
    this.chatMessages.set(id, updatedMessage);
    this.saveSnapshot();
    return updatedMessage;
  }

  async markMessagesAsRead(sessionId: string): Promise<void> {
    const messages = await this.getChatMessagesBySession(sessionId);
    messages.forEach(message => {
      if (message.isRead === 'false') {
        this.chatMessages.set(message.id, {
          ...message,
          isRead: 'true',
        });
      }
    });
    this.saveSnapshot();
  }

  // --- AICC 통계 관련 메서드 ---

  async getAiccStatistic(id: string): Promise<AiccStatistic | undefined> {
    return this.aiccStatistics.get(id);
  }

  async getAiccStatisticByDate(date: string): Promise<AiccStatistic | undefined> {
    return Array.from(this.aiccStatistics.values()).find(s => s.date === date);
  }

  async getAllAiccStatistics(): Promise<AiccStatistic[]> {
    return Array.from(this.aiccStatistics.values())
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async createAiccStatistic(statistic: InsertAiccStatistic): Promise<AiccStatistic> {
    const id = randomUUID();
    const now = new Date();
    
    const newStatistic: AiccStatistic = {
      id,
      date: statistic.date,
      totalSessions: statistic.totalSessions ?? '0',
      activeSessions: statistic.activeSessions ?? '0',
      avgResponseTime: statistic.avgResponseTime ?? '0',
      avgSessionDuration: statistic.avgSessionDuration ?? '0',
      aiResolvedRate: statistic.aiResolvedRate ?? '0',
      satisfactionScore: statistic.satisfactionScore ?? '0',
      sttUsageCount: statistic.sttUsageCount ?? '0',
      ttsUsageCount: statistic.ttsUsageCount ?? '0',
      createdAt: now,
    };
    
    this.aiccStatistics.set(id, newStatistic);
    this.saveSnapshot();
    return newStatistic;
  }

  async updateAiccStatistic(id: string, updates: Partial<AiccStatistic>): Promise<AiccStatistic | undefined> {
    const statistic = this.aiccStatistics.get(id);
    if (!statistic) return undefined;
    
    const updatedStatistic = {
      ...statistic,
      ...updates,
    };
    
    this.aiccStatistics.set(id, updatedStatistic);
    this.saveSnapshot();
    return updatedStatistic;
  }

  // --- 콜센터 연동 관련 메서드 ---

  async getCallCenterIntegration(id: string): Promise<CallCenterIntegration | undefined> {
    return this.callCenterIntegrations.get(id);
  }

  async getAllCallCenterIntegrations(): Promise<CallCenterIntegration[]> {
    return Array.from(this.callCenterIntegrations.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async getActiveCallCenterIntegrations(): Promise<CallCenterIntegration[]> {
    return Array.from(this.callCenterIntegrations.values())
      .filter(integration => integration.isActive === 'true')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async createCallCenterIntegration(integration: InsertCallCenterIntegration): Promise<CallCenterIntegration> {
    const id = randomUUID();
    const now = new Date();
    
    const newIntegration: CallCenterIntegration = {
      id,
      providerName: integration.providerName,
      apiEndpoint: integration.apiEndpoint,
      apiKey: integration.apiKey,
      apiSecret: integration.apiSecret ?? null,
      isActive: integration.isActive ?? 'true',
      syncInterval: integration.syncInterval ?? '5',
      syncEnabled: integration.syncEnabled ?? 'false',
      config: integration.config ? {
        authType: integration.config.authType as string | undefined,
        headers: integration.config.headers as Record<string, string> | undefined,
        timeout: integration.config.timeout as number | undefined,
        retryAttempts: integration.config.retryAttempts as number | undefined,
        customFields: integration.config.customFields as Record<string, string> | undefined,
      } : null,
      lastSyncAt: integration.lastSyncAt ?? null,
      lastSyncStatus: integration.lastSyncStatus ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.callCenterIntegrations.set(id, newIntegration);
    this.saveSnapshot();
    return newIntegration;
  }

  async updateCallCenterIntegration(id: string, updates: Partial<CallCenterIntegration>): Promise<CallCenterIntegration | undefined> {
    const integration = this.callCenterIntegrations.get(id);
    if (!integration) return undefined;
    
    const updatedIntegration: CallCenterIntegration = {
      ...integration,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.callCenterIntegrations.set(id, updatedIntegration);
    this.saveSnapshot();
    return updatedIntegration;
  }

  async deleteCallCenterIntegration(id: string): Promise<boolean> {
    const deleted = this.callCenterIntegrations.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // --- 콜센터 통화 기록 관련 메서드 ---

  async getCallRecord(id: string): Promise<CallRecord | undefined> {
    return this.callRecords.get(id);
  }

  async getCallRecordByExternalId(integrationId: string, externalCallId: string): Promise<CallRecord | undefined> {
    return Array.from(this.callRecords.values()).find(
      record => record.integrationId === integrationId && record.externalCallId === externalCallId
    );
  }

  async getAllCallRecords(): Promise<CallRecord[]> {
    return Array.from(this.callRecords.values())
      .sort((a, b) => new Date(b.callStartTime).getTime() - new Date(a.callStartTime).getTime());
  }

  async getCallRecordsByIntegration(integrationId: string): Promise<CallRecord[]> {
    return Array.from(this.callRecords.values())
      .filter(record => record.integrationId === integrationId)
      .sort((a, b) => new Date(b.callStartTime).getTime() - new Date(a.callStartTime).getTime());
  }

  async getUnconvertedCallRecords(): Promise<CallRecord[]> {
    return Array.from(this.callRecords.values())
      .filter(record => record.convertedToPetition === 'false')
      .sort((a, b) => new Date(b.callStartTime).getTime() - new Date(a.callStartTime).getTime());
  }

  async createCallRecord(record: InsertCallRecord): Promise<CallRecord> {
    const id = randomUUID();
    const now = new Date();
    
    const newRecord: CallRecord = {
      id,
      integrationId: record.integrationId,
      externalCallId: record.externalCallId,
      customerName: record.customerName,
      customerPhone: record.customerPhone,
      agentName: record.agentName ?? null,
      agentId: record.agentId ?? null,
      callStartTime: record.callStartTime,
      callEndTime: record.callEndTime ?? null,
      duration: record.duration ?? '0',
      callType: record.callType ?? 'inbound',
      recordingUrl: record.recordingUrl ?? null,
      transcript: record.transcript ?? null,
      summary: record.summary ?? null,
      category: record.category ?? null,
      sentiment: record.sentiment ?? null,
      convertedToPetition: record.convertedToPetition ?? 'false',
      petitionId: record.petitionId ?? null,
      metadata: record.metadata ? {
        queueTime: record.metadata.queueTime as number | undefined,
        transferCount: record.metadata.transferCount as number | undefined,
        callbackRequested: record.metadata.callbackRequested as boolean | undefined,
        tags: record.metadata.tags as string[] | undefined,
        customFields: record.metadata.customFields as Record<string, any> | undefined,
      } : null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.callRecords.set(id, newRecord);
    this.saveSnapshot();
    return newRecord;
  }

  async updateCallRecord(id: string, updates: Partial<CallRecord>): Promise<CallRecord | undefined> {
    const record = this.callRecords.get(id);
    if (!record) return undefined;
    
    const updatedRecord: CallRecord = {
      ...record,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.callRecords.set(id, updatedRecord);
    this.saveSnapshot();
    return updatedRecord;
  }

  async convertCallRecordToPetition(callRecordId: string, petitionId: string): Promise<CallRecord | undefined> {
    const record = this.callRecords.get(callRecordId);
    if (!record) return undefined;
    
    const updatedRecord: CallRecord = {
      ...record,
      convertedToPetition: 'true',
      petitionId,
      updatedAt: new Date(),
    };
    
    this.callRecords.set(callRecordId, updatedRecord);
    this.saveSnapshot();
    return updatedRecord;
  }

  // --- RAG 데이터 관련 메서드 ---

  async getRagData(id: string): Promise<RagData | undefined> {
    return this.ragData.get(id);
  }

  async getAllRagData(): Promise<RagData[]> {
    return Array.from(this.ragData.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async getRagDataByDepartment(department: string): Promise<RagData[]> {
    return Array.from(this.ragData.values())
      .filter(data => data.department === department)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async createRagData(data: InsertRagData): Promise<RagData> {
    const id = randomUUID();
    const now = new Date();
    
    const newData: RagData = {
      id,
      fileName: data.fileName,
      department: data.department,
      category: data.category,
      description: data.description ?? null,
      fileType: data.fileType ?? 'pdf',
      fileSize: data.fileSize,
      chunkCount: data.chunkCount ?? '0',
      uploadedBy: data.uploadedBy ?? null,
      createdAt: now,
    };
    
    this.ragData.set(id, newData);
    this.saveSnapshot();
    return newData;
  }

  async deleteRagData(id: string): Promise<boolean> {
    const deleted = this.ragData.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // --- 민원 분류 코드 관련 메서드 ---

  async getPetitionCategory(id: string): Promise<PetitionCategory | undefined> {
    return this.petitionCategories.get(id);
  }

  async getAllPetitionCategories(): Promise<PetitionCategory[]> {
    return Array.from(this.petitionCategories.values())
      .sort((a, b) => parseInt(a.sortOrder) - parseInt(b.sortOrder));
  }

  async getPetitionCategoriesByLevel(level: string): Promise<PetitionCategory[]> {
    return Array.from(this.petitionCategories.values())
      .filter(cat => cat.level === level && cat.isActive === "true")
      .sort((a, b) => parseInt(a.sortOrder) - parseInt(b.sortOrder));
  }

  async getPetitionCategoriesByParent(parentCode: string): Promise<PetitionCategory[]> {
    return Array.from(this.petitionCategories.values())
      .filter(cat => cat.parentCode === parentCode && cat.isActive === "true")
      .sort((a, b) => parseInt(a.sortOrder) - parseInt(b.sortOrder));
  }

  async getPetitionCategoriesHierarchy(): Promise<{
    types: PetitionCategory[];
    main: PetitionCategory[];
    sub: PetitionCategory[];
    detail: PetitionCategory[];
  }> {
    const categories = Array.from(this.petitionCategories.values())
      .filter(cat => cat.isActive === "true")
      .sort((a, b) => parseInt(a.sortOrder) - parseInt(b.sortOrder));
    
    return {
      types: categories.filter(cat => cat.level === "type"),
      main: categories.filter(cat => cat.level === "main"),
      sub: categories.filter(cat => cat.level === "sub"),
      detail: categories.filter(cat => cat.level === "detail"),
    };
  }

  async createPetitionCategory(category: InsertPetitionCategory): Promise<PetitionCategory> {
    const id = randomUUID();
    const now = new Date();
    
    const newCategory: PetitionCategory = {
      id,
      level: category.level,
      code: category.code,
      name: category.name,
      parentCode: category.parentCode ?? null,
      department: category.department ?? null,
      description: category.description ?? null,
      keywords: category.keywords ?? null,
      isActive: category.isActive ?? "true",
      sortOrder: category.sortOrder ?? "0",
      createdAt: now,
      updatedAt: now,
    };
    
    this.petitionCategories.set(id, newCategory);
    this.saveSnapshot();
    return newCategory;
  }

  async updatePetitionCategory(id: string, updates: Partial<PetitionCategory>): Promise<PetitionCategory | undefined> {
    const category = this.petitionCategories.get(id);
    if (!category) return undefined;
    
    const updatedCategory: PetitionCategory = {
      ...category,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.petitionCategories.set(id, updatedCategory);
    this.saveSnapshot();
    return updatedCategory;
  }

  async deletePetitionCategory(id: string): Promise<boolean> {
    const deleted = this.petitionCategories.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  async initializeDefaultCategories(): Promise<void> {
    // 민원유형 (type level)
    const types = ["궁금합니다", "기타", "불편했어요", "제안합니다", "칭찬합니다"];
    
    // 대분류 (main level)
    const mainCategories = [
      { name: "결제", keywords: ["결제", "카드", "결제오류", "결제취소"] },
      { name: "고객제안", keywords: ["제안", "건의", "아이디어"] },
      { name: "공용역", keywords: ["공용역", "역사", "역"] },
      { name: "기타", keywords: ["기타", "그외"] },
      { name: "기타민원", keywords: ["재민원", "반복민원", "특이민원"] },
      { name: "동탄역", keywords: ["동탄역", "동탄"] },
      { name: "반환", keywords: ["환불", "취소", "반환", "배상"] },
      { name: "발권", keywords: ["발권", "예매", "승차권"] },
      { name: "수서관리역", keywords: ["수서역", "수서"] },
      { name: "앱/홈페이지", keywords: ["앱", "홈페이지", "어플", "웹사이트"] },
      { name: "열차", keywords: ["열차", "차량", "승무원", "서비스"] },
      { name: "예약", keywords: ["예약", "예매", "예약변경"] },
      { name: "유실물", keywords: ["유실물", "분실", "습득"] },
      { name: "정차역", keywords: ["정차역", "역"] },
      { name: "직원", keywords: ["직원", "승무원", "역무원", "고객센터"] },
      { name: "평택지제역", keywords: ["평택지제역", "평택", "지제"] },
      { name: "할인", keywords: ["할인", "쿠폰", "혜택", "운임"] },
      { name: "회원", keywords: ["회원", "가입", "탈회", "정보"] },
    ];

    let sortOrder = 0;

    // Create types
    for (const typeName of types) {
      const existingType = Array.from(this.petitionCategories.values())
        .find(cat => cat.level === "type" && cat.name === typeName);
      
      if (!existingType) {
        await this.createPetitionCategory({
          level: "type",
          code: typeName,
          name: typeName,
          sortOrder: String(sortOrder++),
        });
      }
    }

    // Create main categories for each type
    for (const typeName of types) {
      for (const main of mainCategories) {
        const existingMain = Array.from(this.petitionCategories.values())
          .find(cat => cat.level === "main" && cat.name === main.name && cat.parentCode === typeName);
        
        if (!existingMain) {
          await this.createPetitionCategory({
            level: "main",
            code: main.name,
            name: main.name,
            parentCode: typeName,
            keywords: main.keywords,
            sortOrder: String(sortOrder++),
          });
        }
      }
    }

    console.log(`[MemStorage] 기본 민원 분류 코드 ${this.petitionCategories.size}개가 초기화되었습니다.`);
  }

  // --- 반려신청 관련 메서드 ---

  async getPendingRejectionRequests(): Promise<Petition[]> {
    return Array.from(this.petitions.values()).filter(p => p.rejectionRequestStatus === "requested");
  }

  async getAllRejectionRequests(): Promise<Petition[]> {
    return Array.from(this.petitions.values()).filter(p => p.rejectionRequestStatus !== null && p.rejectionRequestStatus !== undefined);
  }

  // --- 처리기한 연장 관련 메서드 ---

  async getDeadlineExtension(id: string): Promise<DeadlineExtension | undefined> {
    return this.deadlineExtensions.get(id);
  }

  async getDeadlineExtensionsByPetition(petitionId: string): Promise<DeadlineExtension[]> {
    return Array.from(this.deadlineExtensions.values())
      .filter(ext => ext.petitionId === petitionId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getDeadlineExtensionsByDepartment(department: string): Promise<DeadlineExtension[]> {
    return Array.from(this.deadlineExtensions.values())
      .filter(ext => ext.department === department)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getPendingDeadlineExtensions(): Promise<DeadlineExtension[]> {
    return Array.from(this.deadlineExtensions.values())
      .filter(ext => ext.status === "pending")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async getAllDeadlineExtensions(): Promise<DeadlineExtension[]> {
    return Array.from(this.deadlineExtensions.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createDeadlineExtension(extension: InsertDeadlineExtension): Promise<DeadlineExtension> {
    const id = randomUUID();
    const now = new Date();
    
    const newExtension: DeadlineExtension = {
      id,
      petitionId: extension.petitionId,
      department: extension.department,
      requestedBy: extension.requestedBy,
      originalDeadline: extension.originalDeadline,
      requestedDeadline: extension.requestedDeadline,
      approvedDeadline: extension.approvedDeadline ?? null,
      reason: extension.reason,
      status: extension.status ?? "pending",
      approvedBy: extension.approvedBy ?? null,
      approvalComment: extension.approvalComment ?? null,
      createdAt: now,
      updatedAt: now,
    };
    
    this.deadlineExtensions.set(id, newExtension);
    this.saveSnapshot();
    return newExtension;
  }

  async updateDeadlineExtension(id: string, updates: Partial<DeadlineExtension>): Promise<DeadlineExtension | undefined> {
    const extension = this.deadlineExtensions.get(id);
    if (!extension) return undefined;
    
    const updatedExtension: DeadlineExtension = {
      ...extension,
      ...updates,
      updatedAt: new Date(),
    };
    
    this.deadlineExtensions.set(id, updatedExtension);
    this.saveSnapshot();
    return updatedExtension;
  }

  async approveDeadlineExtension(id: string, approvedBy: string, approvedDeadline: Date, comment?: string): Promise<DeadlineExtension | undefined> {
    const extension = this.deadlineExtensions.get(id);
    if (!extension) return undefined;
    
    const updatedExtension: DeadlineExtension = {
      ...extension,
      status: "approved",
      approvedBy,
      approvedDeadline,
      approvalComment: comment ?? null,
      updatedAt: new Date(),
    };
    
    this.deadlineExtensions.set(id, updatedExtension);
    
    // Also update petition's deadline
    const petition = this.petitions.get(extension.petitionId);
    if (petition) {
      const updatedPetition: Petition = {
        ...petition,
        dueDate: approvedDeadline,
        deadlineExtensionStatus: "approved",
        updatedAt: new Date(),
      };
      this.petitions.set(extension.petitionId, updatedPetition);
    }
    
    this.saveSnapshot();
    return updatedExtension;
  }

  async rejectDeadlineExtension(id: string, approvedBy: string, comment?: string): Promise<DeadlineExtension | undefined> {
    const extension = this.deadlineExtensions.get(id);
    if (!extension) return undefined;
    
    const updatedExtension: DeadlineExtension = {
      ...extension,
      status: "rejected",
      approvedBy,
      approvalComment: comment ?? null,
      updatedAt: new Date(),
    };
    
    this.deadlineExtensions.set(id, updatedExtension);
    
    // Also update petition's deadline extension status
    const petition = this.petitions.get(extension.petitionId);
    if (petition) {
      const updatedPetition: Petition = {
        ...petition,
        deadlineExtensionStatus: "rejected",
        updatedAt: new Date(),
      };
      this.petitions.set(extension.petitionId, updatedPetition);
    }
    
    this.saveSnapshot();
    return updatedExtension;
  }

  // --- 사용자 전자서명 관련 메서드 ---

  private generateSignatureHash(signatureData: string): string {
    return crypto.createHash('sha256').update(signatureData).digest('hex');
  }

  private encryptData(data: string): string {
    const iv = crypto.randomBytes(16);
    const key = crypto.scryptSync(this.encryptionKey, 'salt', 32);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    let encrypted = cipher.update(data, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + encrypted;
  }

  private decryptData(encryptedData: string): string {
    const [ivHex, encrypted] = encryptedData.split(':');
    const iv = Buffer.from(ivHex, 'hex');
    const key = crypto.scryptSync(this.encryptionKey, 'salt', 32);
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }

  async getUserSignature(id: string): Promise<UserSignature | undefined> {
    return this.userSignatures.get(id);
  }

  async getUserSignatureByUser(userId: string): Promise<UserSignature | undefined> {
    return Array.from(this.userSignatures.values())
      .find(sig => sig.userId === userId);
  }

  async getActiveUserSignature(userId: string): Promise<UserSignature | undefined> {
    return Array.from(this.userSignatures.values())
      .find(sig => sig.userId === userId && sig.isActive === "true");
  }

  async getAllUserSignatures(): Promise<UserSignature[]> {
    return Array.from(this.userSignatures.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createUserSignature(signature: InsertUserSignature): Promise<UserSignature> {
    const id = randomUUID();
    const now = new Date();
    
    // Deactivate previous signatures for this user
    const existingSignatures = Array.from(this.userSignatures.values())
      .filter(sig => sig.userId === signature.userId && sig.isActive === "true");
    
    for (const existing of existingSignatures) {
      this.userSignatures.set(existing.id, {
        ...existing,
        isActive: "false",
        updatedAt: now,
      });
    }
    
    const newSignature: UserSignature = {
      id,
      userId: signature.userId,
      signatureType: signature.signatureType ?? "drawn",
      signatureData: signature.signatureData,
      encryptedHash: this.generateSignatureHash(signature.signatureData),
      certificateId: signature.certificateId ?? null,
      isActive: signature.isActive ?? "true",
      createdAt: now,
      updatedAt: now,
    };
    
    this.userSignatures.set(id, newSignature);
    this.saveSnapshot();
    return newSignature;
  }

  async updateUserSignature(id: string, updates: Partial<UserSignature>): Promise<UserSignature | undefined> {
    const signature = this.userSignatures.get(id);
    if (!signature) return undefined;
    
    const updatedSignature: UserSignature = {
      ...signature,
      ...updates,
      updatedAt: new Date(),
    };
    
    // Regenerate hash if signature data changed
    if (updates.signatureData) {
      updatedSignature.encryptedHash = this.generateSignatureHash(updates.signatureData);
    }
    
    this.userSignatures.set(id, updatedSignature);
    this.saveSnapshot();
    return updatedSignature;
  }

  async deleteUserSignature(id: string): Promise<boolean> {
    const deleted = this.userSignatures.delete(id);
    if (deleted) {
      this.saveSnapshot();
    }
    return deleted;
  }

  // --- 결재 이력 관련 메서드 ---

  async getApprovalHistory(id: string): Promise<ApprovalHistory | undefined> {
    return this.approvalHistoryRecords.get(id);
  }

  async getApprovalHistoryByPetition(petitionId: string): Promise<ApprovalHistory[]> {
    return Array.from(this.approvalHistoryRecords.values())
      .filter(record => record.petitionId === petitionId)
      .sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime());
  }

  async getApprovalHistoryByApprover(approverId: string): Promise<ApprovalHistory[]> {
    return Array.from(this.approvalHistoryRecords.values())
      .filter(record => record.approverId === approverId)
      .sort((a, b) => b.approvedAt.getTime() - a.approvedAt.getTime());
  }

  async getAllApprovalHistory(): Promise<ApprovalHistory[]> {
    return Array.from(this.approvalHistoryRecords.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createApprovalHistory(history: InsertApprovalHistory): Promise<ApprovalHistory> {
    const id = randomUUID();
    const now = new Date();
    
    // Encrypt the approval data
    const approvalData = {
      petitionId: history.petitionId,
      department: history.department,
      approvalStep: history.approvalStep,
      approverId: history.approverId,
      approverName: history.approverName,
      action: history.action,
      timestamp: now.toISOString(),
      signatureId: history.signatureId,
    };
    
    const encryptedData = this.encryptData(JSON.stringify(approvalData));
    const timestampHash = crypto.createHash('sha256')
      .update(now.toISOString() + history.petitionId + history.approverId + history.action)
      .digest('hex');
    
    const newHistory: ApprovalHistory = {
      id,
      petitionId: history.petitionId,
      department: history.department,
      approvalStep: history.approvalStep,
      approverId: history.approverId,
      approverName: history.approverName,
      action: history.action,
      signatureId: history.signatureId ?? null,
      signatureSnapshot: history.signatureSnapshot ?? null,
      timestampHash,
      encryptedData,
      certificateSerial: history.certificateSerial ?? null,
      ipAddress: history.ipAddress ?? null,
      userAgent: history.userAgent ?? null,
      comment: history.comment ?? null,
      approvedAt: history.approvedAt ?? now,
      createdAt: now,
    };
    
    this.approvalHistoryRecords.set(id, newHistory);
    this.saveSnapshot();
    return newHistory;
  }

  async verifyApprovalIntegrity(id: string): Promise<{ valid: boolean; reason?: string }> {
    const record = this.approvalHistoryRecords.get(id);
    if (!record) {
      return { valid: false, reason: "승인 이력을 찾을 수 없습니다." };
    }
    
    try {
      // Verify timestamp hash
      const expectedHash = crypto.createHash('sha256')
        .update(record.approvedAt.toISOString() + record.petitionId + record.approverId + record.action)
        .digest('hex');
      
      if (expectedHash !== record.timestampHash) {
        return { valid: false, reason: "타임스탬프 해시가 일치하지 않습니다. 데이터 무결성 위반이 의심됩니다." };
      }
      
      // Verify encrypted data can be decrypted
      const decryptedData = this.decryptData(record.encryptedData);
      const approvalData = JSON.parse(decryptedData);
      
      // Verify core fields match
      if (approvalData.petitionId !== record.petitionId ||
          approvalData.approverId !== record.approverId ||
          approvalData.action !== record.action) {
        return { valid: false, reason: "암호화된 데이터와 저장된 데이터가 일치하지 않습니다." };
      }
      
      // Verify signature if present
      if (record.signatureId && record.signatureSnapshot) {
        const signature = this.userSignatures.get(record.signatureId);
        if (!signature) {
          return { valid: false, reason: "참조된 서명을 찾을 수 없습니다." };
        }
      }
      
      return { valid: true };
    } catch (error) {
      return { valid: false, reason: "데이터 검증 중 오류가 발생했습니다." };
    }
  }
}


