/**
 * 백그라운드 임포트 잡 시스템
 *
 * - 잡은 클라이언트 연결이 끊겨도 서버에서 계속 처리됨
 * - SSE로 여러 클라이언트가 동일 잡을 구독 가능
 * - 완료 10분 후 자동 정리
 */

import type { Response } from "express";
import { randomUUID } from "crypto";

export type JobStatus = "pending" | "running" | "completed" | "failed";

export interface JobProgress {
  stage: string;
  current: number;
  total: number;
  percentage: number;
  speed?: string;
  eta?: string;
  ragAdded?: number;
  [key: string]: unknown;
}

export interface ImportJob {
  id: string;
  type: string;
  status: JobStatus;
  createdAt: Date;
  updatedAt: Date;
  progress: JobProgress;
  result?: Record<string, unknown>;
  error?: string;
  subscribers: Set<Response>;
}

const jobs = new Map<string, ImportJob>();

const AUTO_CLEANUP_MS = 10 * 60 * 1000; // 10분 후 자동 정리

function scheduleCleanup(jobId: string): void {
  setTimeout(() => {
    const job = jobs.get(jobId);
    if (job && (job.status === "completed" || job.status === "failed")) {
      // SSE 연결 종료
      for (const res of job.subscribers) {
        try { res.end(); } catch (_) { /* ignore */ }
      }
      jobs.delete(jobId);
    }
  }, AUTO_CLEANUP_MS);
}

/**
 * 새 잡 생성
 */
export function createImportJob(type: string): ImportJob {
  const id = randomUUID();
  const job: ImportJob = {
    id,
    type,
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
    progress: { stage: "대기 중...", current: 0, total: 0, percentage: 0 },
    subscribers: new Set(),
  };
  jobs.set(id, job);
  return job;
}

/**
 * 잡 진행 상태 업데이트 + 모든 구독자에게 브로드캐스트
 */
export function updateJobProgress(jobId: string, progress: Partial<JobProgress>): void {
  const job = jobs.get(jobId);
  if (!job) return;

  job.progress = { ...job.progress, ...progress };
  job.updatedAt = new Date();
  if (job.status === "pending") job.status = "running";

  broadcastToJob(jobId, {
    type: "progress",
    jobId,
    status: job.status,
    ...job.progress,
  });
}

/**
 * 잡 완료 처리
 */
export function completeJob(jobId: string, result: Record<string, unknown>): void {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = "completed";
  job.result = result;
  job.progress.percentage = 100;
  job.updatedAt = new Date();

  broadcastToJob(jobId, {
    type: "complete",
    jobId,
    status: "completed",
    ...job.progress,
    result,
  });

  scheduleCleanup(jobId);
}

/**
 * 잡 실패 처리
 */
export function failJob(jobId: string, error: string): void {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = "failed";
  job.error = error;
  job.updatedAt = new Date();

  broadcastToJob(jobId, {
    type: "error",
    jobId,
    status: "failed",
    message: error,
    ...job.progress,
  });

  scheduleCleanup(jobId);
}

/**
 * SSE 구독 추가
 * 구독 즉시 현재 상태를 전송
 */
export function subscribeToJob(jobId: string, res: Response): boolean {
  const job = jobs.get(jobId);
  if (!job) {
    return false;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  job.subscribers.add(res);

  // 연결 시 현재 상태 즉시 전송
  const snapshot = {
    type: job.status === "completed" ? "complete"
        : job.status === "failed" ? "error"
        : "progress",
    jobId,
    status: job.status,
    ...job.progress,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { message: job.error } : {}),
  };
  sendSse(res, snapshot);

  // 클라이언트 연결 해제 시 구독 제거
  res.on("close", () => {
    const j = jobs.get(jobId);
    if (j) j.subscribers.delete(res);
  });

  return true;
}

/**
 * 잡 상태 조회
 */
export function getJob(jobId: string): ImportJob | undefined {
  return jobs.get(jobId);
}

/**
 * 활성 잡 목록 (running/pending)
 */
export function getActiveJobs(): Array<Omit<ImportJob, "subscribers">> {
  return Array.from(jobs.values())
    .filter(j => j.status === "running" || j.status === "pending")
    .map(({ subscribers: _, ...rest }) => rest);
}

// ── Internal ─────────────────────────────────────────────────────────────────

function sendSse(res: Response, data: object): void {
  try {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch (_) {
    /* 연결 이미 종료 */
  }
}

function broadcastToJob(jobId: string, data: object): void {
  const job = jobs.get(jobId);
  if (!job) return;
  const dead: Response[] = [];
  for (const res of job.subscribers) {
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch (_) {
      dead.push(res);
    }
  }
  dead.forEach(r => job.subscribers.delete(r));
}
