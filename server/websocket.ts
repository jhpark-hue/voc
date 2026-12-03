/**
 * AI-RAR AICC - WebSocket Server
 * 실시간 채팅 및 음성 통신을 위한 WebSocket 서버
 */

import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage, Server as HTTPServer } from 'http';
import { storage } from './storage';
import type { ChatSession, ChatMessage } from '@shared/schema';
import { validateWebSocketToken } from './aicc-routes';

interface ClientConnection {
  ws: WebSocket;
  sessionId?: string;
  userId?: string;
  userName?: string;
  isAlive: boolean;
  joinRequestSequence?: number;
  leaveGeneration?: number;
}

interface ChatMessagePayload {
  type: 'chat' | 'voice' | 'typing' | 'join' | 'leave' | 'agent_join' | 'session_started' | 'message' | 'end_session';
  sessionId?: string;
  content?: string;
  senderType?: 'user' | 'agent' | 'ai' | 'customer' | 'system';
  senderId?: string;
  senderName?: string;
  voiceData?: {
    audioData?: string; // Base64 encoded audio
    duration?: number;
  };
}

export class AICCWebSocketServer {
  private wss: WebSocketServer;

  private clients: Map<string, ClientConnection> = new Map();

  private sessions: Map<string, Set<string>> = new Map(); // sessionId -> Set of clientIds

  private heartbeatInterval: NodeJS.Timeout | null = null;
  private isClosed = false;

  constructor(server: HTTPServer, path: string = '/ws/chat') {
    console.log(`[AICC WebSocket] Creating WebSocket server on path: ${path}`);
    
    this.wss = new WebSocketServer({ 
      noServer: true,
      perMessageDeflate: false // 성능 최적화
    });
    
    console.log(`[AICC WebSocket] Server initialized on ${path} (noServer mode)`);
    
    this.setupEventHandlers();
    this.startHeartbeat();
  }

  private setupEventHandlers() {
    this.wss.on('connection', async (ws: WebSocket, request: IncomingMessage) => {
      if (this.isClosed) {
        ws.terminate();
        return;
      }
      console.log('[AICC WebSocket] New connection attempt');
      
      // 인증 검증: 쿼리 파라미터에서 토큰 확인
      const url = new URL(request.url || '', `http://${request.headers.host}`);
      const token = url.searchParams.get('token');
      
      console.log('[AICC WebSocket] Token received:', token ? 'YES' : 'NO');
      
      if (!token) {
        console.warn('[AICC WebSocket] Connection rejected: No token provided');
        ws.close(1008, 'Authentication required: token parameter missing');
        return;
      }

      // 토큰 검증
      const tokenData = validateWebSocketToken(token);
      console.log('[AICC WebSocket] Token validation result:', tokenData ? 'VALID' : 'INVALID');
      
      if (!tokenData) {
        console.warn('[AICC WebSocket] Connection rejected: Invalid or expired token');
        ws.close(1008, 'Authentication failed: Invalid or expired token');
        return;
      }

      const userId = tokenData.userId;

      // 사용자 존재 및 활성 상태 확인 (익명 사용자는 제외)
      if (!userId.startsWith('anonymous-')) {
        try {
          const user = await storage.getUser(userId);
          if (this.isClosed || ws.readyState !== WebSocket.OPEN) return;
          if (!user) {
            console.warn(`[AICC WebSocket] Connection rejected: User not found (${userId})`);
            ws.close(1008, 'Authentication failed: User not found');
            return;
          }

          if (user.isActive !== 'true') {
            console.warn(`[AICC WebSocket] Connection rejected: User inactive (${userId})`);
            ws.close(1008, 'Authentication failed: User inactive');
            return;
          }
        } catch (error) {
          if (this.isClosed) return;
          console.error('[AICC WebSocket] Authentication error:', error);
          ws.close(1011, 'Internal server error during authentication');
          return;
        }
      } else {
        console.log(`[AICC WebSocket] Anonymous customer connected: ${userId}`);
      }
      
      const clientId = this.generateClientId();
      const client: ClientConnection = {
        ws,
        userId,
        isAlive: true,
      };
      
      this.clients.set(clientId, client);
      console.log(`[AICC WebSocket] Authenticated client connected: ${clientId} (user: ${userId})`);

      // Pong 응답 처리
      ws.on('pong', () => {
        const client = this.clients.get(clientId);
        if (client) {
          client.isAlive = true;
        }
      });

      // 메시지 수신 처리
      ws.on('message', async (data: Buffer) => {
        try {
          const message: ChatMessagePayload = JSON.parse(data.toString());
          await this.handleMessage(clientId, message);
        } catch (error) {
          console.error('[AICC WebSocket] Message parse error:', error);
          this.sendError(clientId, 'Invalid message format');
        }
      });

      // 연결 종료 처리
      ws.on('close', () => {
        console.log(`[AICC WebSocket] Client disconnected: ${clientId}`);
        this.handleDisconnect(clientId);
      });

      // 에러 처리
      ws.on('error', (error) => {
        console.error(`[AICC WebSocket] Client error (${clientId}):`, error);
      });

      // 연결 확인 메시지 전송
      this.sendToClient(clientId, {
        type: 'connected',
        clientId,
        timestamp: new Date().toISOString(),
      });
    });
  }

