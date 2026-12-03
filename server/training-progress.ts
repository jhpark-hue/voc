import { WebSocket } from "ws";

export interface TrainingProgress {
  type: 'cpu' | 'gpu';
  status: 'started' | 'progress' | 'completed' | 'failed';
  modelType?: 'lstm' | 'kobert' | 'embedding' | 'voc_embedding';
  epoch?: number;
  totalEpochs?: number;
  progress?: number;
  loss?: number;
  accuracy?: number;
  message?: string;
  timestamp: string;
  jobId?: string;
}

export interface TrainingHistoryEntry {
  id: string;
  modelType: string;
  type: 'cpu' | 'gpu';
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  finalLoss?: number;
  finalAccuracy?: number;
  totalEpochs?: number;
  dataCount?: number;
  message?: string;
  logs: Array<{ ts: string; progress: number; message: string; loss?: number; accuracy?: number; epoch?: number }>;
}

const MAX_HISTORY = 20;

class TrainingProgressBroadcaster {
  private clients: Set<WebSocket> = new Set();
  private history: TrainingHistoryEntry[] = [];
  private activeJobs: Map<string, TrainingHistoryEntry> = new Map();

  addClient(client: WebSocket) {
    this.clients.add(client);
    console.log(`[Training Progress] Client connected. Total clients: ${this.clients.size}`);

    // 연결 즉시 최근 이력 전송
    if (this.history.length > 0 && client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ type: 'history', history: this.history.slice(0, 10) }));
    }

    client.on('close', () => {
      this.clients.delete(client);
      console.log(`[Training Progress] Client disconnected. Total clients: ${this.clients.size}`);
    });
  }

  broadcast(progress: TrainingProgress) {
    const message = JSON.stringify(progress);
    this.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
    console.log(`[Training Progress] Broadcasted to ${this.clients.size} clients:`, progress.message || progress.status);
  }

  sendProgress(
    type: 'cpu' | 'gpu',
    status: TrainingProgress['status'],
    options: Partial<TrainingProgress> = {}
  ) {
    const progress: TrainingProgress = {
      type,
      status,
      timestamp: new Date().toISOString(),
      ...options
    };
    this.broadcast(progress);
    this._recordToHistory(progress);
  }

  private _makeJobKey(p: TrainingProgress): string {
    return p.jobId || `${p.modelType || 'unknown'}_${p.type}`;
  }

  private _recordToHistory(p: TrainingProgress) {
    const key = this._makeJobKey(p);

    if (p.status === 'started') {
      const entry: TrainingHistoryEntry = {
        id: key + '_' + Date.now(),
        modelType: p.modelType || 'unknown',
        type: p.type,
        status: 'running',
        startedAt: p.timestamp,
        totalEpochs: p.totalEpochs,
        message: p.message,
        logs: [{ ts: p.timestamp, progress: 0, message: p.message || '학습 시작', epoch: p.epoch }],
      };
      this.activeJobs.set(key, entry);
      return;
    }

    const entry = this.activeJobs.get(key);
    if (!entry) return;

    if (p.status === 'progress') {
      entry.logs.push({
        ts: p.timestamp,
        progress: p.progress ?? 0,
        message: p.message || '',
        loss: p.loss,
        accuracy: p.accuracy,
        epoch: p.epoch,
      });
      if (p.loss !== undefined) entry.finalLoss = p.loss;
      if (p.accuracy !== undefined) entry.finalAccuracy = p.accuracy;
      return;
    }

    if (p.status === 'completed') {
      entry.status = 'completed';
      entry.completedAt = p.timestamp;
      entry.durationMs = new Date(p.timestamp).getTime() - new Date(entry.startedAt).getTime();
      entry.finalLoss = p.loss ?? entry.finalLoss;
      entry.finalAccuracy = p.accuracy ?? entry.finalAccuracy;
      entry.message = p.message;
      entry.logs.push({ ts: p.timestamp, progress: 100, message: p.message || '완료' });
      this._archiveJob(key, entry);
      // 완료 이력을 모든 클라이언트에 푸시
      this._broadcastHistory();
    }

    if (p.status === 'failed') {
      entry.status = 'failed';
      entry.completedAt = p.timestamp;
      entry.durationMs = new Date(p.timestamp).getTime() - new Date(entry.startedAt).getTime();
      entry.message = p.message;
      entry.logs.push({ ts: p.timestamp, progress: entry.logs.at(-1)?.progress ?? 0, message: p.message || '실패' });
      this._archiveJob(key, entry);
      this._broadcastHistory();
    }
  }

  private _archiveJob(key: string, entry: TrainingHistoryEntry) {
    this.history.unshift(entry);
    if (this.history.length > MAX_HISTORY) this.history = this.history.slice(0, MAX_HISTORY);
    this.activeJobs.delete(key);
  }

  private _broadcastHistory() {
    const msg = JSON.stringify({ type: 'history', history: this.history.slice(0, 10) });
    this.clients.forEach(c => {
      if (c.readyState === WebSocket.OPEN) c.send(msg);
    });
  }

  getHistory(): TrainingHistoryEntry[] {
    return this.history;
  }

  getActiveJobs(): TrainingHistoryEntry[] {
    return Array.from(this.activeJobs.values());
  }
}

export const trainingProgressBroadcaster = new TrainingProgressBroadcaster();
