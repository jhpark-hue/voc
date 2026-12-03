/**
 * AI-RAR AICC (AI Contact Center) Routes
 * AICC 설정, 채팅 세션, 통계 관련 API
 */

import { Router } from 'express';
import type { AiccStorage } from './storage';
import { requireAuth, requireRole } from './middleware';
import type { AiccSetting, ChatSession, ChatMessage, AiccStatistic, User } from '@shared/schema';
import { randomBytes } from 'crypto';
import multer from 'multer';
import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import { writeFile, unlink, access } from 'fs/promises';
import path from 'path';
import { ensureRequiredAiccSettings } from './aicc-settings';
import { insertAiccSettingSchema, updateAiccSettingSchema, createChatSessionSchema, updateChatSessionSchema, insertChatMessageSchema, insertAiccStatisticSchema } from '@shared/schema';
import { z } from 'zod';

type AiccWebSocketServer = {
  broadcastToSession(sessionId: string, message: unknown): void;
  getActiveSessionCount(): number;
};

type GetWebSocketServer = () => AiccWebSocketServer | null;

const execAsync = promisify(exec);

// Multer 설정 (메모리 저장)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB 제한
  },
  fileFilter: (req, file, cb) => {
    // 오디오 파일만 허용
    if (file.mimetype.startsWith('audio/') || file.mimetype === 'application/octet-stream') {
      cb(null, true);
    } else {
      cb(new Error('Only audio files are allowed'));
    }
  },
});

// WebSocket 연결 토큰 저장소 (실제 환경에서는 Redis 등 사용 권장)
const wsTokens = new Map<string, { userId: string; expiresAt: number }>();

// WebSocket 토큰 검증 함수 (export하여 WebSocket 서버에서 사용)
// 토큰은 단일 사용이며, 검증 성공 시 즉시 삭제됨
export function validateWebSocketToken(token: string): { userId: string } | null {
  const tokenData = wsTokens.get(token);

  if (!tokenData) {
    return null;
  }

  if (Date.now() > tokenData.expiresAt) {
    wsTokens.delete(token);
    return null;
  }

  wsTokens.delete(token);
  return { userId: tokenData.userId };
}