  private async handleMessage(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client) return;

    switch (message.type) {
      case 'join':
        await this.handleJoin(clientId, message);
        break;
        
      case 'chat':
      case 'message':
        await this.handleChatMessage(clientId, message);
        break;
        
      case 'voice':
        await this.handleVoiceMessage(clientId, message);
        break;
        
      case 'typing':
        this.handleTyping(clientId, message);
        break;
        
      case 'leave':
      case 'end_session':
        this.handleLeave(clientId, message);
        break;
        
      case 'agent_join':
        await this.handleAgentJoin(clientId, message);
        break;
        
      case 'session_started':
        this.handleSessionStarted(clientId, message);
        break;
        
      default:
        this.sendError(clientId, `Unknown message type: ${message.type}`);
    }
  }

  private async handleJoin(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client) return;
    const leaveGeneration = client.leaveGeneration ?? 0;
    const sequence = client.joinRequestSequence = (client.joinRequestSequence ?? 0) + 1;

    // 새 세션 생성 또는 기존 세션 참여
    let sessionId = message.sessionId;
    let createdSession = false;
    
    if (!sessionId) {
      // 새 세션 생성
      try {
        const session = await storage.createChatSession({
          userId: message.senderId,
          userName: message.senderName || '익명',
          status: 'active',
        });
        sessionId = session.id;
        createdSession = true;
      } catch (error) {
        console.error('[AICC WebSocket] Failed to create session:', error);
        if (this.clients.get(clientId) === client && client.joinRequestSequence === sequence) {
          this.sendError(clientId, 'Failed to create chat session');
        }
        return;
      }
    }

    // Saving may finish after a newer join or disconnect; only the latest request may join.
    if (this.clients.get(clientId) !== client || client.ws.readyState !== WebSocket.OPEN ||
        client.joinRequestSequence !== sequence) {
      // Only close the session created by this request, never a pre-existing room.
      if (createdSession) {
        try {
          const closed = await storage.closeChatSession(sessionId);
          if (!closed) throw new Error('Abandoned chat session not found');
        } catch (error) {
          console.error('[AICC WebSocket] Failed to close abandoned session:', { sessionId }, error);
        }
      }
      return;
    }

    // Explicit leave also cancels pending joins while the socket remains open.
    // Keep the persisted record unchanged; disconnect cleanup above is separate.
    if ((client.leaveGeneration ?? 0) !== leaveGeneration) return;

    this.joinSession(clientId, client, sessionId);

    // 클라이언트 정보 업데이트
    client.userId = message.senderId;
    client.userName = message.senderName;

    // 참여 확인 메시지
    this.sendToClient(clientId, {
      type: 'joined',
      sessionId,
      message: '채팅에 참여했습니다',
    });

    // 세션의 다른 참여자에게 알림
    this.broadcastToSession(sessionId, {
      type: 'user_joined',
      userId: message.senderId,
      userName: message.senderName,
    }, clientId);

    console.log(`[AICC WebSocket] User joined session ${sessionId}`);
  }

  private async handleChatMessage(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client || !client.sessionId) {
      this.sendError(clientId, 'Not in a session');
      return;
    }

    // 저장 중 방을 옮겨도 저장 대상과 방송 대상은 동일한 상담으로 유지한다.
    const sessionId = client.sessionId;
    // 메시지 DB 저장
    const actualSenderType = message.senderType || 'customer';
    const actualSenderName = message.senderName || client.userName || '익명';
    
    try {
      const chatMessage = await storage.createChatMessage({
        sessionId,
        senderType: actualSenderType,
        senderId: message.senderId,
        senderName: actualSenderName,
        messageType: 'text',
        content: message.content || '',
        isRead: 'false',
      });

      // 세션의 모든 참여자에게 브로드캐스트
      this.broadcastToSession(sessionId, {
        type: 'message',
        message: {
          id: chatMessage.id,
          sessionId,
          senderType: actualSenderType,
          senderId: message.senderId,
          senderName: actualSenderName,
          messageType: 'text',
          content: message.content || '',
          voiceData: null,
          aiMetadata: null,
          isRead: 'false',
          createdAt: chatMessage.createdAt,
        },
      });

      console.log(`[AICC WebSocket] Message sent in session ${sessionId}`);
    } catch (error) {
      console.error('[AICC WebSocket] Failed to save message:', error);
      // 재사용된 식별자의 새 연결에 이전 요청의 오류를 전달하지 않는다.
      if (this.clients.get(clientId) === client) {
        this.sendError(clientId, 'Failed to send message');
      }
    }
  }

  private async handleVoiceMessage(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client || !client.sessionId) {
      this.sendError(clientId, 'Not in a session');
      return;
    }

    // 저장 중 방을 옮겨도 저장 대상과 방송 대상은 동일한 상담으로 유지한다.
    const sessionId = client.sessionId;
    // TODO: STT 처리 후 메시지 저장
    // 현재는 음성 메시지를 그대로 저장
    const actualSenderType = message.senderType || 'customer';
    const actualSenderName = message.senderName || client.userName || '익명';
    
    try {
      const chatMessage = await storage.createChatMessage({
        sessionId,
        senderType: actualSenderType,
        senderId: message.senderId,
        senderName: actualSenderName,
        messageType: 'voice',
        content: '[음성 메시지]',
        voiceData: message.voiceData,
        isRead: 'false',
      });

      // 브로드캐스트
      this.broadcastToSession(sessionId, {
        type: 'message',
        message: {
          id: chatMessage.id,
          sessionId,
          senderType: actualSenderType,
          senderId: message.senderId,
          senderName: actualSenderName,
          messageType: 'voice',
          content: '[음성 메시지]',
          voiceData: message.voiceData,
          aiMetadata: null,
          isRead: 'false',
          createdAt: chatMessage.createdAt,
        },
      });
    } catch (error) {
      console.error('[AICC WebSocket] Failed to save voice message:', error);
      if (this.clients.get(clientId) === client) {
        this.sendError(clientId, 'Failed to send voice message');
      }
    }
  }

  private handleTyping(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client || !client.sessionId) return;

    // 타이핑 표시는 DB에 저장하지 않고 실시간으로만 전송
    this.broadcastToSession(client.sessionId, {
      type: 'typing',
      userId: message.senderId,
      userName: message.senderName || client.userName,
    }, clientId);
  }

  private handleLeave(clientId: string, message: ChatMessagePayload) {
    const client = this.clients.get(clientId);
    if (!client) return;
    // Invalidate even the first join, before it has established any membership.
    client.leaveGeneration = (client.leaveGeneration ?? 0) + 1;
    if (!client.sessionId) return;

    const sessionId = client.sessionId;

    // 세션에서 클라이언트 제거
    this.removeSessionMember(sessionId, clientId);

    // 다른 참여자에게 알림
    this.broadcastToSession(sessionId, {
      type: 'user_left',
      userId: message.senderId,
      userName: message.senderName || client.userName,
    });

    // 클라이언트 정보 초기화
    client.sessionId = undefined;

    console.log(`[AICC WebSocket] User left session ${sessionId}`);
  }

  private async handleAgentJoin(clientId: string, message: ChatMessagePayload) {
    // 상담원도 고객과 동일하게 한 상담방에만 참여한다.
    const client = this.clients.get(clientId);
    if (!client || !message.sessionId) return;

    client.joinRequestSequence = (client.joinRequestSequence ?? 0) + 1;
    this.joinSession(clientId, client, message.sessionId);
    
    this.broadcastToSession(message.sessionId, {
      type: 'agent_joined',
      agentId: message.senderId,
      agentName: message.senderName,
    });
  }

  private handleSessionStarted(clientId: string, message: ChatMessagePayload) {
    // 상담 시작 알림을 해당 세션 참여자에게만 브로드캐스트
    if (!message.sessionId) return;

    console.log(`[AICC WebSocket] Session started: ${message.sessionId}`);
    
    this.broadcastToSession(message.sessionId, {
      type: 'session_started',
      sessionId: message.sessionId,
    });
  }

  private handleDisconnect(clientId: string, notifyParticipants = true) {
    const client = this.clients.get(clientId);
    if (!client) return;

    // Remove first so synchronous close events cannot re-enter cleanup.
    this.clients.delete(clientId);

    // 세션에서 제거
    if (client.sessionId) {
      this.removeSessionMember(client.sessionId, clientId);
      
      // 다른 참여자에게 알림
      if (notifyParticipants) {
        this.broadcastToSession(client.sessionId, {
          type: 'user_disconnected',
          userId: client.userId,
          userName: client.userName,
        });
      }
    }
  }

  private sendToClient(clientId: string, data: any) {
    const client = this.clients.get(clientId);
    if (client && client.ws.readyState === WebSocket.OPEN) {
      // Serialization errors are payload errors, not failed connections.
      const payload = JSON.stringify(data);
      const onFailure = (error: unknown) => {
        if (this.clients.get(clientId) !== client) return;
        console.error('[AICC WebSocket] Send failed:', {
          clientId,
          sessionId: client.sessionId,
        }, error);
        // Do not recursively broadcast more notifications after send failure.
        this.handleDisconnect(clientId, false);
        try {
          client.ws.terminate();
        } catch (terminationError) {
          console.error('[AICC WebSocket] Failed to terminate client:', {
            clientId,
            sessionId: client.sessionId,
          }, terminationError);
        }
      };
      try {
        client.ws.send(payload, (error) => {
          if (error) onFailure(error);
        });
      } catch (error) {
        onFailure(error);
      }
    }
  }

  private sendError(clientId: string, error: string) {
    this.sendToClient(clientId, {
      type: 'error',
      error,
      timestamp: new Date().toISOString(),
    });
  }

  public broadcastToSession(sessionId: string, data: any, excludeClientId?: string) {
    const sessionClients = this.sessions.get(sessionId);
    if (!sessionClients) return;

    sessionClients.forEach(clientId => {
      if (clientId !== excludeClientId) {
        this.sendToClient(clientId, data);
      }
    });
  }

  private broadcastToAllClients(data: any) {
    this.clients.forEach((client, clientId) => {
      this.sendToClient(clientId, data);
    });
  }

  private generateClientId(): string {
    return `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private disconnectHeartbeatClient(clientId: string, client: ClientConnection) {
    if (this.clients.get(clientId) !== client) return;
    // terminate가 실패하거나 close를 즉시 발생시켜도 연결과 빈 세션을 한 번만 정리한다.
    this.handleDisconnect(clientId);
    try {
      client.ws.terminate();
    } catch (error) {
      console.error('[AICC WebSocket] Heartbeat terminate failed:', {
        clientId,
        sessionId: client.sessionId,
      }, error);
    }
  }

  private startHeartbeat() {
    // 30초마다 ping 전송
    this.heartbeatInterval = setInterval(() => {
      this.clients.forEach((client, clientId) => {
        if (client.isAlive === false) {
          console.log(`[AICC WebSocket] Terminating inactive client: ${clientId}`);
          this.disconnectHeartbeatClient(clientId, client);
          return;
        }

        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          const onFailure = (error: unknown) => {
            // A delayed or duplicate callback must not clean up an already removed connection.
            if (this.clients.get(clientId) !== client) return;
            console.error('[AICC WebSocket] Heartbeat ping failed:', {
              clientId,
              sessionId: client.sessionId,
            }, error);
            this.disconnectHeartbeatClient(clientId, client);
          };
          try {
            client.ws.ping((error: Error | undefined) => {
              if (error) onFailure(error);
            });
          } catch (error) {
            onFailure(error);
          }
        }
      });
    }, 30000);
  }

  public handleUpgrade(request: IncomingMessage, socket: any, head: Buffer) {
    if (this.isClosed) {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit('connection', ws, request);
    });
  }

  public getActiveSessionCount(): number {
    return this.sessions.size;
  }

  public getActiveClientCount(): number {
    return this.clients.size;
  }

  public close() {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    // Invalidate all pending callbacks before terminate can emit close events.
    const clients = [...this.clients.entries()];
    this.clients.clear();
    this.sessions.clear();
    for (const [clientId, client] of clients) {
      try {
        client.ws.terminate();
      } catch (error) {
        console.error('[AICC WebSocket] Shutdown terminate failed:', {
          clientId,
          sessionId: client.sessionId,
        }, error);
      }
    }
    // wss also tracks sockets still awaiting asynchronous authentication.
    const registeredSockets = new Set(clients.map(([, client]) => client.ws));
    for (const ws of this.wss.clients) {
      if (registeredSockets.has(ws)) continue;
      try {
        ws.terminate();
      } catch (error) {
        console.error('[AICC WebSocket] Pending connection shutdown failed:', error);
      }
    }
    this.wss.close();
    console.log('[AICC WebSocket] Server closed');
  }

  private removeSessionMember(sessionId: string, clientId: string) {
    const members = this.sessions.get(sessionId);
    if (!members) return;
    members.delete(clientId);
    if (members.size === 0) {
      this.sessions.delete(sessionId);
    }
  }

  private joinSession(clientId: string, client: ClientConnection, sessionId: string) {
    if (client.sessionId && client.sessionId !== sessionId) {
      this.removeSessionMember(client.sessionId, clientId);
    }
    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, new Set());
    }
    this.sessions.get(sessionId)!.add(clientId);
    client.sessionId = sessionId;
  }
}

// WebSocket 서버 인스턴스 (singleton)
let wsServer: AICCWebSocketServer | null = null;

export function initializeChatWebSocket(server: HTTPServer, path: string = '/ws/chat'): AICCWebSocketServer {
  if (!wsServer) {
    wsServer = new AICCWebSocketServer(server, path);
  }
  return wsServer;
}

export function getWebSocketServer(): AICCWebSocketServer | null {
  return wsServer;
}
