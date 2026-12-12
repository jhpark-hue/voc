import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  role: text("role").notNull().default("department"), // "admin" | "department" | "approver"
  department: text("department"), // 부서 담당자 또는 결재 승인자인 경우 담당 부서명
  isActive: text("is_active").notNull().default("true"), // 활성화 상태
});

// 부서별 결재 라인 (3단계 승인 프로세스)
export const approvalLines = pgTable("approval_lines", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  department: text("department").notNull().unique(), // 부서명 (unique - 부서당 하나의 결재 라인)
  step1ApproverId: varchar("step1_approver_id"), // 1차 승인자 ID
  step2ApproverId: varchar("step2_approver_id"), // 2차 승인자 ID
  step3ApproverId: varchar("step3_approver_id"), // 3차 승인자 ID
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const petitions = pgTable("petitions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  petitionNumber: text("petition_number").notNull().unique(),
  name: text("name").notNull(),
  contact: text("contact").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  category: text("category").notNull(), // 민원유형: 궁금합니다, 기타, 불편했어요, 제안합니다, 칭찬합니다
  categoryMain: text("category_main"), // 민원유형대분류: 열차, 할인, 결제, 반환, 앱/홈페이지 등
  categorySub: text("category_sub"), // 민원유형중분류
  categoryDetail: text("category_detail"), // 민원유형소분류
  department: text("department").notNull(),
  collaborativeDepartments: jsonb("collaborative_departments").$type<string[]>(),
  receptionType: text("reception_type").notNull().default("웹"), // 접수형태: "웹" | "콜센터"
  status: text("status").notNull().default("접수"),
  dueDate: timestamp("due_date"), // 처리기한
  deadlineExtensionStatus: text("deadline_extension_status"), // "requested" | "approved" | "rejected" | null
  rejectionRequestStatus: text("rejection_request_status"), // "requested" | "approved" | "rejected" | null
  rejectionRequestReason: text("rejection_request_reason"),
  approvalStatus: text("approval_status").default("pending"), // "pending" | "step1" | "step2" | "step3" | "completed" | "rejected"
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 민원 분류 코드 관리 테이블
export const petitionCategories = pgTable("petition_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  level: text("level").notNull(), // "type" | "main" | "sub" | "detail"
  code: text("code").notNull(), // 분류 코드
  name: text("name").notNull(), // 분류명
  parentCode: text("parent_code"), // 상위 분류 코드 (대분류는 민원유형, 중분류는 대분류, 소분류는 중분류 참조)
  department: text("department"), // 부서별 분류인 경우 해당 부서명 (null이면 공통)
  description: text("description"), // 설명
  keywords: jsonb("keywords").$type<string[]>(), // 분류 관련 키워드 (패턴 매칭용)
  isActive: text("is_active").notNull().default("true"),
  sortOrder: text("sort_order").notNull().default("0"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const responses = pgTable("responses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  petitionId: varchar("petition_id").notNull().references(() => petitions.id),
  content: text("content").notNull(),
  tone: text("tone").notNull().default("formal"),
  length: text("length").notNull().default("medium"),
  aiAnalysis: jsonb("ai_analysis").$type<{
    sentiment: string;
    urgency: string;
    processingTime: string;
    confidence: number;
  }>(),
  explanationData: jsonb("explanation_data").$type<{
    similarCases: Array<{
      petitionNumber: string;
      title: string;
      department: string;
      similarity: number;
      excerpt: string;
    }>;
    departmentReasoning: {
      primary: string;
      reasons: string[];
      confidence: number;
      collaborative?: string[];
    };
    confidenceFactors: {
      vectorSimilarity: number;
      patternMatch: number;
      historicalAccuracy: number;
      keywordRelevance: number;
    };
    keywords: string[];
    referencedRegulations?: string[];
    referencedDocuments?: Array<{ id: string; fileName: string; startPage: number; endPage: number; similarity: number; excerpt: string }>;
  }>(),
  collaborativeResponses: jsonb("collaborative_responses").$type<Array<{
    department: string;
    content: string;
  }>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 답변 템플릿 데이터베이스 - 유사도 기반 답변 생성용
export const responseTemplates = pgTable("response_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  inquiryContent: text("inquiry_content").notNull(), // 문의 내용
  department: text("department").notNull(), // 담당 부서
  responseContent: text("response_content").notNull(), // 답변 내용
  category: text("category").notNull(), // 카테고리 (내진성능, 건설안전, 시설성능, 기획조정)
  keywords: jsonb("keywords").$type<string[]>(), // 키워드 배열
  embedding: jsonb("embedding").$type<number[]>(), // 벡터 임베딩 (384차원)
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// RAG 데이터 - PDF 문서 기반 참조 데이터
export const ragData = pgTable("rag_data", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fileName: text("file_name").notNull(), // 원본 파일명
  department: text("department").notNull(), // 부서
  category: text("category").notNull(), // 카테고리
  description: text("description"), // 파일 설명
  fileType: text("file_type").notNull().default("pdf"), // 파일 유형 (pdf)
  fileSize: text("file_size").notNull(), // 파일 크기 (bytes)
  chunkCount: text("chunk_count").notNull().default("0"), // 생성된 청크 수
  uploadedBy: text("uploaded_by"), // 업로드한 사용자
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 답변 학습 데이터 - AI 답변 품질 개선용
export const responseFeedback = pgTable("response_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  responseId: varchar("response_id").notNull().references(() => responses.id),
  petitionId: varchar("petition_id").notNull().references(() => petitions.id),
  petitionContent: text("petition_content").notNull(), // 민원 내용
  department: text("department").notNull(), // 부서
  category: text("category").notNull(), // 카테고리
  aiGeneratedResponse: text("ai_generated_response").notNull(), // AI가 생성한 원본 답변
  humanEditedResponse: text("human_edited_response"), // 사람이 수정한 답변
  feedbackType: text("feedback_type").notNull(), // "positive", "negative", "edited"
  rating: text("rating"), // "1" ~ "5" 별점
  comments: text("comments"), // 피드백 코멘트
  satisfactionScore: text("satisfaction_score"), // "1" ~ "5" 만족도 점수
  satisfactionComments: text("satisfaction_comments"), // 만족도 코멘트
  usedForTraining: text("used_for_training").default("pending"), // "pending", "approved", "rejected"
  isOutlier: text("is_outlier").default("false"), // "true", "false" 이상치 여부
  outlierReason: text("outlier_reason"), // 이상치 사유
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// AI 언어 모델 설정
export const languageModels = pgTable("language_models", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // 모델명 (e.g., "multilingual-e5-small", "distilgpt2")
  type: text("type").notNull(), // 타입 (e.g., "embedding", "generation", "classification")
  modelPath: text("model_path").notNull(), // 모델 경로
  isActive: text("is_active").notNull().default("true"), // 활성 여부
  priority: text("priority").notNull().default("primary"), // 우선순위 (primary, secondary, fallback)
  order: text("order").default("0"), // 동일 우선순위 내 순서
  config: jsonb("config").$type<Record<string, any>>(), // 모델 설정
  description: text("description"), // 설명
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 학습 데이터셋 - 파일 업로드 기반 모델 학습용
export const trainingDatasets = pgTable("training_datasets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // 데이터셋 이름
  description: text("description"), // 설명
  fileType: text("file_type").notNull(), // 파일 타입 (csv, json)
  filePath: text("file_path").notNull(), // 저장된 파일 경로
  recordCount: text("record_count").notNull().default("0"), // 레코드 수
  status: text("status").notNull().default("uploaded"), // 상태 (uploaded, processing, completed, failed)
  trainingResult: jsonb("training_result").$type<{
    totalRecords: number;
    successRecords: number;
    failedRecords: number;
    processingTimeMs: number;
    errorMessages?: string[];
  }>(), // 학습 결과
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 정답지 - 부서 분류 정확도 평가용
export const answerKeys = pgTable("answer_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // 정답지 이름
  description: text("description"), // 설명
  fileType: text("file_type").notNull(), // 파일 타입 (csv, json)
  filePath: text("file_path").notNull(), // 저장된 파일 경로
  recordCount: text("record_count").notNull().default("0"), // 레코드 수
  evaluationResult: jsonb("evaluation_result").$type<{
    overallAccuracy: number;
    totalPetitions: number;
    totalCorrect: number;
    departmentResults: Array<{
      department: string;
      total: number;
      correct: number;
      accuracy: number;
    }>;
    processingTimeMs: number;
  }>(), // 평가 결과
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 정확도 히스토리 - 정확도 측정 기록
export const accuracyHistory = pgTable("accuracy_history", {
  evaluationContext: jsonb("evaluation_context").$type<Record<string, unknown>>(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  measurementType: text("measurement_type").notNull(), // "initial" 또는 "after_training"
  overallAccuracy: text("overall_accuracy").notNull(), // 전체 정확도
  totalPetitions: text("total_petitions").notNull(), // 총 민원 수
  totalCorrect: text("total_correct").notNull(), // 정확 건수
  departmentResults: jsonb("department_results").$type<Array<{
    department: string;
    total: number;
    correct: number;
    accuracy: number;
  }>>(), // 부서별 결과
  processingTimeMs: text("processing_time_ms"), // 처리 시간
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 부서 변경 이력 - 부서명 변경 추적 및 감사
export const departmentChangeHistory = pgTable("department_change_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  oldDepartment: text("old_department").notNull(), // 변경 전 부서명
  newDepartment: text("new_department").notNull(), // 변경 후 부서명
  changedBy: varchar("changed_by").notNull(), // 변경한 관리자 ID
  changeReason: text("change_reason"), // 변경 사유
  effectiveDate: timestamp("effective_date"), // 변경 적용 예정일 (null이면 즉시 적용)
  status: text("status").notNull().default("completed"), // "pending" | "completed" | "cancelled"
  affectedData: jsonb("affected_data").$type<{
    petitions: number; // 영향받은 민원 수
    users: number; // 영향받은 사용자 수
    approvalLines: number; // 영향받은 결재라인 수
    responseTemplates: number; // 영향받은 답변 템플릿 수
    ragData: number; // 영향받은 RAG 데이터 수
    responseFeedback: number; // 영향받은 답변 피드백 수
  }>(), // 영향받은 데이터 통계
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 외부 시스템 연계 설정
export const integrationSettings = pgTable("integration_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // 연계 설정 이름
  type: text("type").notNull(), // "api" 또는 "database"
  isActive: text("is_active").notNull().default("true"), // 활성 여부
  description: text("description"), // 설명
  apiConfig: jsonb("api_config").$type<{
    url: string;
    method: string; // "GET", "POST", "PUT", "DELETE"
    authType: string; // "none", "basic", "bearer", "apiKey"
    authCredentials?: {
      username?: string;
      password?: string;
      token?: string;
      apiKey?: string;
      headerName?: string;
    };
    headers?: Record<string, string>;
    requestBody?: Record<string, any>;
    responseMapping?: Record<string, string>; // 응답 데이터 필드 매핑
    schedule?: string; // 주기적 수집 스케줄 (cron 형식)
  }>(), // API 연계 설정
  dbConfig: jsonb("db_config").$type<{
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
    dbType: string; // "postgresql", "mysql", "mongodb", "oracle", "tibero"
    query: string; // 데이터 조회 쿼리
    fieldMapping?: Record<string, string>; // DB 필드 매핑
    schedule?: string; // 주기적 수집 스케줄 (cron 형식)
  }>(), // DB 연계 설정
  lastSyncAt: timestamp("last_sync_at"), // 마지막 동기화 시각
  lastSyncStatus: text("last_sync_status"), // "success", "failed", "pending"
  lastSyncResult: jsonb("last_sync_result").$type<{
    totalRecords: number;
    successRecords: number;
    failedRecords: number;
    errorMessages?: string[];
  }>(), // 마지막 동기화 결과
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  role: true,
  department: true,
  isActive: true,
}).extend({
  role: z.enum(["admin", "department", "approver"]).default("department"),
  department: z.string().optional(), // 부서 담당자 또는 결재 승인자인 경우 필수
  isActive: z.enum(["true", "false"]).default("true"),
});

export const insertPetitionSchema = createInsertSchema(petitions).omit({
  id: true,
  petitionNumber: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  title: z.string().optional(), // Make title optional for AI generation
  department: z.string().optional(), // Make department optional for AI classification
  collaborativeDepartments: z.array(z.string()).optional(), // Optional collaborative departments
  receptionType: z.enum(["웹", "콜센터"]).default("웹"), // 접수형태
  categoryMain: z.string().optional(), // 대분류 (AI 분류 또는 수동 지정)
  categorySub: z.string().optional(), // 중분류
  categoryDetail: z.string().optional(), // 소분류
});

export const insertPetitionCategorySchema = createInsertSchema(petitionCategories).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  level: z.enum(["type", "main", "sub", "detail"]),
  keywords: z.array(z.string()).optional(),
});

export const insertResponseSchema = createInsertSchema(responses).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertResponseTemplateSchema = createInsertSchema(responseTemplates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  embedding: true, // 임베딩은 자동 생성됨
});

export const insertResponseFeedbackSchema = createInsertSchema(responseFeedback).omit({
  id: true,
  createdAt: true,
});

export const insertLanguageModelSchema = createInsertSchema(languageModels).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTrainingDatasetSchema = createInsertSchema(trainingDatasets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAnswerKeySchema = createInsertSchema(answerKeys).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAccuracyHistorySchema = createInsertSchema(accuracyHistory).omit({
  id: true,
  createdAt: true,
});

export const insertDepartmentChangeHistorySchema = createInsertSchema(departmentChangeHistory).omit({
  id: true,
  createdAt: true,
});

export const insertIntegrationSettingSchema = createInsertSchema(integrationSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastSyncAt: true,
  lastSyncStatus: true,
  lastSyncResult: true,
});

export const insertApprovalLineSchema = createInsertSchema(approvalLines).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

export type InsertApprovalLine = z.infer<typeof insertApprovalLineSchema>;
export type ApprovalLine = typeof approvalLines.$inferSelect;

export type InsertPetition = z.infer<typeof insertPetitionSchema>;
export type Petition = typeof petitions.$inferSelect;

export type InsertPetitionCategory = z.infer<typeof insertPetitionCategorySchema>;
export type PetitionCategory = typeof petitionCategories.$inferSelect;

export type InsertResponse = z.infer<typeof insertResponseSchema>;
export type Response = typeof responses.$inferSelect;

export type InsertResponseTemplate = z.infer<typeof insertResponseTemplateSchema>;
export type ResponseTemplate = typeof responseTemplates.$inferSelect;

export type InsertResponseFeedback = z.infer<typeof insertResponseFeedbackSchema>;
export type ResponseFeedback = typeof responseFeedback.$inferSelect;

export type InsertLanguageModel = z.infer<typeof insertLanguageModelSchema>;
export type LanguageModel = typeof languageModels.$inferSelect;

export type InsertTrainingDataset = z.infer<typeof insertTrainingDatasetSchema>;
export type TrainingDataset = typeof trainingDatasets.$inferSelect;

export type InsertAnswerKey = z.infer<typeof insertAnswerKeySchema>;
export type AnswerKey = typeof answerKeys.$inferSelect;

export type InsertAccuracyHistory = z.infer<typeof insertAccuracyHistorySchema>;
export type AccuracyHistory = typeof accuracyHistory.$inferSelect;

export type InsertIntegrationSetting = z.infer<typeof insertIntegrationSettingSchema>;
export type IntegrationSetting = typeof integrationSettings.$inferSelect;

// Statistics types
export interface ProcessingTimeBucket {
  range: string;
  count: number;
  cumulative: number;
}

export interface PetitionStats {
  totalPetitions: number;
  pendingPetitions: number;
  completedPetitions: number;
  processingPetitions: number;
  rejectedPetitions: number;
  todayPetitions: number;
  avgResponseTime: number;
  departmentStats: DepartmentStat[];
  categoryStats: CategoryStat[];
  monthlyTrends: MonthlyTrend[];
  urgencyDistribution: UrgencyDistribution;
  responseRates: ResponseRate[];
  processingTimeDist: ProcessingTimeBucket[];
}

export interface DepartmentStat {
  department: string;
  total: number;
  pending: number;
  processing: number;
  completed: number;
  avgResponseTime: number;
}

export interface CategoryStat {
  category: string;
  count: number;
  percentage: number;
}

export interface MonthlyTrend {
  month: string;
  petitions: number;
  responses: number;
}

export interface UrgencyDistribution {
  urgent: number;
  high: number;
  medium: number;
  low: number;
}

export interface ResponseRate {
  period: string;
  rate: number;
  target: number;
}

// Word Cloud types for text mining visualization
export const wordCloudItemSchema = z.object({
  term: z.string(),
  score: z.number().min(0).max(1),
  frequency: z.number().int().positive(),
  category: z.string().optional(),
  color: z.string().optional(),
});

export type WordCloudItem = z.infer<typeof wordCloudItemSchema>;

export const wordCloudResponseSchema = z.object({
  terms: z.array(wordCloudItemSchema),
  totalDocuments: z.number().int(),
  processingTime: z.number(),
});

export type WordCloudResponse = z.infer<typeof wordCloudResponseSchema>;

// 라이선스 관리 테이블
export const licenses = pgTable("licenses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationName: text("organization_name").notNull(), // 기관명
  licenseKey: text("license_key").notNull().unique(), // 암호화된 라이선스 키
  licenseType: text("license_type").notNull(), // "trial" | "enterprise" | "lite"
  issuedAt: timestamp("issued_at").defaultNow().notNull(), // 발급일
  expiresAt: timestamp("expires_at").notNull(), // 만료일
  isActive: text("is_active").notNull().default("true"), // 활성화 상태
  maxUsers: text("max_users"), // 최대 사용자 수 (선택사항)
  features: jsonb("features").$type<string[]>(), // 활성화된 기능 목록
  metadata: jsonb("metadata").$type<Record<string, any>>(), // 추가 메타데이터
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type License = typeof licenses.$inferSelect;
export const insertLicenseSchema = createInsertSchema(licenses).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertLicense = z.infer<typeof insertLicenseSchema>;

// 라이선스 타입 정의
export const LICENSE_TYPES = {
  TRIAL: "trial",
  ENTERPRISE: "enterprise",
  LITE: "lite",
} as const;

export type LicenseType = typeof LICENSE_TYPES[keyof typeof LICENSE_TYPES];

// 라이선스 정보 (암호화 전 원본 데이터)
export interface LicensePayload {
  organizationName: string;
  licenseType: LicenseType;
  issuedAt: string;
  expiresAt: string;
  maxUsers?: number;
  features?: string[];
}

// 라이선스 검증 결과
export interface LicenseValidationResult {
  valid: boolean;
  license?: LicensePayload;
  error?: string;
  daysRemaining?: number;
}

// --- AICC (AI Contact Center) 관련 테이블 ---

// AICC 설정 - 관리자가 기능 활성화/비활성화 관리
export const AICC_FEATURE_NAMES = ["realtime_chat", "stt", "tts", "offline_mode"] as const;
export const aiccFeatureNameSchema = z.enum(AICC_FEATURE_NAMES);
export const aiccEnabledSchema = z.enum(["true", "false"]);

export const aiccSettings = pgTable("aicc_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  featureName: text("feature_name").notNull().unique(), // "realtime_chat", "stt", "tts"
  isEnabled: text("is_enabled").notNull().default("false"), // 기능 활성화 여부
  config: jsonb("config").$type<Record<string, any>>(), // 기능별 설정 (모델 경로, 파라미터 등)
  description: text("description"), // 설명
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type AiccSetting = typeof aiccSettings.$inferSelect;
export const insertAiccSettingSchema = createInsertSchema(aiccSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  featureName: aiccFeatureNameSchema,
  isEnabled: aiccEnabledSchema.default("false"),
});
export type InsertAiccSetting = z.infer<typeof insertAiccSettingSchema>;
export const updateAiccSettingSchema = insertAiccSettingSchema
  .partial()
  .strict()
  .refine((updates) => Object.keys(updates).length > 0, {
    message: "At least one setting field is required",
  });
export type UpdateAiccSetting = z.infer<typeof updateAiccSettingSchema>;

// 채팅 세션 - 실시간 채팅 세션 관리
export const chatSessions = pgTable("chat_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  petitionId: varchar("petition_id").references(() => petitions.id), // 민원과 연결 (선택사항)
  userId: varchar("user_id"), // 사용자 ID (익명 채팅 시 null)
  userName: text("user_name"), // 사용자 이름
  status: text("status").notNull().default("active"), // "active", "closed", "transferred"
  assignedDepartment: text("assigned_department"), // 배정된 부서
  assignedAgent: varchar("assigned_agent").references(() => users.id), // 배정된 상담원
  startedAt: timestamp("started_at").defaultNow().notNull(),
  endedAt: timestamp("ended_at"),
  metadata: jsonb("metadata").$type<{
    initialQuery?: string;
    tags?: string[];
    satisfaction?: number;
    resolvedByAI?: boolean;
    contactInfo?: string; // 연락처 정보
    convertedPetitionId?: string; // 민원 전환 시 생성된 민원 ID
  }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type ChatSession = typeof chatSessions.$inferSelect;
export const insertChatSessionSchema = createInsertSchema(chatSessions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertChatSession = z.infer<typeof insertChatSessionSchema>;

// Public creation starts active and must not accept lifecycle timestamps, including explicit null.
// Keep the internal insert contract separate for trusted storage callers.
export const createChatSessionSchema = insertChatSessionSchema.extend({
  status: z.literal("active").default("active"),
  startedAt: z.never().optional(),
  endedAt: z.never().optional(),
});

// PATCH allows business edits only; identity, linkage and lifecycle timestamps
// are managed by session creation/close/petition-conversion operations.
export const updateChatSessionSchema = insertChatSessionSchema.pick({
  userName: true,
  status: true,
  assignedDepartment: true,
  assignedAgent: true,
  metadata: true,
}).extend({
  metadata: z.object({
    initialQuery: z.string().optional(),
    tags: z.array(z.string()).optional(),
    satisfaction: z.number().optional(),
    resolvedByAI: z.boolean().optional(),
    contactInfo: z.string().optional(),
    convertedPetitionId: z.string().optional(),
  }).strict().nullable(),
}).partial().strict();

// 채팅 메시지 - 채팅 대화 내역
export const chatMessages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sessionId: varchar("session_id").notNull().references(() => chatSessions.id),
  senderType: text("sender_type").notNull(), // "user", "agent", "ai"
  senderId: varchar("sender_id"), // 발신자 ID
  senderName: text("sender_name"), // 발신자 이름
  messageType: text("message_type").notNull().default("text"), // "text", "voice", "file"
  content: text("content").notNull(), // 메시지 내용 (텍스트 또는 파일 경로)
  voiceData: jsonb("voice_data").$type<{
    audioPath?: string; // 음성 파일 경로
    duration?: number; // 재생 시간 (초)
    transcription?: string; // STT 변환 텍스트
    language?: string; // 언어 코드
  }>(),
  aiMetadata: jsonb("ai_metadata").$type<{
    confidence?: number;
    intent?: string;
    entities?: string[];
    suggestedResponse?: string;
  }>(),
  isRead: text("is_read").notNull().default("false"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type ChatMessage = typeof chatMessages.$inferSelect;
export const insertChatMessageSchema = createInsertSchema(chatMessages).omit({
  id: true,
  createdAt: true,
});
export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;

// AICC 통계 - 채팅 성능 모니터링
export const aiccStatistics = pgTable("aicc_statistics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  date: text("date").notNull(), // YYYY-MM-DD
  totalSessions: text("total_sessions").notNull().default("0"),
  activeSessions: text("active_sessions").notNull().default("0"),
  avgResponseTime: text("avg_response_time").notNull().default("0"), // 평균 응답 시간 (초)
  avgSessionDuration: text("avg_session_duration").notNull().default("0"), // 평균 세션 시간 (초)
  aiResolvedRate: text("ai_resolved_rate").notNull().default("0"), // AI 자동 해결 비율 (%)
  satisfactionScore: text("satisfaction_score").notNull().default("0"), // 만족도 평균
  sttUsageCount: text("stt_usage_count").notNull().default("0"), // STT 사용 횟수
  ttsUsageCount: text("tts_usage_count").notNull().default("0"), // TTS 사용 횟수
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type AiccStatistic = typeof aiccStatistics.$inferSelect;
export const insertAiccStatisticSchema = createInsertSchema(aiccStatistics).omit({
  id: true,
  createdAt: true,
});
export type InsertAiccStatistic = z.infer<typeof insertAiccStatisticSchema>;

// --- 콜센터 연동 관련 테이블 ---

// 콜센터 연동 설정 - 외부 콜센터 시스템 통합 관리
export const callCenterIntegrations = pgTable("call_center_integrations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  providerName: text("provider_name").notNull(), // 콜센터 시스템 이름 (예: "Avaya", "Genesys", "Custom")
  apiEndpoint: text("api_endpoint").notNull(), // API 엔드포인트 URL
  apiKey: text("api_key").notNull(), // API 인증 키 (암호화 저장 권장)
  apiSecret: text("api_secret"), // API 시크릿 (선택사항)
  isActive: text("is_active").notNull().default("true"), // 활성화 여부
  syncInterval: text("sync_interval").notNull().default("5"), // 동기화 간격 (분 단위)
  syncEnabled: text("sync_enabled").notNull().default("false"), // 자동 동기화 활성화
  config: jsonb("config").$type<{
    authType?: string; // 인증 방식 (e.g., "bearer", "api-key", "oauth")
    headers?: Record<string, string>; // 추가 HTTP 헤더
    timeout?: number; // 타임아웃 (초)
    retryAttempts?: number; // 재시도 횟수
    customFields?: Record<string, string>; // 커스텀 필드 매핑
  }>(),
  lastSyncAt: timestamp("last_sync_at"), // 마지막 동기화 시간
  lastSyncStatus: text("last_sync_status"), // 마지막 동기화 상태 ("success", "failed", "partial")
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type CallCenterIntegration = typeof callCenterIntegrations.$inferSelect;
export const insertCallCenterIntegrationSchema = createInsertSchema(callCenterIntegrations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertCallCenterIntegration = z.infer<typeof insertCallCenterIntegrationSchema>;

// 콜센터 통화 기록 - 콜센터에서 동기화된 통화 기록
export const callRecords = pgTable("call_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  integrationId: varchar("integration_id").notNull().references(() => callCenterIntegrations.id), // 연동 설정 ID
  externalCallId: text("external_call_id").notNull(), // 콜센터 시스템의 통화 ID
  customerName: text("customer_name").notNull(), // 고객 이름
  customerPhone: text("customer_phone").notNull(), // 고객 전화번호
  agentName: text("agent_name"), // 상담원 이름
  agentId: text("agent_id"), // 상담원 ID
  callStartTime: timestamp("call_start_time").notNull(), // 통화 시작 시간
  callEndTime: timestamp("call_end_time"), // 통화 종료 시간
  duration: text("duration").default("0"), // 통화 시간 (초)
  callType: text("call_type").notNull().default("inbound"), // 통화 유형 ("inbound", "outbound")
  recordingUrl: text("recording_url"), // 녹음 파일 URL
  transcript: text("transcript"), // 통화 내용 텍스트 (STT 변환)
  summary: text("summary"), // 통화 요약 (AI 생성)
  category: text("category"), // 통화 분류 (예: "문의", "불만", "제안")
  sentiment: text("sentiment"), // 감정 분석 결과 ("positive", "neutral", "negative")
  convertedToPetition: text("converted_to_petition").notNull().default("false"), // 민원 전환 여부
  petitionId: varchar("petition_id").references(() => petitions.id), // 전환된 민원 ID
  metadata: jsonb("metadata").$type<{
    queueTime?: number; // 대기 시간 (초)
    transferCount?: number; // 전환 횟수
    callbackRequested?: boolean; // 콜백 요청 여부
    tags?: string[]; // 태그
    customFields?: Record<string, any>; // 커스텀 데이터
  }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type CallRecord = typeof callRecords.$inferSelect;
export const insertCallRecordSchema = createInsertSchema(callRecords).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertCallRecord = z.infer<typeof insertCallRecordSchema>;

export type RagData = typeof ragData.$inferSelect;
export const insertRagDataSchema = createInsertSchema(ragData).omit({
  id: true,
  createdAt: true,
});
export type InsertRagData = z.infer<typeof insertRagDataSchema>;

export type DepartmentChangeHistory = typeof departmentChangeHistory.$inferSelect;
export type InsertDepartmentChangeHistory = z.infer<typeof insertDepartmentChangeHistorySchema>;

// 처리기한 연장 요청 테이블
export const deadlineExtensions = pgTable("deadline_extensions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  petitionId: varchar("petition_id").notNull().references(() => petitions.id),
  department: text("department").notNull(), // 요청 부서
  requestedBy: varchar("requested_by").notNull(), // 요청자 ID
  originalDeadline: timestamp("original_deadline").notNull(), // 기존 처리기한
  requestedDeadline: timestamp("requested_deadline").notNull(), // 요청 처리기한
  approvedDeadline: timestamp("approved_deadline"), // 승인된 처리기한
  reason: text("reason").notNull(), // 연장 사유
  status: text("status").notNull().default("pending"), // "pending" | "approved" | "rejected"
  approvedBy: varchar("approved_by"), // 승인자 ID (관리자)
  approvalComment: text("approval_comment"), // 승인/반려 코멘트
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type DeadlineExtension = typeof deadlineExtensions.$inferSelect;
export const insertDeadlineExtensionSchema = createInsertSchema(deadlineExtensions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertDeadlineExtension = z.infer<typeof insertDeadlineExtensionSchema>;

// 사용자 전자서명 테이블
export const userSignatures = pgTable("user_signatures", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  signatureType: text("signature_type").notNull().default("drawn"), // "drawn" | "uploaded"
  signatureData: text("signature_data").notNull(), // Base64 인코딩된 서명 이미지 또는 SVG
  encryptedHash: text("encrypted_hash").notNull(), // 서명 데이터의 암호화된 해시
  certificateId: varchar("certificate_id"), // 인증서 ID (선택)
  isActive: text("is_active").notNull().default("true"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type UserSignature = typeof userSignatures.$inferSelect;
export const insertUserSignatureSchema = createInsertSchema(userSignatures).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUserSignature = z.infer<typeof insertUserSignatureSchema>;

// 결재 승인 이력 테이블 (서명, 타임스탬프, 암호화 포함)
export const approvalHistory = pgTable("approval_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  petitionId: varchar("petition_id").notNull().references(() => petitions.id),
  department: text("department").notNull(),
  approvalStep: text("approval_step").notNull(), // "step1" | "step2" | "step3"
  approverId: varchar("approver_id").notNull().references(() => users.id),
  approverName: text("approver_name").notNull(),
  action: text("action").notNull(), // "approved" | "rejected" | "pending"
  signatureId: varchar("signature_id").references(() => userSignatures.id),
  signatureSnapshot: text("signature_snapshot"), // 승인 시점의 서명 스냅샷 (Base64)
  timestampHash: text("timestamp_hash").notNull(), // 타임스탬프 + 데이터 해시
  encryptedData: text("encrypted_data").notNull(), // 암호화된 승인 데이터 (JSON)
  certificateSerial: text("certificate_serial"), // 인증서 시리얼 번호
  ipAddress: text("ip_address"), // 승인 시 IP 주소
  userAgent: text("user_agent"), // 브라우저 정보
  comment: text("comment"), // 승인/반려 코멘트
  approvedAt: timestamp("approved_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type ApprovalHistory = typeof approvalHistory.$inferSelect;
export const insertApprovalHistorySchema = createInsertSchema(approvalHistory).omit({
  id: true,
  createdAt: true,
});
export type InsertApprovalHistory = z.infer<typeof insertApprovalHistorySchema>;