// ffmpeg를 사용한 오디오 변환 헬퍼 함수
async function convertAudioToWav(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-i', inputPath,
      '-ar', '16000',  // 16kHz 샘플레이트
      '-ac', '1',       // 모노 채널
      '-f', 'wav',      // WAV 형식
      outputPath
    ]);

    let stderr = '';
    ffmpeg.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    ffmpeg.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg conversion failed: ${stderr}`));
      }
    });

    ffmpeg.on('error', (err) => {
      reject(new Error(`ffmpeg spawn failed: ${err.message}`));
    });
  });
}

export function createAiccRouter(
  storage: AiccStorage,
  getWebSocketServer: GetWebSocketServer = () => null,
): Router {
  const router = Router();
  const convertingSessions = new Set<string>();

  async function isEligibleAssignedAgent(assignedAgent: string | null | undefined): Promise<boolean> {
    if (typeof assignedAgent !== 'string') return true;
    const agent = await storage.getUser(assignedAgent);
    // The counseling UI is admin-only; inactive accounts cannot connect to
    // chat. Validate the target, independently of the requesting user's role.
    return !!agent && agent.role === 'admin' && agent.isActive === 'true';
  }

// --- 공개 엔드포인트 (인증 불필요) ---

// WebSocket 연결 토큰 발급 (공개 - 익명 사용자도 사용 가능)
router.post('/ws-token', async (req, res) => {
  try {
    // 인증된 사용자의 경우 userId 사용, 아니면 익명 ID 생성
    const user = req.user as User | undefined;
    const userId = user?.id || `anonymous-${randomBytes(8).toString('hex')}`;
    
    // 임시 토큰 생성 (60초 유효)
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + 60000; // 1분 후 만료
    
    wsTokens.set(token, {
      userId,
      expiresAt,
    });
    
    // 만료된 토큰 정리 (간단한 구현)
    const cleanup = setTimeout(() => {
      wsTokens.delete(token);
    }, 60000);
    cleanup.unref?.();
    
    res.json({
      token,
      expiresAt,
      wsUrl: `/ws/chat?token=${token}`,
    });
  } catch (error) {
    console.error('Failed to generate WebSocket token:', error);
    res.status(500).json({ error: 'Failed to generate WebSocket token' });
  }
});

// 채팅 세션 생성 (공개 - 고객도 세션 생성 가능)
router.post('/sessions', async (req, res) => {
  try {
    const validatedData = createChatSessionSchema.parse(req.body);
    const user = req.isAuthenticated?.() ? req.user as User | undefined : undefined;
    const userId = user?.id ?? null;
    // Never trust a customer-supplied identity, even on this public endpoint.
    if (validatedData.userId != null && validatedData.userId !== userId) {
      return res.status(403).json({ error: 'Cannot create a session for another user' });
    }
    // Petitions have no account ownership field to authorize an existing link.
    // Linking remains a server-controlled petition-conversion operation.
    if (validatedData.petitionId != null) {
      return res.status(403).json({ error: 'Cannot link an existing petition during session creation' });
    }
    if (!await isEligibleAssignedAgent(validatedData.assignedAgent)) {
      return res.status(400).json({ error: 'Assigned agent must be an active admin user' });
    }
    const session = await storage.createChatSession({ ...validatedData, userId, petitionId: null });
    res.status(201).json(session);
  } catch (error: any) {
    console.error('Failed to create chat session:', error);
    res.status(400).json({ error: error.message || 'Failed to create chat session' });
  }
});

// 공개 고객 상담 화면에 필요한 기능 활성화 상태만 조회
router.get('/public-settings', async (_req, res) => {
  try {
    const publicFeatureNames = new Set(['stt', 'tts', 'offline_mode']);
    const settings = await storage.getAllAiccSettings();
    const publicSettings = settings.filter((setting) => publicFeatureNames.has(setting.featureName));
    const seenFeatureNames = new Set<string>();

    for (const setting of publicSettings) {
      if (
        (setting.isEnabled !== 'true' && setting.isEnabled !== 'false') ||
        seenFeatureNames.has(setting.featureName)
      ) {
        throw new Error(`Invalid public AICC setting: ${setting.featureName}`);
      }
      seenFeatureNames.add(setting.featureName);
    }

    res.json(publicSettings.map(({ featureName, isEnabled }) => ({ featureName, isEnabled })));
  } catch (error) {
    console.error('Failed to get public AICC settings:', error);
    res.status(503).json({
      error: 'AICC settings unavailable',
      message: '상담 서비스 설정을 불러올 수 없습니다.',
    });
  }
});

// STT 처리 (공개 - 음성 → 텍스트)
router.post('/stt', upload.single('audio'), async (req, res) => {
  const tempInputPath = path.join('/tmp', `stt_input_${Date.now()}.webm`);
  const tempWavPath = path.join('/tmp', `stt_${Date.now()}.wav`);
  let inputFileCreated = false;
  let wavFileCreated = false;
  
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio file provided' });
    }
    
    await writeFile(tempInputPath, req.file.buffer);
    inputFileCreated = true;
    
    try {
      await convertAudioToWav(tempInputPath, tempWavPath);
      wavFileCreated = true;
    } catch (convError: any) {
      if (convError.message.includes('spawn')) {
        return res.status(503).json({ 
          error: 'Audio conversion service not available',
          details: 'ffmpeg is not installed' 
        });
      }
      throw convError;
    }
    
    const pythonScript = path.join(process.cwd(), 'server', 'python', 'stt_vosk.py');
    const { stdout, stderr } = await execAsync(
      `python3 "${pythonScript}" "${tempWavPath}"`,
      { timeout: 30000 }
    );
    
    if (stderr && !stderr.includes('WARNING')) {
      console.error('STT stderr:', stderr);
    }
    
    const result = JSON.parse(stdout.trim());
    
    res.json({
      text: result.text || '',
      confidence: result.confidence || 0,
    });
  } catch (error: any) {
    console.error('Failed to process STT:', error);
    
    res.status(500).json({ 
      error: 'Failed to process speech-to-text',
      details: error.message 
    });
  } finally {
    if (inputFileCreated) {
      try {
        await unlink(tempInputPath);
      } catch (e) {
        console.error('Failed to delete temp input file:', e);
      }
    }
    if (wavFileCreated) {
      try {
        await unlink(tempWavPath);
      } catch (e) {
        console.error('Failed to delete temp WAV file:', e);
      }
    }
  }
});

// TTS 처리 (공개 - 텍스트 → 음성)
router.post('/tts', async (req, res) => {
  const tempFilePath = path.join('/tmp', `tts_${Date.now()}.wav`);
  
  try {
    const { text, voiceId } = req.body;
    
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'No text provided' });
    }
    
    const pythonScript = path.join(process.cwd(), 'server', 'python', 'tts_coqui.py');
    const { stdout, stderr } = await execAsync(
      `python3 "${pythonScript}" "${text}" "${tempFilePath}" ${voiceId || ''}`,
      { timeout: 60000 }
    );
    
    if (stderr && !stderr.includes('WARNING')) {
      console.error('TTS stderr:', stderr);
    }
    
    const fs = await import('fs/promises');
    const audioBuffer = await fs.readFile(tempFilePath);
    
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Disposition', 'attachment; filename="speech.wav"');
    res.send(audioBuffer);
    
    await unlink(tempFilePath);
  } catch (error: any) {
    console.error('Failed to process TTS:', error);
    
    try {
      await unlink(tempFilePath);
    } catch {}
    
    if (error.message.includes('No such file') || error.message.includes('ENOENT')) {
      return res.status(501).json({ 
        error: 'TTS not available',
        details: 'Coqui TTS is not installed yet' 
      });
    }
    
    res.status(500).json({ 
      error: 'Failed to process text-to-speech',
      details: error.message 
    });
  }
});

// --- STT/TTS 사용량 증가 API (공개 고객 상담에서만 사용) ---
// A caller must identify an existing active session. This keeps the public
// endpoint useful to the customer UI without allowing arbitrary counter writes.
const publicUsageRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(128),
}).strict();

async function incrementPublicUsage(
  req: Parameters<Parameters<typeof router.post>[1]>[0],
  res: Parameters<Parameters<typeof router.post>[1]>[1],
  field: 'sttUsageCount' | 'ttsUsageCount',
  label: 'STT' | 'TTS',
) {
  const parsed = publicUsageRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'A valid sessionId is required' });
  }

  const session = await storage.getChatSession(parsed.data.sessionId);
  if (!session || session.status !== 'active') {
    return res.status(404).json({ error: 'Active session not found' });
  }

  const todayStats = await ensureTodayStatistics();
  const currentCount = Number.parseInt(todayStats[field] || '0', 10);
  if (!Number.isSafeInteger(currentCount) || currentCount < 0) {
    throw new Error(`Invalid ${label} usage count`);
  }
  const count = currentCount + 1;
  await storage.updateAiccStatistic(todayStats.id, { [field]: String(count) });
  console.log(`[AICC Stats] ${label} usage incremented: ${count}`);
  return res.json({ success: true, count });
}

router.post('/statistics/increment-stt', async (req, res) => {
  try {
    await incrementPublicUsage(req, res, 'sttUsageCount', 'STT');
  } catch (error: any) {
    console.error('Failed to increment STT usage:', error);
    res.status(500).json({ error: 'Failed to increment STT usage' });
  }
});

router.post('/statistics/increment-tts', async (req, res) => {
  try {
    await incrementPublicUsage(req, res, 'ttsUsageCount', 'TTS');
  } catch (error: any) {
    console.error('Failed to increment TTS usage:', error);
    res.status(500).json({ error: 'Failed to increment TTS usage' });
  }
});

// --- 인증 필요한 엔드포인트 ---
// 여기부터는 로그인이 필요하며, 작업별 역할 제한은 각 경로에서 적용합니다.
router.use(requireAuth);

// 채팅 세션 업데이트 (상담원 배정 등)
// The current counselor UI (/aicc/chat) is admin-only; there is no separate
// agent role. Admins manage all sessions, regardless of department or current
// assignee. Department/approver users cannot claim, reassign, release, or update
// even their own department's sessions. Guard the whole PATCH to prevent bypass
// through a status-only update; do not infer authority from request body fields.
router.patch('/sessions/:id', requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    // One schema owns both validation and error details; parallel checks can
    // otherwise return incompatible errors for the same malformed request.
    const parsed = updateChatSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid chat session update',
        details: parsed.error.issues,
      });
    }
    const updateData = parsed.data;

    if (!await isEligibleAssignedAgent(updateData.assignedAgent)) {
      return res.status(400).json({ error: 'Assigned agent must be an active admin user' });
    }

    const session = await storage.updateChatSession(id, updateData);

    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }

    if (updateData.assignedAgent) {
      try {
        const wsServer = getWebSocketServer();
        if (wsServer) {
          wsServer.broadcastToSession(id, {
            type: 'session_started',
            sessionId: id,
          });
          console.log(`[AICC] Session ${id} started with agent ${updateData.assignedAgent}`);
        }
      } catch (error) {
        // The assignment is already saved; notification failure must not imply
        // that the client should retry the storage mutation.
        console.error(`[AICC] Failed to notify session ${id} after update:`, error);
      }
    }

    res.json(session);
  } catch (error: any) {
    console.error('Failed to update chat session:', error);
    res.status(400).json({ error: error.message || 'Failed to update chat session' });
  }
});

// --- 채팅 세션 → 민원 전환 ---

// 채팅 세션을 민원으로 전환
router.post('/sessions/:sessionId/convert-to-petition', requireRole('admin'), async (req, res) => {
  const { sessionId } = req.params;
  // Claim synchronously, before the first storage await.
  if (convertingSessions.has(sessionId)) {
    return res.status(409).json({ error: 'Chat session conversion already in progress' });
  }
  convertingSessions.add(sessionId);
  try {
    const { name, contact } = req.body;
    
    // 채팅 세션 조회
    const session = await storage.getChatSession(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Chat session not found' });
    }
    const convertedPetitionId = session.metadata?.convertedPetitionId;
    if (typeof convertedPetitionId === 'string' && convertedPetitionId.trim()) {
      const petition = await storage.getPetition(convertedPetitionId);
      if (!petition) {
        return res.status(409).json({ error: 'Converted petition not found' });
      }
      return res.status(200).json({
        success: true,
        petition,
        message: '채팅 세션이 민원으로 전환되었습니다.',
      });
    }
    if (session.status === 'converted_to_petition' || convertedPetitionId) {
      return res.status(409).json({ error: 'Chat session already converted to petition' });
    }
    
    // 채팅 메시지들 조회
    const messages = await storage.getChatMessagesBySession(sessionId);
    if (!messages || messages.length === 0) {
      return res.status(400).json({ error: 'No messages found in this session' });
    }
    
    // 메시지들을 민원 내용으로 조합 (customer 타입 메시지)
    const content = messages
      .filter((msg: ChatMessage) => msg.senderType === 'customer' || msg.senderType === 'user')
      .map((msg: ChatMessage) => msg.content)
      .join('\n\n');
    
    if (!content || content.trim().length === 0) {
      return res.status(400).json({ error: 'No customer messages found in this session' });
    }

    // Unicode mode treats valid surrogate pairs as one code point. Reject only
    // unpaired surrogates across the entire body, not just the truncated title.
    // Do not silently replace source text at the persistence boundary.
    if (/[\uD800-\uDFFF]/u.test(content)) {
      return res.status(400).json({
        error: 'Customer messages contain invalid Unicode',
        message: '상담 원문에 손상된 문자가 있어 민원으로 전환할 수 없습니다. 원문을 확인해 주세요.',
      });
    }
    
    // 첫 30개 grapheme cluster만 사용: 서로게이트 쌍과 복합 이모지를 나누지 않는다.
    const normalizedTitle = content.replace(/\r\n|\r|\n/g, ' ').trim();
    let title = '';
    let titleLength = 0;
    for (const { segment } of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(normalizedTitle)) {
      if (titleLength === 30) {
        title += '...';
        break;
      }
      title += segment;
      titleLength++;
    }
    
    // contactInfo is also persisted in the session metadata, even when the
    // request supplies an overriding contact. Validate every persisted source.
    for (const [field, value] of [
      ['name', name],
      ['contact', contact],
      ['metadata.contactInfo', session.metadata?.contactInfo],
    ] as const) {
      if (typeof value === 'string' && /[\uD800-\uDFFF]/u.test(value)) {
        return res.status(400).json({
          error: 'Petition identity contains invalid Unicode',
          field,
          message: '이름 또는 연락처에 손상된 문자가 있어 민원으로 전환할 수 없습니다. 해당 값을 확인해 주세요.',
        });
      }
    }

    // 민원 생성 데이터
    const petitionData = {
      name: name || '콜센터 고객',
      contact: contact || session.metadata?.contactInfo || '000-0000-0000',
      title,
      content,
      category: '일반민원', // 기본값, AI 분류 후 변경 가능
      department: '영업기획처', // 기본 부서 (추후 AI 분류로 변경 가능)
      receptionType: '콜센터' as const,
    };
    
    // 민원 생성
    const petition = await storage.convertChatSessionToPetition(sessionId, petitionData);
    
    res.status(201).json({
      success: true,
      petition,
      message: '채팅 세션이 민원으로 전환되었습니다.',
    });
  } catch (error) {
    console.error('Failed to convert chat session to petition:', error);
    res.status(500).json({ error: 'Failed to convert chat session to petition' });
  } finally {
    convertingSessions.delete(sessionId);
  }
});

// --- AICC 설정 관련 라우트 ---

// 모든 AICC 설정 조회
router.get('/settings', async (req, res) => {
  try {
    let settings = await storage.getAllAiccSettings();
    
    // 필수 설정이 없으면 자동 생성 (마이그레이션 호환)
    settings = await ensureRequiredAiccSettings(settings, async (required) => {
      const newSetting = await storage.createAiccSetting(required);
      console.log(`[AICC Settings] Created missing setting: ${required.featureName}`);
      return newSetting;
    });
    
    res.json(settings);
  } catch (error) {
    console.error('Failed to get AICC settings:', error);
    res.status(500).json({ error: 'Failed to get AICC settings' });
  }
});

// 특정 기능 설정 조회
router.get('/settings/:featureName', async (req, res) => {
  try {
    const { featureName } = req.params;
    const setting = await storage.getAiccSettingByFeature(featureName);
    
    if (!setting) {
      return res.status(404).json({ error: 'Setting not found' });
    }
    
    res.json(setting);
  } catch (error) {
    console.error('Failed to get AICC setting:', error);
    res.status(500).json({ error: 'Failed to get AICC setting' });
  }
});

// AICC 설정 생성 (관리자만)
router.post('/settings', requireRole('admin'), async (req, res) => {
  try {
    const validatedData = insertAiccSettingSchema.parse(req.body);
    const setting = await storage.createAiccSetting(validatedData);
    res.status(201).json(setting);
  } catch (error: any) {
    console.error('Failed to create AICC setting:', error);
    res.status(400).json({ error: error.message || 'Failed to create AICC setting' });
  }
});

// AICC 설정 업데이트 (관리자만)
router.patch('/settings/:id', requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const validation = updateAiccSettingSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        error: 'Invalid AICC setting update',
        details: validation.error.issues,
      });
    }

    const setting = await storage.updateAiccSetting(id, validation.data);
    
    if (!setting) {
      return res.status(404).json({ error: 'Setting not found' });
    }
    
    res.json(setting);
  } catch (error: any) {
    console.error('Failed to update AICC setting:', error);
    res.status(400).json({ error: error.message || 'Failed to update AICC setting' });
  }
});

// --- 채팅 세션 관련 라우트 ---
// The counselor UI is admin-only, so lists, details, and messages are global
// admin views, not department-scoped views. Department and approver users must
// not read any session, including their own department's or assigned sessions.

// 모든 채팅 세션 조회
router.get('/sessions', requireRole('admin'), async (req, res) => {
  try {
    const { status } = req.query;
    
    let sessions: ChatSession[];
    if (status === 'active') {
      sessions = await storage.getActiveChatSessions();
    } else {
      sessions = await storage.getAllChatSessions();
    }
    
    res.json(sessions);
  } catch (error) {
    console.error('Failed to get chat sessions:', error);
    res.status(500).json({ error: 'Failed to get chat sessions' });
  }
});

// 특정 채팅 세션 조회
router.get('/sessions/:id', requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const session = await storage.getChatSession(id);
    
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    res.json(session);
  } catch (error) {
    console.error('Failed to get chat session:', error);
    res.status(500).json({ error: 'Failed to get chat session' });
  }
});

// 채팅 세션 종료
router.post('/sessions/:id/close', async (req, res) => {
  try {
    const { id } = req.params;
    const session = await storage.closeChatSession(id);
    
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    res.json(session);
  } catch (error) {
    console.error('Failed to close chat session:', error);
    res.status(500).json({ error: 'Failed to close chat session' });
  }
});

// --- 채팅 메시지 관련 라우트 ---

// 특정 세션의 메시지 조회
router.get('/sessions/:sessionId/messages', requireRole('admin'), async (req, res) => {
  try {
    const { sessionId } = req.params;
    const messages = await storage.getChatMessagesBySession(sessionId);
    res.json(messages);
  } catch (error) {
    console.error('Failed to get chat messages:', error);
    res.status(500).json({ error: 'Failed to get chat messages' });
  }
});

// 채팅 메시지 생성
router.post('/messages', requireRole('admin'), async (req, res) => {
  try {
    const actor = req.user as User;
    const validatedData = {
      ...insertChatMessageSchema.parse(req.body),
      senderType: 'agent', senderId: actor.id, senderName: actor.username,
    };
    const message = await storage.createChatMessage(validatedData);
    res.status(201).json(message);
  } catch (error: any) {
    console.error('Failed to create chat message:', error);
    res.status(400).json({ error: error.message || 'Failed to create chat message' });
  }
});

// 메시지를 읽음으로 표시
router.post('/sessions/:sessionId/mark-read', requireRole('admin'), async (req, res) => {
  try {
    const { sessionId } = req.params;
    await storage.markMessagesAsRead(sessionId);
    res.json({ success: true });
  } catch (error) {
    console.error('Failed to mark messages as read:', error);
    res.status(500).json({ error: 'Failed to mark messages as read' });
  }
});

// --- AICC 통계 관련 라우트 ---

// 오늘 날짜의 통계 자동 생성/업데이트 헬퍼 함수
async function ensureTodayStatistics(): Promise<AiccStatistic> {
  const today = new Date().toISOString().split('T')[0];
  let todayStats = await storage.getAiccStatisticByDate(today);
  
  if (!todayStats) {
    // 오늘 통계가 없으면 생성
    const wsServer = getWebSocketServer();
    const activeSessions = wsServer?.getActiveSessionCount() || 0;
    
    // 오늘의 채팅 세션 수 계산
    const allSessions = await storage.getAllChatSessions();
    const todaySessions = allSessions.filter(s => 
      s.createdAt && s.createdAt.toString().startsWith(today)
    );
    
    todayStats = await storage.createAiccStatistic({
      date: today,
      totalSessions: String(todaySessions.length),
      activeSessions: String(activeSessions),
      sttUsageCount: String(0),
      ttsUsageCount: String(0),
      avgResponseTime: '0',
      avgSessionDuration: '0',
      aiResolvedRate: '0',
      satisfactionScore: '0',
    });
  } else {
    // 기존 통계가 있으면 활성 세션 수 업데이트
    const wsServer = getWebSocketServer();
    const activeSessions = wsServer?.getActiveSessionCount() || 0;
    
    if (Number(todayStats.activeSessions) !== activeSessions) {
      todayStats = (await storage.updateAiccStatistic(todayStats.id, {
        activeSessions: String(activeSessions),
      }))!;
    }
  }
  
  return todayStats;
}

// 모든 통계 조회
router.get('/statistics', async (req, res) => {
  try {
    // 오늘 통계가 있는지 확인하고 없으면 생성
    await ensureTodayStatistics();
    
    const statistics = await storage.getAllAiccStatistics();
    res.json(statistics);
  } catch (error) {
    console.error('Failed to get AICC statistics:', error);
    res.status(500).json({ error: 'Failed to get AICC statistics' });
  }
});

// 특정 날짜의 통계 조회
router.get('/statistics/:date', async (req, res) => {
  try {
    const { date } = req.params;
    const statistic = await storage.getAiccStatisticByDate(date);
    
    if (!statistic) {
      return res.status(404).json({ error: 'Statistic not found' });
    }
    
    res.json(statistic);
  } catch (error) {
    console.error('Failed to get AICC statistic:', error);
    res.status(500).json({ error: 'Failed to get AICC statistic' });
  }
});

// 통계 생성/업데이트
router.post('/statistics', async (req, res) => {
  try {
    const validatedData = insertAiccStatisticSchema.parse(req.body);
    
    // 같은 날짜의 기존 통계가 있는지 확인
    const existing = await storage.getAiccStatisticByDate(validatedData.date);
    
    let statistic: AiccStatistic;
    if (existing) {
      // 업데이트
      statistic = (await storage.updateAiccStatistic(existing.id, validatedData))!;
    } else {
      // 생성
      statistic = await storage.createAiccStatistic(validatedData);
    }
    
    res.status(existing ? 200 : 201).json(statistic);
  } catch (error: any) {
    console.error('Failed to create/update AICC statistic:', error);
    res.status(400).json({ error: error.message || 'Failed to create/update AICC statistic' });
  }
});

  return router;
}
